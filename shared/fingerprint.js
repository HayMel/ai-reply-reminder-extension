/**
 * Message text normalization, fingerprinting, and fuzzy matching for jumping back
 * to a specific AI response inside a long chat thread.
 */

export function normalizeText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stableHash(str) {
  // FNV-1a 32-bit hash encoded in base36 for compact stable fingerprints
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function createMessageFingerprint(rawText, index = -1) {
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

export function createSnippet(rawText, maxLen = 180) {
  const normalized = normalizeText(rawText);
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
}

export function scoreMessageCandidate(fingerprint, candidateText, candidateIndex = -1) {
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

export function findBestMatchingCandidateIndex(fingerprint, candidateTexts) {
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < candidateTexts.length; i++) {
    const score = scoreMessageCandidate(fingerprint, candidateTexts[i], i);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  // Require at least a meaningful text match (not just index equality)
  return bestScore >= 40 ? bestIdx : -1;
}
