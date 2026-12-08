/**
 * Shadow DOM isolated popover for creating a reminder right next to an AI message.
 */

(function () {
  const ns = (window.__AI_REPLY_REMINDER__ = window.__AI_REPLY_REMINDER__ || {});

  const DEFAULT_PRESETS = [
    { id: '30m', label: 'In 30 min', kind: 'relative', minutes: 30 },
    { id: '1h', label: 'In 1 hour', kind: 'relative', minutes: 60 },
    { id: '3h', label: 'In 3 hours', kind: 'relative', minutes: 180 },
    { id: 'tonight', label: 'Tonight 8 PM', kind: 'timeOfDay', dayOffset: 0, hour: 20, minute: 0 },
    { id: 'tomorrow', label: 'Tomorrow 9 AM', kind: 'timeOfDay', dayOffset: 1, hour: 9, minute: 0 }
  ];

  function computePresetTimestamp(preset, now = new Date()) {
    const base = now instanceof Date ? now : new Date(now);
    if (preset.kind === 'relative') {
      const mins = Math.max(1, Number(preset.minutes) || 30);
      return base.getTime() + mins * 60 * 1000;
    }
    if (preset.kind === 'timeOfDay') {
      const target = new Date(base.getTime());
      target.setDate(target.getDate() + (Number(preset.dayOffset) || 0));
      target.setHours(
        Number.isFinite(Number(preset.hour)) ? Number(preset.hour) : 9,
        Number.isFinite(Number(preset.minute)) ? Number(preset.minute) : 0,
        0,
        0
      );
      if (target.getTime() <= base.getTime() + 2 * 60 * 1000) {
        target.setDate(target.getDate() + 1);
      }
      return target.getTime();
    }
    return base.getTime() + 60 * 60 * 1000;
  }

  function toLocalInputValue(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function detectDarkTheme() {
    try {
      const bg = window.getComputedStyle(document.body).backgroundColor;
      const match = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (match) {
        const lum = 0.2126 * Number(match[1]) + 0.7152 * Number(match[2]) + 0.0722 * Number(match[3]);
        if (lum < 128) return true;
        if (lum > 180) return false;
      }
    } catch {
      // fallback
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  const POPOVER_CSS = `
    :host {
      all: initial;
      position: fixed;
      z-index: 2147483646;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }

    * {
      box-sizing: border-box;
    }

    .card {
      --bg: #ffffff;
      --surface: #f4f5f8;
      --border: #e2e5ee;
      --text: #111827;
      --muted: #6b7280;
      --accent: #4f46e5;
      --accent-2: #7c3aed;
      --accent-soft: rgba(79, 70, 229, 0.12);
      --danger: #dc2626;
      --success: #059669;
      --shadow: 0 20px 50px rgba(15, 23, 42, 0.22), 0 4px 12px rgba(15, 23, 42, 0.08);

      width: 348px;
      max-width: calc(100vw - 24px);
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: var(--shadow);
      overflow: hidden;
      animation: popIn 0.14s ease-out;
    }

    .card.dark {
      --bg: #181a20;
      --surface: #232630;
      --border: #323645;
      --text: #f3f4f6;
      --muted: #9ca3af;
      --accent: #818cf8;
      --accent-2: #a78bfa;
      --accent-soft: rgba(129, 140, 248, 0.18);
      --danger: #f87171;
      --success: #34d399;
      --shadow: 0 22px 54px rgba(0, 0, 0, 0.55), 0 4px 14px rgba(0, 0, 0, 0.35);
    }

    @keyframes popIn {
      from { opacity: 0; transform: translateY(4px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 13px 15px 11px;
      border-bottom: 1px solid var(--border);
    }

    .title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .icon-badge {
      width: 26px;
      height: 26px;
      border-radius: 8px;
      background: linear-gradient(135deg, #4f46e5, #7c3aed);
      display: grid;
      place-items: center;
      color: #fff;
      flex-shrink: 0;
    }

    .title {
      font-size: 14px;
      font-weight: 650;
      letter-spacing: -0.01em;
    }

    .close-btn {
      width: 26px;
      height: 26px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      font-size: 18px;
      line-height: 1;
      display: grid;
      place-items: center;
    }

    .close-btn:hover {
      background: var(--surface);
      color: var(--text);
    }

    .body {
      padding: 13px 15px 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .snippet {
      font-size: 12px;
      line-height: 1.45;
      color: var(--muted);
      background: var(--surface);
      border-left: 3px solid var(--accent);
      border-radius: 0 8px 8px 0;
      padding: 8px 10px;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }

    .field-label {
      display: block;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin-bottom: 6px;
    }

    .input {
      width: 100%;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: var(--surface);
      color: var(--text);
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.15s ease;
    }

    .input:focus {
      border-color: var(--accent);
    }

    .presets {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .preset-btn {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      border-radius: 999px;
      padding: 5px 10px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.14s ease;
    }

    .preset-btn:hover {
      border-color: var(--accent);
      color: var(--accent);
    }

    .preset-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }

    .phone-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-radius: 10px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 12.5px;
    }

    .phone-label {
      display: flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      user-select: none;
    }

    .phone-label input {
      accent-color: #4f46e5;
      width: 15px;
      height: 15px;
      cursor: pointer;
    }

    .mode-pill {
      font-size: 10.5px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--accent-soft);
      color: var(--accent);
      white-space: nowrap;
    }

    .error {
      font-size: 12px;
      color: var(--danger);
      display: none;
    }

    .error.show {
      display: block;
    }

    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 11px 15px;
      border-top: 1px solid var(--border);
      background: var(--surface);
    }

    .btn {
      border: none;
      border-radius: 9px;
      padding: 8px 13px;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.14s ease, transform 0.1s ease;
    }

    .btn:active {
      transform: scale(0.97);
    }

    .btn-ghost {
      background: transparent;
      color: var(--muted);
    }

    .btn-ghost:hover {
      color: var(--text);
    }

    .btn-primary {
      background: linear-gradient(135deg, #4f46e5, #7c3aed);
      color: #ffffff;
      box-shadow: 0 2px 8px rgba(79, 70, 229, 0.35);
    }

    .btn-primary:hover {
      opacity: 0.94;
    }

    .btn-primary:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .saved-banner {
      padding: 18px 15px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }

    .saved-check {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: rgba(16, 185, 129, 0.16);
      color: var(--success);
      display: grid;
      place-items: center;
      font-size: 18px;
      font-weight: 700;
    }

    .saved-title {
      font-size: 14px;
      font-weight: 650;
    }

    .saved-sub {
      font-size: 12px;
      color: var(--muted);
    }
  `;

  let currentHost = null;
  let cleanupListeners = null;

  function closePopover() {
    if (cleanupListeners) {
      cleanupListeners();
      cleanupListeners = null;
    }
    if (currentHost && currentHost.parentNode) {
      currentHost.parentNode.removeChild(currentHost);
    }
    currentHost = null;
  }

  function positionHost(host, anchorRect) {
    const cardWidth = 348;
    const estHeight = 400;
    const margin = 12;

    let left = anchorRect.left;
    let top = anchorRect.bottom + 8;

    if (left + cardWidth > window.innerWidth - margin) {
      left = window.innerWidth - cardWidth - margin;
    }
    if (left < margin) left = margin;

    if (top + estHeight > window.innerHeight - margin) {
      top = Math.max(margin, anchorRect.top - estHeight - 8);
    }
    if (top < margin) top = margin;

    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
  }

  function openPopover({ anchorRect, snippet, platformName, settings, onSave }) {
    closePopover();

    const host = document.createElement('div');
    host.id = 'ai-reply-reminder-popover-host';
    host.setAttribute('data-ai-rr-ignore', 'true');
    const shadow = host.attachShadow({ mode: 'open' });

    const isDark = detectDarkTheme();
    const presets = (settings && Array.isArray(settings.presets) && settings.presets.length > 0)
      ? settings.presets
      : DEFAULT_PRESETS;
    const phoneMode = (settings && settings.phone && settings.phone.mode) || 'link';
    const defaultPhoneChecked = Boolean(settings && settings.phone && settings.phone.defaultChecked && phoneMode !== 'off');

    const defaultTs = computePresetTimestamp(presets[1] || presets[0]);

    const styleEl = document.createElement('style');
    styleEl.textContent = POPOVER_CSS;
    shadow.appendChild(styleEl);

    const card = document.createElement('div');
    card.className = `card${isDark ? ' dark' : ''}`;

    const phoneModeLabel = phoneMode === 'oauth'
      ? 'Auto-Sync'
      : phoneMode === 'link'
        ? '1-Click Link'
        : 'Off in Settings';

    card.innerHTML = `
      <div class="header">
        <div class="title-wrap">
          <div class="icon-badge" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
            </svg>
          </div>
          <span class="title">Remind me • ${escapeHtml(platformName || 'AI')}</span>
        </div>
        <button class="close-btn" type="button" title="Close" aria-label="Close">×</button>
      </div>
      <div class="body">
        <div class="snippet"></div>
        <div>
          <label class="field-label" for="rr-note">Optional Note</label>
          <input id="rr-note" class="input" type="text" maxlength="160" placeholder="e.g. Review step 2 or try this code..." />
        </div>
        <div>
          <span class="field-label">Quick Time</span>
          <div class="presets"></div>
        </div>
        <div>
          <label class="field-label" for="rr-datetime">Exact Date &amp; Time</label>
          <input id="rr-datetime" class="input" type="datetime-local" />
        </div>
        <div class="phone-row">
          <label class="phone-label">
            <input id="rr-phone" type="checkbox" ${defaultPhoneChecked ? 'checked' : ''} ${phoneMode === 'off' ? 'disabled' : ''} />
            <span>Also notify phone (Google Calendar)</span>
          </label>
          <span class="mode-pill">${escapeHtml(phoneModeLabel)}</span>
        </div>
        <div class="error" id="rr-error"></div>
      </div>
      <div class="footer">
        <button class="btn btn-ghost" type="button" id="rr-cancel">Cancel</button>
        <button class="btn btn-primary" type="button" id="rr-save">Save Reminder</button>
      </div>
    `;

    shadow.appendChild(card);
    document.documentElement.appendChild(host);
    currentHost = host;

    positionHost(host, anchorRect);

    const snippetEl = card.querySelector('.snippet');
    snippetEl.textContent = snippet ? `"${snippet}"` : 'Saved AI reply from this conversation.';

    const noteInput = card.querySelector('#rr-note');
    const dateInput = card.querySelector('#rr-datetime');
    const phoneCheckbox = card.querySelector('#rr-phone');
    const presetsWrap = card.querySelector('.presets');
    const errorEl = card.querySelector('#rr-error');
    const saveBtn = card.querySelector('#rr-save');

    dateInput.value = toLocalInputValue(defaultTs);

    let selectedPresetId = (presets[1] || presets[0]).id;

    function renderPresets() {
      presetsWrap.innerHTML = '';
      for (const preset of presets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `preset-btn${preset.id === selectedPresetId ? ' active' : ''}`;
        btn.textContent = preset.label;
        btn.addEventListener('click', () => {
          selectedPresetId = preset.id;
          const ts = computePresetTimestamp(preset);
          dateInput.value = toLocalInputValue(ts);
          renderPresets();
          errorEl.classList.remove('show');
        });
        presetsWrap.appendChild(btn);
      }
    }
    renderPresets();

    dateInput.addEventListener('input', () => {
      selectedPresetId = null;
      renderPresets();
      errorEl.classList.remove('show');
    });

    card.querySelector('.close-btn').addEventListener('click', closePopover);
    card.querySelector('#rr-cancel').addEventListener('click', closePopover);

    async function handleSubmit() {
      const parsedMs = new Date(dateInput.value).getTime();
      if (!Number.isFinite(parsedMs) || parsedMs <= Date.now() + 5000) {
        errorEl.textContent = 'Please choose a time in the future.';
        errorEl.classList.add('show');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      errorEl.classList.remove('show');

      try {
        const result = await onSave({
          note: noteInput.value.trim(),
          remindAt: parsedMs,
          notifyPhone: Boolean(phoneCheckbox.checked && phoneMode !== 'off'),
          phoneMode
        });

        const formatted = new Date(parsedMs).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        });

        const phoneNote =
          result && result.phoneSync && result.phoneSync.status === 'synced'
            ? 'Synced to Google Calendar for phone alert.'
            : result && result.phoneSync && result.phoneSync.status === 'link_opened'
              ? 'Opened Google Calendar tab — click Save to alert your phone.'
              : 'You will be notified on desktop.';

        card.innerHTML = `
          <div class="saved-banner">
            <div class="saved-check">✓</div>
            <div class="saved-title">Reminder Scheduled</div>
            <div class="saved-sub">${escapeHtml(formatted)} • ${escapeHtml(phoneNote)}</div>
          </div>
        `;
        setTimeout(closePopover, 1350);
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Reminder';
        errorEl.textContent = (err && err.message) || 'Could not save reminder. Try again.';
        errorEl.classList.add('show');
      }
    }

    saveBtn.addEventListener('click', handleSubmit);
    noteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSubmit();
      }
    });

    // Close on Escape or outside click
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closePopover();
    };
    const onPointerDown = (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.includes(host)) {
        closePopover();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown, true);
    }, 30);

    cleanupListeners = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };

    setTimeout(() => noteInput.focus(), 40);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  ns.popover = {
    openPopover,
    closePopover
  };
})();
