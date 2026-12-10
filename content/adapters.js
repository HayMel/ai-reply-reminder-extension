/**
 * Platform-specific DOM adapters for Google Gemini (primary), ChatGPT, and Claude,
 * plus message text fingerprinting for reliable jump-back highlighting.
 */

(function () {
  const ns = (window.__AI_REPLY_REMINDER__ = window.__AI_REPLY_REMINDER__ || {});

  function normalizeText(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stableHash(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  function createMessageFingerprint(rawText, index = -1) {
    const normalized = normalizeText(rawText);
    const prefix = normalized.slice(0, 120);
    const suffix = normalized.length > 140 ? normalized.slice(-60) : '';
    const hash = stableHash(normalized.slice(0, 600));
    return {
      hash,
      prefix,
      suffix,
      length: normalized.length,
      index
    };
  }

  function scoreMessageCandidate(fingerprint, candidateText, candidateIndex = -1) {
    if (!fingerprint) return 0;
    const normalized = normalizeText(candidateText);
    if (!normalized) return 0;

    let score = 0;
    const candidateHash = stableHash(normalized.slice(0, 600));
    if (fingerprint.hash && candidateHash === fingerprint.hash) {
      score += 100;
    }
    if (fingerprint.prefix && fingerprint.prefix.length >= 16) {
      if (normalized.startsWith(fingerprint.prefix)) {
        score += 70;
      } else if (normalized.includes(fingerprint.prefix.slice(0, 60))) {
        score += 45;
      }
    }
    if (fingerprint.suffix && fingerprint.suffix.length >= 16 && normalized.includes(fingerprint.suffix)) {
      score += 25;
    }
    if (fingerprint.index >= 0 && candidateIndex === fingerprint.index) {
      score += 10;
    }
    return score;
  }

  function getTextWithoutExtensionNodes(root, extraExcludeSelectors = []) {
    const clone = root.cloneNode(true);
    const selectors = [
      '.ai-rr-trigger',
      '[data-ai-rr-ignore="true"]',
      ...extraExcludeSelectors
    ];
    const ignored = clone.querySelectorAll(selectors.join(', '));
    for (const node of ignored) {
      node.remove();
    }
    return normalizeText(clone.innerText || clone.textContent || '');
  }

  function extractCleanText(el, preferredSelectors = [], extraExcludeSelectors = []) {
    if (!el) return '';
    for (const sel of preferredSelectors) {
      const target = el.querySelector(sel);
      if (target && !extraExcludeSelectors.some((ex) => target.closest(ex))) {
        const txt = getTextWithoutExtensionNodes(target, extraExcludeSelectors);
        if (txt.length > 0) return txt;
      }
    }
    return getTextWithoutExtensionNodes(el, extraExcludeSelectors);
  }

  function deduplicateNested(elements) {
    const unique = [];
    for (const el of elements) {
      if (!el || !el.isConnected) continue;
      if (unique.some((other) => other === el || other.contains(el))) continue;
      // Remove any previously collected descendants if el is an ancestor
      for (let i = unique.length - 1; i >= 0; i--) {
        if (el.contains(unique[i])) {
          unique.splice(i, 1);
        }
      }
      unique.push(el);
    }
    return unique;
  }

  function detectPlatform() {
    const host = window.location.hostname.toLowerCase();
    if (host.includes('gemini.google.com')) return 'gemini';
    if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return 'chatgpt';
    if (host.includes('claude.ai')) return 'claude';
    return null;
  }

  function isInsideCodeBlock(el) {
    return Boolean(el && el.closest('pre, code'));
  }

  function findToolbarRowFromButton(btn, boundaryEl) {
    if (!btn || !btn.parentElement) return null;
    // Walk up from the native action button (skipping single-button tooltip wrappers like Radix <span>)
    // until we reach the flex toolbar row containing multiple action buttons.
    let node = btn.parentElement;
    for (let depth = 0; depth < 4 && node && node !== boundaryEl && node !== document.body; depth++) {
      const btnCount = node.querySelectorAll('button').length;
      if (btnCount >= 2) {
        const style = window.getComputedStyle(node);
        if (style.display !== 'none' && style.visibility !== 'hidden') {
          return node;
        }
      }
      node = node.parentElement;
    }
    // Fallback to immediate parent only if it's a visible element (not a tiny inline span tooltip)
    const parent = btn.parentElement;
    if (parent && parent.tagName !== 'SPAN') {
      const style = window.getComputedStyle(parent);
      if (style.display !== 'none' && style.visibility !== 'hidden') {
        return parent;
      }
    }
    return null;
  }

  const ADAPTERS = {
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      findMessageElements() {
        // Primary: Gemini's <model-response> Angular custom element
        let nodes = Array.from(document.querySelectorAll('model-response'));
        if (nodes.length === 0) {
          // Secondary fallback if Gemini restructures custom elements
          nodes = Array.from(
            document.querySelectorAll(
              '.response-container:not(.user-query-container), [data-message-author-role="model"]'
            )
          );
        }
        return deduplicateNested(nodes).filter((el) => {
          const text = this.extractText(el);
          return text.length >= 2;
        });
      },
      extractText(el) {
        return extractCleanText(el, [
          'message-content .markdown',
          'message-content',
          '.model-response-text',
          '.markdown'
        ]);
      },
      findActionBar(el) {
        const selectors = [
          'message-actions .buttons-container-v2',
          'message-actions .buttons-container',
          '.response-container-footer .buttons-container-v2',
          '.response-container-footer .buttons-container',
          '.actions-container-v2',
          'message-actions'
        ];
        for (const sel of selectors) {
          const bar = el.querySelector(sel);
          if (bar && bar.offsetParent !== null) return bar;
        }
        return null;
      },
      getChatTitle() {
        const activeNav = document.querySelector(
          '.conversation.selected, [aria-current="page"] .conversation-title, .conversation-title.selected'
        );
        if (activeNav && normalizeText(activeNav.textContent)) {
          return normalizeText(activeNav.textContent);
        }
        return normalizeText(document.title.replace(/\s*[-–|]\s*Google Gemini$/i, '').replace(/^Google Gemini$/i, '')) || 'Gemini Chat';
      }
    },

    chatgpt: {
      id: 'chatgpt',
      name: 'ChatGPT',
      findMessageElements() {
        // 1. Classic ChatGPT DOM
        let nodes = Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
        if (nodes.length === 0) {
          nodes = Array.from(document.querySelectorAll('article[data-turn="assistant"]'));
        }
        // 2. New ChatGPT virtualized-turn DOM (data-talvt-turn-state / data-turn-key)
        if (nodes.length === 0) {
          nodes = Array.from(
            document.querySelectorAll(
              '[data-content-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":assistant"]'
            )
          );
        }
        if (nodes.length === 0) {
          nodes = Array.from(
            document.querySelectorAll('[data-talvt-turn-state], [data-turn-key], [data-virtualized-turn]')
          );
        }
        return deduplicateNested(nodes).filter((el) => this.extractText(el).length >= 2);
      },
      extractText(el) {
        const userExcludes = [
          '[data-content-search-unit-key$=":user"]',
          '[data-chatgpt-search-unit-key$=":user"]',
          '[data-markdown-copy="exclude"]'
        ];
        return extractCleanText(el, ['.markdown', '.prose'], userExcludes);
      },
      findActionBar(el) {
        const turn =
          (el.matches('[data-talvt-turn-state], [data-turn-key], [data-virtualized-turn]')
            ? el
            : el.closest(
                'article[data-testid^="conversation-turn-"], article[data-turn], article, [data-talvt-turn-state], [data-turn-key], div.agent-turn'
              )) || el.parentElement;
        if (!turn) return null;

        const isUserSection = (node) =>
          Boolean(
            node &&
              node.closest(
                '[data-content-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":user"]'
              )
          );

        // 1. New ChatGPT UI: "Read aloud" button only appears in the assistant action bar
        const readAloudBtn = Array.from(
          turn.querySelectorAll('button[aria-label*="Read aloud" i]')
        ).find((b) => !isInsideCodeBlock(b) && !isUserSection(b));
        if (readAloudBtn) {
          const row = findToolbarRowFromButton(readAloudBtn, turn);
          if (row) return row;
        }

        // 2. Classic language-independent data-testid turn action buttons
        const testIdSelectors = [
          'button[data-testid="copy-turn-action-button"]',
          'button[data-testid="good-response-turn-action-button"]',
          'button[data-testid="bad-response-turn-action-button"]',
          'button[data-testid="voice-play-turn-action-button"]',
          'button[data-testid="regenerate-turn-action-button"]'
        ];
        for (const sel of testIdSelectors) {
          const btn = turn.querySelector(sel);
          if (btn && !isInsideCodeBlock(btn) && !isUserSection(btn)) {
            const row = findToolbarRowFromButton(btn, turn);
            if (row) return row;
          }
        }

        // 3. New ChatGPT UI: assistant toolbar <div data-markdown-copy="exclude"> outside user section
        const excludeBars = Array.from(
          turn.querySelectorAll('[data-markdown-copy="exclude"]')
        ).filter((bar) => {
          if (isUserSection(bar) || isInsideCodeBlock(bar)) return false;
          // Prefer innermost container that holds >= 2 direct/descendant action buttons
          const btns = bar.querySelectorAll('button');
          if (btns.length < 2) return false;
          const nestedExclude = bar.querySelector('[data-markdown-copy="exclude"]');
          return !nestedExclude || nestedExclude.querySelectorAll('button').length < 2;
        });
        if (excludeBars.length > 0) {
          const bar = excludeBars[excludeBars.length - 1];
          const style = window.getComputedStyle(bar);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            return bar;
          }
        }

        // 4. Secondary fallback: non-code-block, non-user Copy button inside the turn
        const copyButtons = Array.from(turn.querySelectorAll('button[aria-label*="Copy" i]')).filter(
          (b) => !isInsideCodeBlock(b) && !isUserSection(b)
        );
        const lastCopy = copyButtons[copyButtons.length - 1];
        if (lastCopy) {
          const row = findToolbarRowFromButton(lastCopy, turn);
          if (row) return row;
        }

        return null;
      },
      getChatTitle() {
        return normalizeText(document.title.replace(/\s*[-–|]\s*ChatGPT$/i, '')) || 'ChatGPT Conversation';
      }
    },

    claude: {
      id: 'claude',
      name: 'Claude',
      findMessageElements() {
        const candidates = Array.from(
          document.querySelectorAll(
            '.font-claude-response, .font-claude-message, [data-testid="assistant-message"]'
          )
        );
        return deduplicateNested(candidates).filter((el) => {
          if (el.closest('[data-testid="user-message"]')) return false;
          return this.extractText(el).length >= 2;
        });
      },
      extractText(el) {
        return extractCleanText(el, ['.standard-markdown', '.progressive-markdown', '.grid-cols-1']);
      },
      findActionBar(el) {
        const wrapper = el.closest('[data-test-render-count], .group') || el.parentElement;
        if (!wrapper) return null;
        const copyButtons = Array.from(
          wrapper.querySelectorAll('button[data-testid="action-bar-copy"], button[aria-label*="Copy"]')
        ).filter((b) => !isInsideCodeBlock(b));
        const copyBtn = copyButtons[copyButtons.length - 1];
        if (copyBtn) {
          return findToolbarRowFromButton(copyBtn, wrapper);
        }
        return null;
      },
      getChatTitle() {
        return normalizeText(document.title.replace(/\s*[-–|]\s*Claude$/i, '')) || 'Claude Conversation';
      }
    }
  };

  function getActiveAdapter() {
    const id = detectPlatform();
    return id ? ADAPTERS[id] : null;
  }

  function findBestMatchingElement(adapter, fingerprint) {
    if (!adapter || !fingerprint) return null;
    const elements = adapter.findMessageElements();
    let bestEl = null;
    let bestScore = 0;

    for (let i = 0; i < elements.length; i++) {
      const text = adapter.extractText(elements[i]);
      const score = scoreMessageCandidate(fingerprint, text, i);
      if (score > bestScore) {
        bestScore = score;
        bestEl = elements[i];
      }
    }
    return bestScore >= 40 ? bestEl : null;
  }

  ns.adapters = {
    detectPlatform,
    getActiveAdapter,
    normalizeText,
    createMessageFingerprint,
    scoreMessageCandidate,
    findBestMatchingElement
  };
})();
