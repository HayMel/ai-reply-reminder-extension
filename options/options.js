import { DEFAULT_PRESETS, PLATFORMS } from '../shared/defaults.js';
import { getOAuthRedirectUri } from '../shared/calendar.js';
import {
  categorizeReminders,
  formatRelativeCountdown,
  formatScheduledTime,
  toLocalDateTimeInputValue
} from '../shared/time.js';

let currentSettings = null;
let allReminders = [];
let googleConnected = false;
let toastTimer = null;

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false }));
  });
}

function showToast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadState() {
  const res = await sendMsg({ type: 'GET_STATE' });
  if (!res.ok) return;

  currentSettings = res.settings;
  allReminders = res.reminders || [];
  googleConnected = Boolean(res.googleConnected);

  hydrateForm();
  renderPresets();
  renderReminders();
}

function hydrateForm() {
  const n = currentSettings.notifications;
  const p = currentSettings.phone;
  const pl = currentSettings.platforms;

  document.getElementById('opt-desktop').checked = Boolean(n.desktopEnabled);
  document.getElementById('opt-persistent').checked = Boolean(n.persistent);
  document.getElementById('opt-sound').checked = Boolean(n.soundEnabled);
  document.getElementById('opt-sound-style').value = n.soundStyle || 'gentle';
  document.getElementById('opt-badge').checked = Boolean(n.badgeEnabled);
  document.getElementById('opt-auto-open').checked = Boolean(n.autoOpenTab);
  document.getElementById('opt-snooze').value = String(n.defaultSnoozeMinutes || 15);

  document.querySelectorAll('input[name="phone-mode"]').forEach((radio) => {
    radio.checked = radio.value === (p.mode || 'link');
  });
  document.getElementById('opt-phone-default').checked = Boolean(p.defaultChecked);
  document.getElementById('opt-client-id').value = p.oauthClientId || '';
  document.getElementById('opt-redirect-uri').value = getOAuthRedirectUri();

  const pill = document.getElementById('google-status-pill');
  const connectBtn = document.getElementById('btn-google-connect');
  const disconnectBtn = document.getElementById('btn-google-disconnect');

  if (googleConnected) {
    pill.textContent = 'Google Connected';
    pill.classList.add('connected');
    connectBtn.textContent = 'Reconnect';
    disconnectBtn.classList.remove('hidden');
  } else {
    pill.textContent = p.mode === 'link' ? '1-Click Link Ready' : 'Not Connected';
    pill.classList.remove('connected');
    connectBtn.textContent = 'Connect Google Account';
    disconnectBtn.classList.add('hidden');
  }

  document.getElementById('opt-plat-gemini').checked = pl.gemini !== false;
  document.getElementById('opt-plat-chatgpt').checked = pl.chatgpt !== false;
  document.getElementById('opt-plat-claude').checked = pl.claude !== false;
  document.getElementById('opt-plat-context').checked = pl.contextMenu !== false;
}

async function persistPartialSettings(partial, toastMsg = 'Settings saved') {
  const res = await sendMsg({ type: 'SAVE_SETTINGS', settings: partial });
  if (res.ok) {
    currentSettings = res.settings;
    hydrateForm();
    if (toastMsg) showToast(toastMsg);
  }
}

// ---------------------------------------------------------------------------
// Presets Editor
// ---------------------------------------------------------------------------

function describePreset(preset) {
  if (preset.kind === 'relative') {
    const mins = Number(preset.minutes) || 30;
    return mins >= 60 && mins % 60 === 0 ? `+${mins / 60}h` : `+${mins}m`;
  }
  const hh = String(preset.hour ?? 9).padStart(2, '0');
  const mm = String(preset.minute ?? 0).padStart(2, '0');
  return `${preset.dayOffset === 1 ? 'Tomorrow' : 'Today'} ${hh}:${mm}`;
}

function renderPresets() {
  const container = document.getElementById('presets-list');
  container.innerHTML = '';

  for (const preset of currentSettings.presets || []) {
    const chip = document.createElement('div');
    chip.className = 'preset-chip';
    chip.innerHTML = `
      <span>${escapeHtml(preset.label)}</span>
      <small>${escapeHtml(describePreset(preset))}</small>
      <button type="button" data-remove-preset="${escapeHtml(preset.id)}" title="Remove preset">×</button>
    `;
    container.appendChild(chip);
  }
}

// ---------------------------------------------------------------------------
// Reminders Manager
// ---------------------------------------------------------------------------

function renderReminders() {
  const activeCount = allReminders.filter((r) => r.status !== 'completed').length;
  document.getElementById('nav-reminder-count').textContent = activeCount;

  const query = document.getElementById('filter-search').value.trim().toLowerCase();
  const statusFilter = document.getElementById('filter-status').value;
  const platformFilter = document.getElementById('filter-platform').value;

  const buckets = categorizeReminders(allReminders);
  let items = [];
  if (statusFilter === 'upcoming') items = buckets.upcoming;
  else if (statusFilter === 'due') items = buckets.due;
  else if (statusFilter === 'completed') items = buckets.completed;
  else items = [...buckets.due, ...buckets.upcoming, ...buckets.completed];

  if (platformFilter !== 'all') {
    items = items.filter((r) => r.platform === platformFilter);
  }

  if (query) {
    items = items.filter((r) =>
      [r.note, r.snippet, r.chatTitle, r.url]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(query))
    );
  }

  const container = document.getElementById('all-reminders-list');
  if (items.length === 0) {
    container.innerHTML = `<div class="empty-msg">No reminders match your current filter.</div>`;
    return;
  }

  const now = Date.now();
  container.innerHTML = '';

  for (const r of items) {
    const platform = PLATFORMS[r.platform] || PLATFORMS.web;
    const isDone = r.status === 'completed';
    const isDue = !isDone && (r.status === 'fired' || r.remindAt <= now);
    const phoneSynced = r.phoneSync && r.phoneSync.status === 'synced';

    const row = document.createElement('div');
    row.className = `rem-row${isDue ? ' due' : ''}`;
    row.innerHTML = `
      <div class="rem-top">
        <div class="rem-badges">
          <span class="pill" style="background:${platform.badgeBg};color:${platform.badgeText}">
            ${escapeHtml(platform.name)}
          </span>
          ${isDue ? '<span class="pill pill-due">Due</span>' : ''}
          ${isDone ? '<span class="pill pill-done">Done</span>' : ''}
          ${phoneSynced ? '<span class="pill pill-phone">Google Calendar Synced</span>' : ''}
        </div>
        <span class="hint">
          ${escapeHtml(formatScheduledTime(r.remindAt))}
          ${!isDone ? ` (${escapeHtml(formatRelativeCountdown(r.remindAt))})` : ''}
        </span>
      </div>
      ${r.note ? `<strong>${escapeHtml(r.note)}</strong>` : ''}
      ${r.snippet ? `<div class="rem-snippet">"${escapeHtml(r.snippet)}"</div>` : ''}
      <div class="rem-footer">
        <span class="hint">${escapeHtml(r.chatTitle || r.url || 'Saved conversation')}</span>
        <div class="rem-actions">
          <button class="btn btn-secondary" data-action="open" data-id="${escapeHtml(r.id)}" type="button">Open &amp; Highlight</button>
          ${!isDone ? `<button class="btn btn-secondary" data-action="reschedule" data-id="${escapeHtml(r.id)}" type="button">Reschedule</button>` : ''}
          ${!isDone ? `<button class="btn btn-secondary" data-action="gcal" data-id="${escapeHtml(r.id)}" type="button">Phone Calendar</button>` : ''}
          ${!isDone ? `<button class="btn btn-secondary" data-action="done" data-id="${escapeHtml(r.id)}" type="button">Mark Done</button>` : ''}
          <button class="btn btn-danger" data-action="delete" data-id="${escapeHtml(r.id)}" type="button">Delete</button>
        </div>
      </div>
      <div class="reschedule-bar hidden" data-reschedule-for="${escapeHtml(r.id)}">
        <div class="input-row">
          <input type="datetime-local" class="input" value="${escapeHtml(toLocalDateTimeInputValue(Math.max(Date.now() + 300_000, r.remindAt)))}" />
          <button class="btn btn-primary" data-action="save-reschedule" data-id="${escapeHtml(r.id)}" type="button">Save Time</button>
        </div>
      </div>
    `;

    container.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// Wire Event Listeners
// ---------------------------------------------------------------------------

// Notification toggles
document.getElementById('opt-desktop').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { desktopEnabled: e.target.checked } })
);
document.getElementById('opt-persistent').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { persistent: e.target.checked } })
);
document.getElementById('opt-sound').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { soundEnabled: e.target.checked } })
);
document.getElementById('opt-sound-style').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { soundStyle: e.target.value } })
);
document.getElementById('opt-badge').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { badgeEnabled: e.target.checked } })
);
document.getElementById('opt-auto-open').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { autoOpenTab: e.target.checked } })
);
document.getElementById('opt-snooze').addEventListener('change', (e) =>
  persistPartialSettings({ notifications: { defaultSnoozeMinutes: Number(e.target.value) } })
);

document.getElementById('btn-test-sound').addEventListener('click', async () => {
  const style = document.getElementById('opt-sound-style').value;
  await sendMsg({ type: 'TEST_SOUND', style });
});

document.getElementById('btn-test-notif').addEventListener('click', async () => {
  const res = await sendMsg({ type: 'TEST_NOTIFICATION' });
  if (res.ok) {
    showToast(
      res.desktopEnabled
        ? 'Test notification sent!'
        : 'Desktop notifications are currently turned off above.'
    );
  }
});

// Phone sync settings
document.querySelectorAll('input[name="phone-mode"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (e.target.checked) {
      persistPartialSettings({ phone: { mode: e.target.value } });
    }
  });
});

document.getElementById('opt-phone-default').addEventListener('change', (e) =>
  persistPartialSettings({ phone: { defaultChecked: e.target.checked } })
);

document.getElementById('opt-client-id').addEventListener('change', (e) =>
  persistPartialSettings({ phone: { oauthClientId: e.target.value.trim() } })
);

document.getElementById('btn-copy-redirect').addEventListener('click', async () => {
  const uri = document.getElementById('opt-redirect-uri').value;
  try {
    await navigator.clipboard.writeText(uri);
    showToast('Redirect URI copied!');
  } catch {
    showToast('Copy failed — select the text manually.');
  }
});

document.getElementById('btn-google-connect').addEventListener('click', async () => {
  const clientId = document.getElementById('opt-client-id').value.trim();
  const feedback = document.getElementById('oauth-feedback');
  feedback.textContent = 'Opening Google sign-in…';

  const res = await sendMsg({ type: 'GOOGLE_CONNECT', clientId });
  if (res.ok) {
    googleConnected = true;
    await persistPartialSettings({ phone: { mode: 'oauth', oauthClientId: clientId } }, null);
    feedback.textContent = 'Connected! Phone reminders will now auto-sync to Google Calendar.';
    showToast('Google account connected!');
  } else {
    feedback.textContent = res.error || 'Could not connect Google account.';
  }
});

document.getElementById('btn-google-disconnect').addEventListener('click', async () => {
  await sendMsg({ type: 'GOOGLE_DISCONNECT' });
  googleConnected = false;
  hydrateForm();
  document.getElementById('oauth-feedback').textContent = 'Disconnected.';
  showToast('Google account disconnected');
});

document.getElementById('btn-google-test').addEventListener('click', async () => {
  const feedback = document.getElementById('oauth-feedback');
  feedback.textContent = 'Creating test event in Google Calendar…';
  const res = await sendMsg({ type: 'GOOGLE_TEST_SYNC' });
  if (res.ok) {
    feedback.textContent = 'Test event created for 2 minutes from now! Check your phone Calendar app.';
    showToast('Test Calendar event created!');
  } else {
    feedback.textContent = res.error || 'Calendar sync test failed.';
  }
});

// Platforms toggles
document.getElementById('opt-plat-gemini').addEventListener('change', (e) =>
  persistPartialSettings({ platforms: { gemini: e.target.checked } })
);
document.getElementById('opt-plat-chatgpt').addEventListener('change', (e) =>
  persistPartialSettings({ platforms: { chatgpt: e.target.checked } })
);
document.getElementById('opt-plat-claude').addEventListener('change', (e) =>
  persistPartialSettings({ platforms: { claude: e.target.checked } })
);
document.getElementById('opt-plat-context').addEventListener('change', (e) =>
  persistPartialSettings({ platforms: { contextMenu: e.target.checked } })
);

// Presets editor
const kindSelect = document.getElementById('new-preset-kind');
const minsInput = document.getElementById('new-preset-minutes');
const timeInput = document.getElementById('new-preset-time');
const daySelect = document.getElementById('new-preset-day');

kindSelect.addEventListener('change', () => {
  const isRel = kindSelect.value === 'relative';
  minsInput.classList.toggle('hidden', !isRel);
  timeInput.classList.toggle('hidden', isRel);
  daySelect.classList.toggle('hidden', isRel);
});

document.getElementById('btn-add-preset').addEventListener('click', async () => {
  const label = document.getElementById('new-preset-label').value.trim();
  if (!label) {
    showToast('Enter a label for the preset.');
    return;
  }

  let preset;
  if (kindSelect.value === 'relative') {
    const minutes = Math.max(1, Number(minsInput.value) || 60);
    preset = { id: `custom_${Date.now()}`, label, kind: 'relative', minutes };
  } else {
    const [hStr, mStr] = (timeInput.value || '21:00').split(':');
    preset = {
      id: `custom_${Date.now()}`,
      label,
      kind: 'timeOfDay',
      dayOffset: Number(daySelect.value) || 0,
      hour: Number(hStr) || 21,
      minute: Number(mStr) || 0
    };
  }

  const nextPresets = [...(currentSettings.presets || []), preset];
  await persistPartialSettings({ presets: nextPresets }, 'Preset added');
  document.getElementById('new-preset-label').value = '';
  renderPresets();
});

document.getElementById('presets-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-remove-preset]');
  if (!btn) return;
  const id = btn.dataset.removePreset;
  const nextPresets = (currentSettings.presets || []).filter((p) => p.id !== id);
  if (nextPresets.length === 0) {
    showToast('Keep at least one preset.');
    return;
  }
  await persistPartialSettings({ presets: nextPresets }, 'Preset removed');
  renderPresets();
});

document.getElementById('btn-reset-presets').addEventListener('click', async () => {
  await persistPartialSettings({ presets: DEFAULT_PRESETS.map((p) => ({ ...p })) }, 'Presets reset');
  renderPresets();
});

// Reminders manager filters & actions
['filter-search', 'filter-status', 'filter-platform'].forEach((id) => {
  document.getElementById(id).addEventListener('input', renderReminders);
  document.getElementById(id).addEventListener('change', renderReminders);
});

document.getElementById('all-reminders-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;

  if (action === 'open') {
    await sendMsg({ type: 'OPEN_REMINDER', id });
  } else if (action === 'gcal') {
    await sendMsg({ type: 'OPEN_CALENDAR_LINK', id });
  } else if (action === 'done') {
    await sendMsg({ type: 'COMPLETE_REMINDER', id });
    await loadState();
    showToast('Marked as done');
  } else if (action === 'delete') {
    await sendMsg({ type: 'DELETE_REMINDER', id });
    await loadState();
    showToast('Reminder deleted');
  } else if (action === 'reschedule') {
    const bar = document.querySelector(`[data-reschedule-for="${CSS.escape(id)}"]`);
    if (bar) bar.classList.toggle('hidden');
  } else if (action === 'save-reschedule') {
    const bar = document.querySelector(`[data-reschedule-for="${CSS.escape(id)}"]`);
    const input = bar && bar.querySelector('input[type="datetime-local"]');
    const ts = input ? new Date(input.value).getTime() : NaN;
    if (!Number.isFinite(ts) || ts <= Date.now() + 5000) {
      showToast('Pick a future date & time.');
      return;
    }
    await sendMsg({ type: 'RESCHEDULE_REMINDER', id, remindAt: ts });
    await loadState();
    showToast('Reminder rescheduled');
  }
});

// Backup Export / Import / Clear Done
document.getElementById('btn-export').addEventListener('click', () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    version: '1.0.0',
    settings: currentSettings,
    reminders: allReminders
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ai-reply-reminders-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported JSON backup');
});

document.getElementById('btn-import').addEventListener('click', () => {
  document.getElementById('file-import').click();
});

document.getElementById('file-import').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    await sendMsg({ type: 'IMPORT_DATA', data: parsed });
    await loadState();
    showToast('Backup imported!');
  } catch {
    showToast('Invalid JSON backup file.');
  } finally {
    e.target.value = '';
  }
});

document.getElementById('btn-clear-done').addEventListener('click', async () => {
  await sendMsg({ type: 'CLEAR_COMPLETED' });
  await loadState();
  showToast('Cleared completed reminders');
});

// Active sidebar link highlight on scroll/click
document.querySelectorAll('.nav-link').forEach((link) => {
  link.addEventListener('click', () => {
    document.querySelectorAll('.nav-link').forEach((l) => l.classList.remove('active'));
    link.classList.add('active');
  });
});

// Boot
loadState();
