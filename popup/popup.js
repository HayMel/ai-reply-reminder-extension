import { PLATFORMS, STORAGE_KEYS, detectPlatformFromUrl } from '../shared/defaults.js';
import {
  categorizeReminders,
  computePresetTimestamp,
  formatRelativeCountdown,
  formatScheduledTime,
  toLocalDateTimeInputValue
} from '../shared/time.js';

let state = {
  settings: null,
  reminders: [],
  activeTab: 'upcoming',
  quickAddSource: null
};

const listEl = document.getElementById('reminder-list');
const statusLineEl = document.getElementById('status-line');
const channelsSummaryEl = document.getElementById('channels-summary');
const clearCompletedBtn = document.getElementById('btn-clear-completed');

const quickAddPanel = document.getElementById('quick-add-panel');
const qaPreview = document.getElementById('qa-preview');
const qaNote = document.getElementById('qa-note');
const qaPresets = document.getElementById('qa-presets');
const qaDatetime = document.getElementById('qa-datetime');
const qaPhone = document.getElementById('qa-phone');
const qaError = document.getElementById('qa-error');

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false }));
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadState(autoSelectDueTab = false) {
  const res = await sendMsg({ type: 'GET_STATE' });
  if (!res.ok) return;

  state.settings = res.settings;
  state.reminders = res.reminders || [];

  const buckets = categorizeReminders(state.reminders);
  if (autoSelectDueTab && buckets.due.length > 0) {
    state.activeTab = 'due';
  }

  render();
}

function render() {
  const buckets = categorizeReminders(state.reminders);

  document.getElementById('count-upcoming').textContent = buckets.upcoming.length;
  const dueBadge = document.getElementById('count-due');
  dueBadge.textContent = buckets.due.length;
  dueBadge.classList.toggle('has-items', buckets.due.length > 0);
  document.getElementById('count-completed').textContent = buckets.completed.length;

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  const activeTotal = buckets.upcoming.length + buckets.due.length;
  statusLineEl.textContent =
    buckets.due.length > 0
      ? `${buckets.due.length} due now • ${buckets.upcoming.length} upcoming`
      : activeTotal > 0
        ? `${activeTotal} active reminder${activeTotal === 1 ? '' : 's'}`
        : 'Click the bell on any AI reply to save it';

  // Footer notification channel summary
  const n = state.settings.notifications;
  const p = state.settings.phone;
  const parts = [];
  if (n.desktopEnabled) parts.push(n.persistent ? 'Persistent' : 'Desktop');
  if (n.soundEnabled) parts.push('Sound');
  if (p.mode === 'oauth') parts.push('Phone: Auto-Sync');
  else if (p.mode === 'link') parts.push('Phone: GCal Link');
  channelsSummaryEl.textContent = parts.length > 0 ? parts.join(' • ') : 'Notifications paused';

  clearCompletedBtn.classList.toggle(
    'hidden',
    state.activeTab !== 'completed' || buckets.completed.length === 0
  );

  const items = buckets[state.activeTab] || [];
  if (items.length === 0) {
    renderEmptyState();
    return;
  }

  const snoozeMins = Number(state.settings.notifications.defaultSnoozeMinutes) || 15;
  listEl.innerHTML = '';

  for (const r of items) {
    const platform = PLATFORMS[r.platform] || PLATFORMS.web;
    const isDue = state.activeTab === 'due';
    const isDone = state.activeTab === 'completed';

    const card = document.createElement('article');
    card.className = `card${isDue ? ' due' : ''}`;

    const phoneSynced = r.phoneSync && r.phoneSync.status === 'synced';
    const timeLabel = isDone
      ? `Done • ${formatScheduledTime(r.completedAt || r.remindAt)}`
      : `${formatScheduledTime(r.remindAt)} (${formatRelativeCountdown(r.remindAt)})`;

    card.innerHTML = `
      <div class="card-top">
        <div class="badges">
          <span class="platform-pill" style="background:${platform.badgeBg};color:${platform.badgeText}">
            ${escapeHtml(platform.shortName)}
          </span>
          ${phoneSynced ? '<span class="phone-pill">Phone Synced</span>' : ''}
        </div>
        <span class="time-meta${isDue ? ' overdue' : ''}">${escapeHtml(timeLabel)}</span>
      </div>
      ${r.note ? `<div class="card-note">${escapeHtml(r.note)}</div>` : ''}
      ${r.snippet ? `<div class="card-snippet">"${escapeHtml(r.snippet)}"</div>` : ''}
      <div class="card-chat">${escapeHtml(r.chatTitle || r.url || 'Saved conversation')}</div>
      <div class="card-actions">
        <div class="action-group">
          <button class="mini-btn primary" data-action="open" data-id="${escapeHtml(r.id)}" type="button">
            Open Chat
          </button>
          ${!isDone ? `<button class="mini-btn" data-action="snooze" data-id="${escapeHtml(r.id)}" type="button">+${snoozeMins}m</button>` : ''}
          ${!isDone && !phoneSynced ? `<button class="mini-btn" data-action="gcal" data-id="${escapeHtml(r.id)}" type="button" title="Add to Google Calendar for phone alert">Phone</button>` : ''}
        </div>
        <div class="action-group">
          ${!isDone ? `<button class="mini-btn" data-action="done" data-id="${escapeHtml(r.id)}" type="button" title="Mark as done">✓</button>` : ''}
          <button class="mini-btn danger" data-action="delete" data-id="${escapeHtml(r.id)}" type="button" title="Delete reminder">✕</button>
        </div>
      </div>
    `;

    listEl.appendChild(card);
  }
}

function renderEmptyState() {
  const copy = {
    upcoming: {
      title: 'No upcoming reminders',
      body: 'Open Google Gemini, ChatGPT, or Claude and click the bell button on any AI message to save it for later.'
    },
    due: {
      title: 'All caught up!',
      body: 'No due or overdue AI replies waiting for you right now.'
    },
    completed: {
      title: 'No completed reminders yet',
      body: 'Marked reminders will appear here so you can revisit them anytime.'
    }
  }[state.activeTab];

  listEl.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
        </svg>
      </div>
      <strong>${escapeHtml(copy.title)}</strong>
      <p>${escapeHtml(copy.body)}</p>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Quick Add Flow (Current Tab or Context Menu Fallback)
// ---------------------------------------------------------------------------

async function openQuickAdd(prefill = null) {
  let source = prefill;
  if (!source) {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    source = {
      url: (tab && tab.url) || '',
      chatTitle: (tab && tab.title) || 'Current Page',
      platform: detectPlatformFromUrl((tab && tab.url) || ''),
      messageText: (tab && tab.title) || ''
    };
  }

  state.quickAddSource = source;
  qaPreview.textContent = source.messageText || source.chatTitle || source.url || 'Current page';
  qaNote.value = '';
  qaError.classList.add('hidden');

  const presets = (state.settings && state.settings.presets) || [];
  const defaultPreset = presets[1] || presets[0];
  const defaultTs = defaultPreset
    ? computePresetTimestamp(defaultPreset)
    : Date.now() + 60 * 60 * 1000;
  qaDatetime.value = toLocalDateTimeInputValue(defaultTs);

  const phoneMode = (state.settings && state.settings.phone && state.settings.phone.mode) || 'link';
  qaPhone.checked = Boolean(state.settings && state.settings.phone && state.settings.phone.defaultChecked && phoneMode !== 'off');
  qaPhone.disabled = phoneMode === 'off';

  qaPresets.innerHTML = '';
  for (const preset of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip${defaultPreset && preset.id === defaultPreset.id ? ' active' : ''}`;
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      qaPresets.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      qaDatetime.value = toLocalDateTimeInputValue(computePresetTimestamp(preset));
      qaError.classList.add('hidden');
    });
    qaPresets.appendChild(btn);
  }

  quickAddPanel.classList.remove('hidden');
  qaNote.focus();
}

function closeQuickAdd() {
  quickAddPanel.classList.add('hidden');
  state.quickAddSource = null;
}

async function saveQuickAdd() {
  const ts = new Date(qaDatetime.value).getTime();
  if (!Number.isFinite(ts) || ts <= Date.now() + 5000) {
    qaError.textContent = 'Please pick a time in the future.';
    qaError.classList.remove('hidden');
    return;
  }

  const src = state.quickAddSource || {};
  const phoneMode = (state.settings && state.settings.phone && state.settings.phone.mode) || 'link';

  const res = await sendMsg({
    type: 'CREATE_REMINDER',
    data: {
      platform: src.platform || detectPlatformFromUrl(src.url || ''),
      url: src.url || '',
      chatTitle: src.chatTitle || 'Saved Page',
      note: qaNote.value.trim(),
      messageText: src.messageText || src.chatTitle || '',
      remindAt: ts,
      notifyPhone: Boolean(qaPhone.checked && phoneMode !== 'off'),
      phoneMode
    }
  });

  if (!res.ok) {
    qaError.textContent = res.error || 'Could not save reminder.';
    qaError.classList.remove('hidden');
    return;
  }

  closeQuickAdd();
  state.activeTab = 'upcoming';
  await loadState(false);

  // If opened as a standalone context-menu quick-add window, close after saving
  if (new URLSearchParams(window.location.search).get('quickAdd') === '1') {
    setTimeout(() => window.close(), 350);
  }
}

// ---------------------------------------------------------------------------
// Wire Event Listeners
// ---------------------------------------------------------------------------

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeTab = btn.dataset.tab;
    render();
  });
});

listEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;

  const { action, id } = btn.dataset;
  if (action === 'open') {
    await sendMsg({ type: 'OPEN_REMINDER', id });
    window.close();
  } else if (action === 'snooze') {
    const mins = Number(state.settings.notifications.defaultSnoozeMinutes) || 15;
    await sendMsg({ type: 'SNOOZE_REMINDER', id, minutes: mins });
    await loadState(false);
  } else if (action === 'gcal') {
    await sendMsg({ type: 'OPEN_CALENDAR_LINK', id });
  } else if (action === 'done') {
    await sendMsg({ type: 'COMPLETE_REMINDER', id });
    await loadState(false);
  } else if (action === 'delete') {
    await sendMsg({ type: 'DELETE_REMINDER', id });
    await loadState(false);
  }
});

document.getElementById('btn-quick-add').addEventListener('click', () => {
  if (quickAddPanel.classList.contains('hidden')) {
    openQuickAdd();
  } else {
    closeQuickAdd();
  }
});

document.getElementById('btn-close-quick-add').addEventListener('click', closeQuickAdd);
document.getElementById('btn-save-quick-add').addEventListener('click', saveQuickAdd);

document.getElementById('btn-open-settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
document.getElementById('btn-footer-settings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

clearCompletedBtn.addEventListener('click', async () => {
  await sendMsg({ type: 'CLEAR_COMPLETED' });
  await loadState(false);
});

// Boot
(async function init() {
  await loadState(true);

  if (new URLSearchParams(window.location.search).get('quickAdd') === '1') {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.PENDING_QUICK_ADD);
    const prefill = stored[STORAGE_KEYS.PENDING_QUICK_ADD];
    await chrome.storage.local.remove(STORAGE_KEYS.PENDING_QUICK_ADD);
    if (prefill) {
      await openQuickAdd(prefill);
    }
  }
})();
