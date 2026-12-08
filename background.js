/**
 * Background MV3 Service Worker for AI Reply Reminder.
 * Manages alarms, notifications, offscreen sound chimes, toolbar badge,
 * context menu fallback, tab jump-back highlighting, and Google Calendar sync.
 */

import { ALARM_PREFIX, PLATFORMS, STORAGE_KEYS, detectPlatformFromUrl } from './shared/defaults.js';
import {
  getSettings,
  saveSettings,
  getReminders,
  setReminders,
  getReminderById,
  upsertReminder,
  removeReminder,
  getGoogleAuth,
  saveGoogleAuth,
  setPendingHighlight,
  generateReminderId
} from './shared/storage.js';
import { createMessageFingerprint, createSnippet } from './shared/fingerprint.js';
import {
  authorizeGoogleCalendar,
  buildGoogleCalendarTemplateUrl,
  createGoogleCalendarEvent,
  updateGoogleCalendarEventTime,
  deleteGoogleCalendarEvent
} from './shared/calendar.js';

const CONTEXT_MENU_ID = 'ai-reply-reminder-mark';
const TEST_NOTIFICATION_PREFIX = 'ai_reply_test:';

// ---------------------------------------------------------------------------
// Lifecycle & Startup Recovery
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  initializeExtension().catch((err) => console.error('[AI Reply Reminder] Init error:', err));
});

chrome.runtime.onStartup.addListener(() => {
  initializeExtension().catch((err) => console.error('[AI Reply Reminder] Startup error:', err));
});

async function initializeExtension() {
  const settings = await getSettings();
  await syncContextMenu(settings);
  await reconcileAlarmsAndMissedReminders();
  await updateBadge();
}

async function syncContextMenu(settings) {
  try {
    await chrome.contextMenus.removeAll();
    if (settings.platforms.contextMenu) {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: 'Remind me about this AI message',
        contexts: ['selection', 'page']
      });
    }
  } catch (err) {
    console.warn('[AI Reply Reminder] Context menu sync warning:', err);
  }
}

async function reconcileAlarmsAndMissedReminders() {
  const reminders = await getReminders();
  const now = Date.now();
  const existingAlarms = await chrome.alarms.getAll();
  const activeAlarmNames = new Set(existingAlarms.map((a) => a.name));

  let missedToFire = [];

  for (const r of reminders) {
    if (r.status !== 'scheduled') continue;

    if (r.remindAt <= now + 5000) {
      missedToFire.push(r);
    } else {
      const alarmName = `${ALARM_PREFIX}${r.id}`;
      if (!activeAlarmNames.has(alarmName)) {
        await chrome.alarms.create(alarmName, { when: r.remindAt });
      }
    }
  }

  for (const r of missedToFire) {
    await fireReminder(r.id, { missed: true });
  }
}

// ---------------------------------------------------------------------------
// Badge & Offscreen Audio Chime
// ---------------------------------------------------------------------------

async function updateBadge() {
  const settings = await getSettings();
  if (!settings.notifications.badgeEnabled) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }

  const reminders = await getReminders();
  const now = Date.now();
  const dueCount = reminders.filter(
    (r) => r.status === 'fired' || (r.status === 'scheduled' && r.remindAt <= now)
  ).length;

  if (dueCount > 0) {
    await chrome.action.setBadgeText({ text: dueCount > 99 ? '99+' : String(dueCount) });
    await chrome.action.setBadgeBackgroundColor({ color: '#EF4444' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen) return false;
  const offscreenUrl = chrome.runtime.getURL('offscreen/offscreen.html');

  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (existing.length > 0) return true;
  }

  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Play notification chime when an AI reply reminder fires'
    });
    return true;
  } catch (err) {
    // Ignore "Only a single offscreen document may be created" race condition
    if (String(err && err.message).includes('single offscreen')) {
      return true;
    }
    console.warn('[AI Reply Reminder] Could not create offscreen document:', err);
    return false;
  }
}

async function playNotificationChime(style = 'gentle') {
  const ready = await ensureOffscreenDocument();
  if (!ready) return;
  try {
    await chrome.runtime.sendMessage({ type: 'PLAY_CHIME', style });
  } catch (err) {
    console.warn('[AI Reply Reminder] Chime playback skipped:', err);
  }
}

// ---------------------------------------------------------------------------
// Alarm Trigger & Desktop Notifications
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm || !alarm.name || !alarm.name.startsWith(ALARM_PREFIX)) return;
  const reminderId = alarm.name.slice(ALARM_PREFIX.length);
  fireReminder(reminderId).catch((err) => console.error('[AI Reply Reminder] Alarm error:', err));
});

async function fireReminder(reminderId, { missed = false } = {}) {
  const reminder = await getReminderById(reminderId);
  if (!reminder || reminder.status === 'completed') return;

  const settings = await getSettings();
  reminder.status = 'fired';
  reminder.firedAt = Date.now();
  await upsertReminder(reminder);
  await updateBadge();

  if (settings.notifications.soundEnabled) {
    await playNotificationChime(settings.notifications.soundStyle);
  }

  if (settings.notifications.desktopEnabled) {
    const platform = PLATFORMS[reminder.platform] || PLATFORMS.web;
    const prefix = missed ? 'Missed Reminder' : 'AI Reply Reminder';
    const title = reminder.note
      ? `${platform.shortName}: ${reminder.note}`
      : `${prefix} • ${platform.shortName}`;
    const message = reminder.snippet || reminder.chatTitle || 'Time to revisit your saved AI reply.';
    const snoozeMins = Number(settings.notifications.defaultSnoozeMinutes) || 15;

    try {
      await chrome.notifications.create(`${ALARM_PREFIX}${reminder.id}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: title.slice(0, 100),
        message: message.slice(0, 240),
        contextMessage: reminder.chatTitle ? reminder.chatTitle.slice(0, 80) : platform.name,
        priority: 2,
        requireInteraction: Boolean(settings.notifications.persistent),
        buttons: [
          { title: 'Open Chat' },
          { title: `Snooze ${snoozeMins}m` }
        ]
      });
    } catch (err) {
      console.error('[AI Reply Reminder] Notification create error:', err);
    }
  }

  if (settings.notifications.autoOpenTab && reminder.url) {
    await openAndHighlightReminder(reminder, { activate: false });
  }

  notifyTabsOfReminderChange(reminder.url);
}

chrome.notifications.onClicked.addListener((notificationId) => {
  handleNotificationAction(notificationId, 0).catch((err) =>
    console.error('[AI Reply Reminder] Notification click error:', err)
  );
});

chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
  handleNotificationAction(notificationId, buttonIndex).catch((err) =>
    console.error('[AI Reply Reminder] Notification button error:', err)
  );
});

async function handleNotificationAction(notificationId, buttonIndex) {
  await chrome.notifications.clear(notificationId);

  if (notificationId.startsWith(TEST_NOTIFICATION_PREFIX)) {
    return;
  }
  if (!notificationId.startsWith(ALARM_PREFIX)) return;

  const reminderId = notificationId.slice(ALARM_PREFIX.length);
  const reminder = await getReminderById(reminderId);
  if (!reminder) return;

  if (buttonIndex === 1) {
    const settings = await getSettings();
    const snoozeMins = Number(settings.notifications.defaultSnoozeMinutes) || 15;
    await snoozeReminder(reminderId, snoozeMins);
  } else {
    await openAndHighlightReminder(reminder, { activate: true });
  }
}

// ---------------------------------------------------------------------------
// Jump-Back & Highlight Tab Handling
// ---------------------------------------------------------------------------

function normalizeUrlForMatch(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return String(url || '');
  }
}

async function openAndHighlightReminder(reminder, { activate = true } = {}) {
  if (!reminder || !reminder.url) return;

  const highlightPayload = {
    reminderId: reminder.id,
    url: reminder.url,
    normalizedUrl: normalizeUrlForMatch(reminder.url),
    fingerprint: reminder.fingerprint || null,
    snippet: reminder.snippet || '',
    note: reminder.note || '',
    createdAt: Date.now()
  };

  await setPendingHighlight(highlightPayload);

  // Check if a tab with this exact conversation is already open
  const targetNorm = highlightPayload.normalizedUrl;
  const allTabs = await chrome.tabs.query({});
  const existingTab = allTabs.find((t) => t.url && normalizeUrlForMatch(t.url) === targetNorm);

  if (existingTab && existingTab.id != null) {
    if (activate) {
      await chrome.tabs.update(existingTab.id, { active: true });
      if (existingTab.windowId != null) {
        await chrome.windows.update(existingTab.windowId, { focused: true }).catch(() => {});
      }
    }
    try {
      await chrome.tabs.sendMessage(existingTab.id, {
        type: 'HIGHLIGHT_MESSAGE',
        payload: highlightPayload
      });
    } catch {
      // Content script will pick up pendingHighlight on next load if needed
    }
    return;
  }

  await chrome.tabs.create({ url: reminder.url, active: activate });
}

// ---------------------------------------------------------------------------
// Google Calendar Phone Sync Helpers
// ---------------------------------------------------------------------------

async function getValidGoogleToken(settings, { allowInteractive = false } = {}) {
  const clientId = settings.phone.oauthClientId;
  if (!clientId) return null;

  const saved = await getGoogleAuth();
  if (saved && saved.accessToken && saved.expiresAt > Date.now() + 30_000) {
    return saved.accessToken;
  }

  // Try silent token refresh first
  try {
    const refreshed = await authorizeGoogleCalendar(clientId, { interactive: false });
    await saveGoogleAuth(refreshed);
    return refreshed.accessToken;
  } catch {
    if (!allowInteractive) return null;
  }

  try {
    const interactiveAuth = await authorizeGoogleCalendar(clientId, { interactive: true });
    await saveGoogleAuth(interactiveAuth);
    return interactiveAuth.accessToken;
  } catch {
    return null;
  }
}

async function syncReminderToPhone(reminder, requestedPhoneMode, settings) {
  const mode = requestedPhoneMode || settings.phone.mode;
  const durationMinutes = settings.phone.eventDurationMinutes || 15;
  const calendarTemplateUrl = buildGoogleCalendarTemplateUrl(reminder, durationMinutes);

  if (!mode || mode === 'off') {
    return { phoneStatus: 'off', calendarUrl: calendarTemplateUrl };
  }

  if (mode === 'oauth') {
    try {
      const token = await getValidGoogleToken(settings, { allowInteractive: false });
      if (token) {
        const created = await createGoogleCalendarEvent(token, reminder, {
          calendarId: settings.phone.calendarId || 'primary',
          durationMinutes
        });
        return {
          phoneStatus: 'synced',
          calendarEventId: created.eventId,
          calendarUrl: created.htmlLink || calendarTemplateUrl
        };
      }
    } catch (err) {
      console.warn('[AI Reply Reminder] Google Calendar auto-sync failed, falling back to 1-click link:', err);
    }

    // Graceful fallback: open 1-click link so user never loses their phone reminder
    await chrome.tabs.create({ url: calendarTemplateUrl, active: true });
    return {
      phoneStatus: 'link_fallback',
      calendarUrl: calendarTemplateUrl,
      warning: 'Google Calendar auto-sync session expired. Opened 1-click Google Calendar link instead.'
    };
  }

  // Default zero-setup mode: 'link'
  await chrome.tabs.create({ url: calendarTemplateUrl, active: true });
  return {
    phoneStatus: 'link_opened',
    calendarUrl: calendarTemplateUrl
  };
}

// ---------------------------------------------------------------------------
// Reminder CRUD Operations
// ---------------------------------------------------------------------------

async function createReminder(data) {
  const settings = await getSettings();
  const now = Date.now();
  const remindAt = Math.max(now + 10_000, Number(data.remindAt) || now + 60 * 60 * 1000);
  const id = generateReminderId();

  const rawText = data.messageText || data.snippet || '';
  const fingerprint = data.fingerprint || createMessageFingerprint(rawText, data.messageIndex ?? -1);
  const snippet = createSnippet(rawText, 220);

  const reminder = {
    id,
    platform: data.platform || detectPlatformFromUrl(data.url),
    url: data.url || '',
    chatTitle: (data.chatTitle || 'AI Conversation').trim().slice(0, 120),
    note: (data.note || '').trim().slice(0, 160),
    snippet,
    fingerprint,
    remindAt,
    createdAt: now,
    status: 'scheduled', // 'scheduled' | 'fired' | 'completed'
    phoneSync: {
      mode: data.notifyPhone ? (data.phoneMode || settings.phone.mode || 'link') : 'off',
      status: 'off',
      calendarEventId: null,
      calendarUrl: buildGoogleCalendarTemplateUrl(
        {
          platform: data.platform || detectPlatformFromUrl(data.url),
          url: data.url || '',
          chatTitle: data.chatTitle || 'AI Conversation',
          note: data.note || '',
          snippet,
          remindAt
        },
        settings.phone.eventDurationMinutes
      )
    }
  };

  if (data.notifyPhone && reminder.phoneSync.mode !== 'off') {
    const phoneResult = await syncReminderToPhone(reminder, reminder.phoneSync.mode, settings);
    reminder.phoneSync.status = phoneResult.phoneStatus;
    reminder.phoneSync.calendarEventId = phoneResult.calendarEventId || null;
    reminder.phoneSync.calendarUrl = phoneResult.calendarUrl || reminder.phoneSync.calendarUrl;
    if (phoneResult.warning) {
      reminder.phoneSync.warning = phoneResult.warning;
    }
  }

  await upsertReminder(reminder);
  await chrome.alarms.create(`${ALARM_PREFIX}${reminder.id}`, { when: reminder.remindAt });
  await updateBadge();
  notifyTabsOfReminderChange(reminder.url);

  return reminder;
}

async function snoozeReminder(id, minutes) {
  const reminder = await getReminderById(id);
  if (!reminder) return null;

  const settings = await getSettings();
  const nextTime = Date.now() + Math.max(1, Number(minutes) || 15) * 60 * 1000;
  reminder.remindAt = nextTime;
  reminder.status = 'scheduled';
  reminder.firedAt = null;
  reminder.phoneSync = {
    ...(reminder.phoneSync || {}),
    calendarUrl: buildGoogleCalendarTemplateUrl(reminder, settings.phone.eventDurationMinutes)
  };

  if (reminder.phoneSync.calendarEventId) {
    const token = await getValidGoogleToken(settings, { allowInteractive: false });
    if (token) {
      await updateGoogleCalendarEventTime(token, reminder.phoneSync.calendarEventId, reminder, {
        calendarId: settings.phone.calendarId || 'primary',
        durationMinutes: settings.phone.eventDurationMinutes || 15
      }).catch(() => {});
    }
  }

  await upsertReminder(reminder);
  await chrome.alarms.create(`${ALARM_PREFIX}${reminder.id}`, { when: reminder.remindAt });
  await chrome.notifications.clear(`${ALARM_PREFIX}${reminder.id}`).catch(() => {});
  await updateBadge();
  notifyTabsOfReminderChange(reminder.url);

  return reminder;
}

async function rescheduleReminder(id, remindAt, note) {
  const reminder = await getReminderById(id);
  if (!reminder) return null;

  const settings = await getSettings();
  reminder.remindAt = Math.max(Date.now() + 10_000, Number(remindAt));
  if (typeof note === 'string') {
    reminder.note = note.trim().slice(0, 160);
  }
  reminder.status = 'scheduled';
  reminder.firedAt = null;
  reminder.phoneSync = {
    ...(reminder.phoneSync || {}),
    calendarUrl: buildGoogleCalendarTemplateUrl(reminder, settings.phone.eventDurationMinutes)
  };

  if (reminder.phoneSync.calendarEventId) {
    const token = await getValidGoogleToken(settings, { allowInteractive: false });
    if (token) {
      await updateGoogleCalendarEventTime(token, reminder.phoneSync.calendarEventId, reminder, {
        calendarId: settings.phone.calendarId || 'primary',
        durationMinutes: settings.phone.eventDurationMinutes || 15
      }).catch(() => {});
    }
  }

  await upsertReminder(reminder);
  await chrome.alarms.create(`${ALARM_PREFIX}${reminder.id}`, { when: reminder.remindAt });
  await updateBadge();
  notifyTabsOfReminderChange(reminder.url);

  return reminder;
}

async function completeReminder(id) {
  const reminder = await getReminderById(id);
  if (!reminder) return null;

  reminder.status = 'completed';
  reminder.completedAt = Date.now();
  await upsertReminder(reminder);
  await chrome.alarms.clear(`${ALARM_PREFIX}${reminder.id}`);
  await chrome.notifications.clear(`${ALARM_PREFIX}${reminder.id}`).catch(() => {});
  await updateBadge();
  notifyTabsOfReminderChange(reminder.url);

  return reminder;
}

async function deleteReminder(id) {
  const removed = await removeReminder(id);
  await chrome.alarms.clear(`${ALARM_PREFIX}${id}`);
  await chrome.notifications.clear(`${ALARM_PREFIX}${id}`).catch(() => {});

  if (removed && removed.phoneSync && removed.phoneSync.calendarEventId) {
    const settings = await getSettings();
    const token = await getValidGoogleToken(settings, { allowInteractive: false });
    if (token) {
      await deleteGoogleCalendarEvent(
        token,
        removed.phoneSync.calendarEventId,
        settings.phone.calendarId || 'primary'
      );
    }
  }

  await updateBadge();
  if (removed) notifyTabsOfReminderChange(removed.url);
  return removed;
}

function notifyTabsOfReminderChange(url) {
  const norm = normalizeUrlForMatch(url);
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs || []) {
      if (!tab.id || !tab.url) continue;
      if (!url || normalizeUrlForMatch(tab.url) === norm) {
        chrome.tabs.sendMessage(tab.id, { type: 'REMINDERS_UPDATED' }).catch(() => {});
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Context Menu Handler (Right-Click Fallback)
// ---------------------------------------------------------------------------

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab || tab.id == null) return;

  // First try asking the content script on Gemini/ChatGPT/Claude to open its in-page popover
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, {
      type: 'OPEN_CONTEXT_POPOVER',
      selectionText: info.selectionText || ''
    });
    if (resp && resp.ok) return;
  } catch {
    // Tab doesn't have our content script (e.g. generic website) -> fall through to quick-add
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.PENDING_QUICK_ADD]: {
      url: tab.url || '',
      chatTitle: tab.title || 'Saved Page',
      platform: detectPlatformFromUrl(tab.url || ''),
      messageText: info.selectionText || tab.title || '',
      createdAt: Date.now()
    }
  });

  await chrome.windows.create({
    url: chrome.runtime.getURL('popup/popup.html?quickAdd=1'),
    type: 'popup',
    width: 420,
    height: 580
  });
});

// ---------------------------------------------------------------------------
// Runtime Message Bus (Popup, Options, Content Scripts)
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) => {
      console.error('[AI Reply Reminder] Message error:', message && message.type, err);
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    });
  return true;
});

async function handleMessage(message) {
  if (!message || !message.type) return {};

  switch (message.type) {
    case 'GET_STATE': {
      const [settings, reminders, auth] = await Promise.all([
        getSettings(),
        getReminders(),
        getGoogleAuth()
      ]);
      const googleConnected = Boolean(auth && auth.accessToken && auth.expiresAt > Date.now());
      return { settings, reminders, googleConnected };
    }

    case 'GET_PAGE_CONTEXT': {
      const [settings, reminders] = await Promise.all([getSettings(), getReminders()]);
      const normUrl = normalizeUrlForMatch(message.url || '');
      const pageReminders = reminders.filter(
        (r) => r.status !== 'completed' && normalizeUrlForMatch(r.url) === normUrl
      );
      return { settings, pageReminders };
    }

    case 'CREATE_REMINDER': {
      const reminder = await createReminder(message.data || {});
      return { reminder };
    }

    case 'SNOOZE_REMINDER': {
      const reminder = await snoozeReminder(message.id, message.minutes);
      return { reminder };
    }

    case 'RESCHEDULE_REMINDER': {
      const reminder = await rescheduleReminder(message.id, message.remindAt, message.note);
      return { reminder };
    }

    case 'COMPLETE_REMINDER': {
      const reminder = await completeReminder(message.id);
      return { reminder };
    }

    case 'DELETE_REMINDER': {
      await deleteReminder(message.id);
      return {};
    }

    case 'CLEAR_COMPLETED': {
      const reminders = await getReminders();
      const active = reminders.filter((r) => r.status !== 'completed');
      await setReminders(active);
      await updateBadge();
      return { remainingCount: active.length };
    }

    case 'OPEN_REMINDER': {
      const reminder = await getReminderById(message.id);
      if (reminder) {
        await openAndHighlightReminder(reminder, { activate: true });
      }
      return {};
    }

    case 'OPEN_CALENDAR_LINK': {
      const reminder = await getReminderById(message.id);
      if (reminder) {
        const settings = await getSettings();
        const url =
          (reminder.phoneSync && reminder.phoneSync.calendarUrl) ||
          buildGoogleCalendarTemplateUrl(reminder, settings.phone.eventDurationMinutes);
        await chrome.tabs.create({ url, active: true });
      }
      return {};
    }

    case 'SAVE_SETTINGS': {
      const settings = await saveSettings(message.settings || {});
      await syncContextMenu(settings);
      await updateBadge();
      chrome.tabs.query({}, (tabs) => {
        for (const tab of tabs || []) {
          if (tab.id != null) {
            chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings }).catch(() => {});
          }
        }
      });
      return { settings };
    }

    case 'TEST_SOUND': {
      await playNotificationChime(message.style || 'gentle');
      return {};
    }

    case 'TEST_NOTIFICATION': {
      const settings = await getSettings();
      if (settings.notifications.soundEnabled) {
        await playNotificationChime(settings.notifications.soundStyle);
      }
      if (settings.notifications.desktopEnabled) {
        const snoozeMins = Number(settings.notifications.defaultSnoozeMinutes) || 15;
        await chrome.notifications.create(`${TEST_NOTIFICATION_PREFIX}${Date.now()}`, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icons/icon128.png'),
          title: 'AI Reply Reminder • Test Notification',
          message: 'Your desktop notification, persistence, and chime settings are working!',
          contextMessage: 'Google Gemini / ChatGPT / Claude',
          priority: 2,
          requireInteraction: Boolean(settings.notifications.persistent),
          buttons: [
            { title: 'Open Chat' },
            { title: `Snooze ${snoozeMins}m` }
          ]
        });
      }
      return { desktopEnabled: settings.notifications.desktopEnabled };
    }

    case 'GOOGLE_CONNECT': {
      const settings = await getSettings();
      const clientId = (message.clientId || settings.phone.oauthClientId || '').trim();
      if (!clientId) {
        throw new Error('Please paste your Google OAuth Client ID first.');
      }
      const auth = await authorizeGoogleCalendar(clientId, { interactive: true });
      await saveGoogleAuth(auth);
      if (clientId !== settings.phone.oauthClientId) {
        await saveSettings({ phone: { oauthClientId: clientId } });
      }
      return { connected: true, expiresAt: auth.expiresAt };
    }

    case 'GOOGLE_DISCONNECT': {
      await saveGoogleAuth(null);
      return { connected: false };
    }

    case 'GOOGLE_TEST_SYNC': {
      const settings = await getSettings();
      const token = await getValidGoogleToken(settings, { allowInteractive: true });
      if (!token) {
        throw new Error('Not connected to Google Calendar. Click "Connect Google Account" first.');
      }
      const sample = {
        platform: 'gemini',
        chatTitle: 'AI Reply Reminder Test',
        note: 'Test phone notification from AI Reply Reminder',
        snippet: 'If you see this event in your Google Calendar app, phone alerts are ready!',
        url: 'https://gemini.google.com/',
        remindAt: Date.now() + 2 * 60 * 1000
      };
      const created = await createGoogleCalendarEvent(token, sample, {
        calendarId: settings.phone.calendarId || 'primary',
        durationMinutes: 10
      });
      return { eventId: created.eventId, htmlLink: created.htmlLink };
    }

    case 'IMPORT_DATA': {
      const imported = message.data || {};
      if (Array.isArray(imported.reminders)) {
        const existing = await getReminders();
        const byId = new Map(existing.map((r) => [r.id, r]));
        for (const r of imported.reminders) {
          if (r && r.id && r.remindAt) {
            byId.set(r.id, r);
          }
        }
        await setReminders(Array.from(byId.values()));
      }
      if (imported.settings) {
        await saveSettings(imported.settings);
      }
      await reconcileAlarmsAndMissedReminders();
      await updateBadge();
      return {};
    }

    default:
      return {};
  }
}
