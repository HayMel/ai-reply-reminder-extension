/**
 * Promise-based wrapper over chrome.storage.local for reminders, settings, and auth state.
 */

import { STORAGE_KEYS, mergeSettings } from './defaults.js';

export async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return mergeSettings(data[STORAGE_KEYS.SETTINGS]);
}

export async function saveSettings(partialOrFull) {
  const current = await getSettings();
  const merged = mergeSettings({
    notifications: { ...current.notifications, ...(partialOrFull.notifications || {}) },
    phone: { ...current.phone, ...(partialOrFull.phone || {}) },
    platforms: { ...current.platforms, ...(partialOrFull.platforms || {}) },
    presets: partialOrFull.presets || current.presets
  });
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged });
  return merged;
}

export async function getReminders() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.REMINDERS);
  return Array.isArray(data[STORAGE_KEYS.REMINDERS]) ? data[STORAGE_KEYS.REMINDERS] : [];
}

export async function setReminders(reminders) {
  await chrome.storage.local.set({ [STORAGE_KEYS.REMINDERS]: reminders });
  return reminders;
}

export async function getReminderById(id) {
  const reminders = await getReminders();
  return reminders.find((r) => r.id === id) || null;
}

export async function upsertReminder(reminder) {
  const reminders = await getReminders();
  const idx = reminders.findIndex((r) => r.id === reminder.id);
  if (idx >= 0) {
    reminders[idx] = { ...reminders[idx], ...reminder };
  } else {
    reminders.push(reminder);
  }
  await setReminders(reminders);
  return reminder;
}

export async function removeReminder(id) {
  const reminders = await getReminders();
  const target = reminders.find((r) => r.id === id) || null;
  const next = reminders.filter((r) => r.id !== id);
  await setReminders(next);
  return target;
}

export async function getGoogleAuth() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.GOOGLE_AUTH);
  return data[STORAGE_KEYS.GOOGLE_AUTH] || null;
}

export async function saveGoogleAuth(auth) {
  if (!auth) {
    await chrome.storage.local.remove(STORAGE_KEYS.GOOGLE_AUTH);
    return null;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.GOOGLE_AUTH]: auth });
  return auth;
}

export async function setPendingHighlight(highlightPayload) {
  await chrome.storage.local.set({ [STORAGE_KEYS.PENDING_HIGHLIGHT]: highlightPayload });
}

export async function getPendingHighlight() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PENDING_HIGHLIGHT);
  return data[STORAGE_KEYS.PENDING_HIGHLIGHT] || null;
}

export async function clearPendingHighlight() {
  await chrome.storage.local.remove(STORAGE_KEYS.PENDING_HIGHLIGHT);
}

export function generateReminderId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `rem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
