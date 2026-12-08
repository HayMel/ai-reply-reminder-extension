import test from 'node:test';
import assert from 'node:assert/strict';

import { detectPlatformFromUrl, mergeSettings, DEFAULT_SETTINGS } from '../shared/defaults.js';
import {
  computePresetTimestamp,
  categorizeReminders,
  formatRelativeCountdown,
  toLocalDateTimeInputValue
} from '../shared/time.js';
import {
  createMessageFingerprint,
  createSnippet,
  findBestMatchingCandidateIndex,
  scoreMessageCandidate
} from '../shared/fingerprint.js';
import {
  buildGoogleCalendarTemplateUrl,
  formatCalendarUtcTimestamp,
  parseOAuthRedirectHash
} from '../shared/calendar.js';

test('detectPlatformFromUrl identifies Gemini, ChatGPT, Claude, and generic sites', () => {
  assert.equal(detectPlatformFromUrl('https://gemini.google.com/app/abc123'), 'gemini');
  assert.equal(detectPlatformFromUrl('https://chatgpt.com/c/999'), 'chatgpt');
  assert.equal(detectPlatformFromUrl('https://chat.openai.com/c/999'), 'chatgpt');
  assert.equal(detectPlatformFromUrl('https://claude.ai/chat/xyz'), 'claude');
  assert.equal(detectPlatformFromUrl('https://example.com/article'), 'web');
});

test('mergeSettings deeply merges partial settings without dropping defaults', () => {
  const merged = mergeSettings({ notifications: { soundEnabled: false } });
  assert.equal(merged.notifications.soundEnabled, false);
  assert.equal(merged.notifications.desktopEnabled, DEFAULT_SETTINGS.notifications.desktopEnabled);
  assert.equal(merged.phone.mode, 'link');
  assert.ok(merged.presets.length >= 5);
});

test('computePresetTimestamp calculates relative and time-of-day presets accurately', () => {
  const base = new Date(2026, 10, 23, 14, 0, 0, 0); // 2:00 PM local
  const plus30 = computePresetTimestamp({ kind: 'relative', minutes: 30 }, base);
  assert.equal(plus30, base.getTime() + 30 * 60 * 1000);

  const tonight8pm = computePresetTimestamp(
    { kind: 'timeOfDay', dayOffset: 0, hour: 20, minute: 0 },
    base
  );
  const d1 = new Date(tonight8pm);
  assert.equal(d1.getDate(), 23);
  assert.equal(d1.getHours(), 20);

  // If 8 PM already passed (base = 10 PM), roll to next day
  const late = new Date(2026, 10, 23, 22, 0, 0, 0);
  const rolled = computePresetTimestamp(
    { kind: 'timeOfDay', dayOffset: 0, hour: 20, minute: 0 },
    late
  );
  const d2 = new Date(rolled);
  assert.equal(d2.getDate(), 24);
  assert.equal(d2.getHours(), 20);
});

test('categorizeReminders separates upcoming, due/fired, and completed items', () => {
  const now = 1_000_000;
  const reminders = [
    { id: '1', status: 'scheduled', remindAt: now + 60_000 },
    { id: '2', status: 'scheduled', remindAt: now - 5_000 },
    { id: '3', status: 'fired', remindAt: now - 10_000 },
    { id: '4', status: 'completed', remindAt: now - 20_000, completedAt: now - 1_000 }
  ];
  const buckets = categorizeReminders(reminders, now);
  assert.deepEqual(buckets.upcoming.map((r) => r.id), ['1']);
  assert.deepEqual(buckets.due.map((r) => r.id), ['2', '3']);
  assert.deepEqual(buckets.completed.map((r) => r.id), ['4']);
});

test('formatRelativeCountdown and toLocalDateTimeInputValue format cleanly', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeCountdown(now + 45 * 60 * 1000, now), 'in 45m');
  assert.equal(formatRelativeCountdown(now - 90 * 60 * 1000, now), '1h 30m overdue');
  const val = toLocalDateTimeInputValue(new Date(2026, 0, 5, 8, 7).getTime());
  assert.equal(val, '2026-01-05T08:07');
});

test('message fingerprinting matches the exact AI reply even when order shifts', () => {
  const msgA = 'Here is a step-by-step guide to configuring Docker multi-stage builds for Node apps.';
  const msgB = 'Sure! Let us compare PostgreSQL indexing strategies including B-Tree, GIN, and BRIN indexes for JSONB columns.';
  const fp = createMessageFingerprint(msgB, 1);

  assert.ok(scoreMessageCandidate(fp, msgB, 1) >= 100);
  const matchIdx = findBestMatchingCandidateIndex(fp, [msgA, 'Unrelated short reply', msgB]);
  assert.equal(matchIdx, 2);
  assert.equal(createSnippet('  hello   world  ', 50), 'hello world');
});

test('Google Calendar template URL & OAuth hash parsing work properly', () => {
  const start = Date.UTC(2026, 10, 24, 16, 30, 0);
  assert.equal(formatCalendarUtcTimestamp(start), '20261124T163000Z');

  const url = buildGoogleCalendarTemplateUrl(
    {
      platform: 'gemini',
      chatTitle: 'Docker networking help',
      note: 'Read step 2',
      snippet: 'Use a user-defined bridge network so containers resolve by service name.',
      url: 'https://gemini.google.com/app/test123',
      remindAt: start
    },
    15
  );
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://calendar.google.com');
  assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
  assert.equal(parsed.searchParams.get('text'), '[Gemini] Read step 2');
  assert.equal(parsed.searchParams.get('dates'), '20261124T163000Z/20261124T164500Z');
  assert.ok(parsed.searchParams.get('details').includes('https://gemini.google.com/app/test123'));

  const token = parseOAuthRedirectHash(
    'https://abcdef.chromiumapp.org/oauth2#access_token=tok_123&expires_in=3600&token_type=Bearer'
  );
  assert.equal(token.accessToken, 'tok_123');
  assert.ok(token.expiresAt > Date.now());
});
