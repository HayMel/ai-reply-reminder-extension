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

  function extractCleanText(el, preferredSelectors = []) {
    if (!el) return '';
    for (const sel of preferredSelectors) {
      const target = el.querySelector(sel);
      if (target) {
        const txt = getTextWithoutExtensionNodes(target);
        if (txt.length > 0) return txt;
      }
    }
    return getTextWithoutExtensionNodes(el);
  }

  function getTextWithoutExtensionNodes(root) {
    const clone = root.cloneNode(true);
    const injected = clone.querySelectorAll('.ai-rr-trigger, [data-ai-rr-ignore="true"]');
    for (const node of injected) {
      node.remove();
    }
    return normalizeText(clone.innerText || clone.textContent || '');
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
        const nodes = Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
        return deduplicateNested(nodes).filter((el) => this.extractText(el).length >= 2);
      },
      extractText(el) {
        return extractCleanText(el, ['.markdown', '.prose']);
      },
      findActionBar(el) {
        const turn = el.closest('article[data-testid^="conversation-turn-"]') || el.parentElement;
        if (!turn) return null;
        const copyBtn = turn.querySelector(
          'button[data-testid="copy-turn-action-button"], button[aria-label*="Copy"]'
        );
        if (copyBtn && copyBtn.parentElement && copyBtn.parentElement.offsetParent !== null) {
          return copyBtn.parentElement;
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
        const copyBtn = wrapper.querySelector(
          'button[data-testid="action-bar-copy"], button[aria-label*="Copy"]'
        );
        if (copyBtn && copyBtn.parentElement && copyBtn.parentElement.offsetParent !== null) {
          return copyBtn.parentElement;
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
