/**
 * Main content script injected into Google Gemini, ChatGPT, and Claude.
 * Observes AI messages, injects "Remind me" triggers, handles right-click context
 * targeting, and performs smooth scroll + highlight when jumping back from a reminder.
 */

(function () {
  const ns = window.__AI_REPLY_REMINDER__;
  if (!ns || !ns.adapters || !ns.popover) return;

  const adapter = ns.adapters.getActiveAdapter();
  if (!adapter) return;

  let currentSettings = null;
  let activePageReminders = [];
  let lastUrl = window.location.href;
  let scanTimer = null;
  let lastContextTarget = null;
  let lastContextPoint = { x: window.innerWidth / 2, y: window.innerHeight / 3 };
  const messageButtons = new WeakMap();

  const BELL_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    </svg>
  `;

  function sendRuntimeMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false });
        });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  function isPlatformEnabled() {
    if (!currentSettings || !currentSettings.platforms) return true;
    return currentSettings.platforms[adapter.id] !== false;
  }

  async function refreshPageContext() {
    const resp = await sendRuntimeMessage({
      type: 'GET_PAGE_CONTEXT',
      url: window.location.href
    });
    if (resp && resp.ok) {
      currentSettings = resp.settings;
      activePageReminders = Array.isArray(resp.pageReminders) ? resp.pageReminders : [];
    }
    if (!isPlatformEnabled()) {
      removeAllInjectedButtons();
      return;
    }
    scanAndInject();
  }

  function removeAllInjectedButtons() {
    document.querySelectorAll('.ai-rr-trigger').forEach((btn) => btn.remove());
  }

  function findMatchingReminderForMessage(text, idx) {
    for (const r of activePageReminders) {
      if (!r.fingerprint) continue;
      const score = ns.adapters.scoreMessageCandidate(r.fingerprint, text, idx);
      if (score >= 45) return r;
    }
    return null;
  }

  function formatShortTime(ms) {
    const d = new Date(ms);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function createTriggerButton(messageEl, index, floating) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ai-rr-trigger${floating ? ' ai-rr-floating' : ''}`;
    btn.setAttribute('data-ai-rr-ignore', 'true');
    btn.title = 'Remind me about this AI reply';
    btn.innerHTML = `${BELL_SVG}<span class="ai-rr-trigger-label"></span>`;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openReminderPopoverForMessage(messageEl, index, btn.getBoundingClientRect());
    });

    return btn;
  }

  function scanAndInject() {
    if (!isPlatformEnabled()) return;

    const messages = adapter.findMessageElements();
    for (let i = 0; i < messages.length; i++) {
      const msgEl = messages[i];
      msgEl.classList.add('ai-rr-msg-host');

      const actionBar = adapter.findActionBar(msgEl);
      let existingBtn = messageButtons.get(msgEl);
      if (existingBtn && !existingBtn.isConnected) {
        existingBtn = null;
      }
      if (!existingBtn && actionBar) {
        existingBtn = actionBar.querySelector(':scope > .ai-rr-trigger');
      }
      if (!existingBtn) {
        existingBtn = msgEl.querySelector(':scope > .ai-rr-trigger');
      }

      // If we previously injected a floating button and the action bar has now rendered, upgrade it
      if (existingBtn && existingBtn.classList.contains('ai-rr-floating') && actionBar) {
        existingBtn.remove();
        existingBtn = null;
      }

      if (!existingBtn) {
        if (actionBar) {
          existingBtn = createTriggerButton(msgEl, i, false);
          actionBar.appendChild(existingBtn);
        } else {
          existingBtn = createTriggerButton(msgEl, i, true);
          msgEl.appendChild(existingBtn);
        }
      }
      messageButtons.set(msgEl, existingBtn);

      const text = adapter.extractText(msgEl);
      const matchedReminder = findMatchingReminderForMessage(text, i);
      const labelEl = existingBtn.querySelector('.ai-rr-trigger-label');

      if (matchedReminder) {
        existingBtn.setAttribute('data-has-reminder', 'true');
        const label = matchedReminder.status === 'fired'
          ? 'Due'
          : formatShortTime(matchedReminder.remindAt);
        if (labelEl) labelEl.textContent = label;
        existingBtn.title = `Reminder set (${label}) — click to add another`;
      } else {
        existingBtn.removeAttribute('data-has-reminder');
        if (labelEl) labelEl.textContent = '';
        existingBtn.title = 'Remind me about this AI reply';
      }
    }
  }

  function openReminderPopoverForMessage(messageEl, messageIndex, anchorRect, overrideText = '') {
    const rawText = overrideText || (messageEl ? adapter.extractText(messageEl) : '');
    const snippet = rawText.length > 200 ? `${rawText.slice(0, 199).trimEnd()}…` : rawText;
    const fingerprint = ns.adapters.createMessageFingerprint(rawText, messageIndex);
    const chatTitle = adapter.getChatTitle();

    ns.popover.openPopover({
      anchorRect,
      snippet,
      platformName: adapter.name,
      settings: currentSettings,
      async onSave({ note, remindAt, notifyPhone, phoneMode }) {
        const resp = await sendRuntimeMessage({
          type: 'CREATE_REMINDER',
          data: {
            platform: adapter.id,
            url: window.location.href,
            chatTitle,
            note,
            messageText: rawText,
            messageIndex,
            fingerprint,
            remindAt,
            notifyPhone,
            phoneMode
          }
        });
        if (!resp || !resp.ok) {
          throw new Error((resp && resp.error) || 'Failed to save reminder.');
        }
        await refreshPageContext();
        return resp.reminder;
      }
    });
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanAndInject();
    }, 350);
  }

  // -------------------------------------------------------------------------
  // Jump-Back & Highlight Specific AI Message
  // -------------------------------------------------------------------------

  function normalizeUrl(url) {
    try {
      const u = new URL(url);
      return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
    } catch {
      return String(url || '');
    }
  }

  function applyHighlightToElement(el, note) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('ai-rr-highlighted');
    // Force reflow to restart animation if already highlighted
    void el.offsetWidth;
    el.classList.add('ai-rr-highlighted');

    showHighlightBanner(note);

    setTimeout(() => {
      el.classList.remove('ai-rr-highlighted');
    }, 6500);
  }

  function showHighlightBanner(note) {
    const existing = document.getElementById('ai-rr-jump-banner');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = 'ai-rr-jump-banner';
    host.setAttribute('data-ai-rr-ignore', 'true');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed;
          top: 16px;
          right: 16px;
          z-index: 2147483647;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .pill {
          display: flex;
          align-items: center;
          gap: 10px;
          max-width: 360px;
          padding: 11px 14px;
          border-radius: 12px;
          background: linear-gradient(135deg, #4f46e5, #7c3aed);
          color: #ffffff;
          box-shadow: 0 14px 36px rgba(79, 70, 229, 0.4);
          font-size: 13px;
          line-height: 1.35;
        }
        .text strong { display: block; font-size: 12px; opacity: 0.9; margin-bottom: 2px; }
        button {
          border: none;
          background: rgba(255,255,255,0.2);
          color: #fff;
          border-radius: 6px;
          width: 24px;
          height: 24px;
          cursor: pointer;
          font-size: 15px;
          flex-shrink: 0;
        }
      </style>
      <div class="pill">
        <div class="text">
          <strong>AI Reply Reminder</strong>
          <span></span>
        </div>
        <button type="button" aria-label="Dismiss">×</button>
      </div>
    `;
    shadow.querySelector('span').textContent = note
      ? note
      : 'Scrolled to your saved AI message.';
    shadow.querySelector('button').addEventListener('click', () => host.remove());
    document.documentElement.appendChild(host);

    setTimeout(() => {
      if (host.isConnected) host.remove();
    }, 6500);
  }

  function attemptHighlightWithRetries(payload, attempt = 0) {
    if (!payload || !payload.fingerprint) return;
    if (normalizeUrl(window.location.href) !== payload.normalizedUrl) return;

    const matchEl = ns.adapters.findBestMatchingElement(adapter, payload.fingerprint);
    if (matchEl) {
      applyHighlightToElement(matchEl, payload.note);
      chrome.storage.local.remove('pendingHighlight').catch(() => {});
      return;
    }

    if (attempt < 20) {
      setTimeout(() => attemptHighlightWithRetries(payload, attempt + 1), 600);
    }
  }

  async function checkPendingHighlight() {
    try {
      const data = await chrome.storage.local.get('pendingHighlight');
      const payload = data && data.pendingHighlight;
      if (!payload) return;
      // Expire highlights older than 2 minutes
      if (Date.now() - (payload.createdAt || 0) > 120_000) {
        await chrome.storage.local.remove('pendingHighlight');
        return;
      }
      if (normalizeUrl(window.location.href) === payload.normalizedUrl) {
        attemptHighlightWithRetries(payload, 0);
      }
    } catch {
      // ignore
    }
  }

  // -------------------------------------------------------------------------
  // Event Listeners & MutationObserver
  // -------------------------------------------------------------------------

  document.addEventListener(
    'contextmenu',
    (e) => {
      lastContextPoint = { x: e.clientX, y: e.clientY };
      const messages = adapter.findMessageElements();
      lastContextTarget = messages.find((m) => m.contains(e.target)) || null;
    },
    true
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'REMINDERS_UPDATED') {
      refreshPageContext();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'SETTINGS_UPDATED') {
      currentSettings = message.settings;
      if (!isPlatformEnabled()) {
        removeAllInjectedButtons();
      } else {
        scanAndInject();
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'HIGHLIGHT_MESSAGE') {
      attemptHighlightWithRetries(message.payload, 0);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'OPEN_CONTEXT_POPOVER') {
      const messages = adapter.findMessageElements();
      const targetEl = lastContextTarget && lastContextTarget.isConnected
        ? lastContextTarget
        : messages[messages.length - 1] || null;
      const idx = targetEl ? messages.indexOf(targetEl) : -1;
      const rect = {
        left: lastContextPoint.x,
        top: lastContextPoint.y,
        bottom: lastContextPoint.y + 4,
        right: lastContextPoint.x + 4
      };
      openReminderPopoverForMessage(targetEl, idx, rect, message.selectionText || '');
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  const observer = new MutationObserver(() => {
    scheduleScan();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  // Watch for SPA URL navigation inside Gemini / ChatGPT / Claude
  setInterval(() => {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      refreshPageContext();
      checkPendingHighlight();
    }
  }, 1000);

  // Initial boot
  refreshPageContext();
  checkPendingHighlight();
})();
