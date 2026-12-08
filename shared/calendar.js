/**
 * Google Calendar integration for phone notifications via the user's Google account:
 * 1. Zero-setup 1-click Google Calendar template URL
 * 2. Optional OAuth2 auto-sync via chrome.identity.launchWebAuthFlow + Calendar REST API
 */

import { PLATFORMS } from './defaults.js';

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

export function formatCalendarUtcTimestamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}` +
    `${pad(d.getUTCMonth() + 1)}` +
    `${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}` +
    `${pad(d.getUTCMinutes())}` +
    `${pad(d.getUTCSeconds())}Z`
  );
}

export function buildReminderCalendarPayload(reminder, durationMinutes = 15) {
  const platformName = (PLATFORMS[reminder.platform] && PLATFORMS[reminder.platform].shortName) || 'AI';
  const titleBase = reminder.note
    ? reminder.note.trim()
    : (reminder.chatTitle || 'AI Reply').trim();
  const title = `[${platformName}] ${titleBase}`.slice(0, 140);

  const lines = [];
  if (reminder.note) {
    lines.push(`Note: ${reminder.note.trim()}`);
  }
  if (reminder.snippet) {
    lines.push(`AI message:\n"${reminder.snippet}"`);
  }
  if (reminder.url) {
    lines.push(`Open chat: ${reminder.url}`);
  }
  lines.push('Created with AI Reply Reminder');

  const startMs = reminder.remindAt;
  const endMs = startMs + Math.max(5, Number(durationMinutes) || 15) * 60 * 1000;

  return {
    title,
    description: lines.join('\n\n'),
    startMs,
    endMs
  };
}

export function buildGoogleCalendarTemplateUrl(reminder, durationMinutes = 15) {
  const payload = buildReminderCalendarPayload(reminder, durationMinutes);
  const dates = `${formatCalendarUtcTimestamp(payload.startMs)}/${formatCalendarUtcTimestamp(payload.endMs)}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: payload.title,
    dates,
    details: payload.description
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function getOAuthRedirectUri() {
  if (typeof chrome !== 'undefined' && chrome.identity && chrome.identity.getRedirectURL) {
    return chrome.identity.getRedirectURL('oauth2');
  }
  return '';
}

export function parseOAuthRedirectHash(redirectUrl) {
  const url = new URL(redirectUrl);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  const error = hashParams.get('error');
  if (error) {
    throw new Error(`Google OAuth error: ${error}`);
  }
  const accessToken = hashParams.get('access_token');
  const expiresIn = Number(hashParams.get('expires_in') || 3600);
  if (!accessToken) {
    throw new Error('No access token returned by Google OAuth.');
  }
  return {
    accessToken,
    expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000
  };
}

export async function authorizeGoogleCalendar(clientId, { interactive = true } = {}) {
  const trimmedId = String(clientId || '').trim();
  if (!trimmedId) {
    throw new Error('Missing Google OAuth Client ID. Add one in Settings → Phone Sync.');
  }

  const redirectUri = getOAuthRedirectUri();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', trimmedId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('scope', CALENDAR_SCOPE);
  authUrl.searchParams.set('include_granted_scopes', 'true');
  if (interactive) {
    authUrl.searchParams.set('prompt', 'select_account');
  }

  const responseUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl.toString(),
    interactive
  });
  return parseOAuthRedirectHash(responseUrl);
}

export async function createGoogleCalendarEvent(accessToken, reminder, options = {}) {
  const calendarId = encodeURIComponent(options.calendarId || 'primary');
  const payload = buildReminderCalendarPayload(reminder, options.durationMinutes || 15);

  const body = {
    summary: payload.title,
    description: payload.description,
    start: { dateTime: new Date(payload.startMs).toISOString() },
    end: { dateTime: new Date(payload.endMs).toISOString() },
    reminders: {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: 0 }]
    }
  };

  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Google Calendar API error (${res.status}): ${errText.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  return {
    eventId: data.id,
    htmlLink: data.htmlLink || ''
  };
}

export async function updateGoogleCalendarEventTime(accessToken, eventId, reminder, options = {}) {
  if (!eventId) return null;
  const calendarId = encodeURIComponent(options.calendarId || 'primary');
  const payload = buildReminderCalendarPayload(reminder, options.durationMinutes || 15);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        start: { dateTime: new Date(payload.startMs).toISOString() },
        end: { dateTime: new Date(payload.endMs).toISOString() }
      })
    }
  );

  if (!res.ok) return null;
  return res.json();
}

export async function deleteGoogleCalendarEvent(accessToken, eventId, calendarId = 'primary') {
  if (!eventId) return;
  await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` }
    }
  ).catch(() => {});
}
