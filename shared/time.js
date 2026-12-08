/**
 * Time calculation and formatting utilities for reminders.
 */

export function computePresetTimestamp(preset, now = new Date()) {
  const base = now instanceof Date ? now : new Date(now);
  if (preset.kind === 'relative') {
    const minutes = Math.max(1, Number(preset.minutes) || 30);
    return base.getTime() + minutes * 60 * 1000;
  }

  if (preset.kind === 'timeOfDay') {
    const target = new Date(base.getTime());
    const dayOffset = Number(preset.dayOffset) || 0;
    const hour = Number.isFinite(Number(preset.hour)) ? Number(preset.hour) : 9;
    const minute = Number.isFinite(Number(preset.minute)) ? Number(preset.minute) : 0;

    target.setDate(target.getDate() + dayOffset);
    target.setHours(hour, minute, 0, 0);

    // If "Tonight 8 PM" is already in the past (or within 2 minutes), roll to tomorrow.
    if (target.getTime() <= base.getTime() + 2 * 60 * 1000) {
      target.setDate(target.getDate() + 1);
    }
    return target.getTime();
  }

  return base.getTime() + 60 * 60 * 1000;
}

export function toLocalDateTimeInputValue(timestamp) {
  const d = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatScheduledTime(timestamp, now = Date.now()) {
  const date = new Date(timestamp);
  const ref = new Date(now);
  const sameDay =
    date.getFullYear() === ref.getFullYear() &&
    date.getMonth() === ref.getMonth() &&
    date.getDate() === ref.getDate();

  const tomorrow = new Date(ref);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();

  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today, ${timeStr}`;
  if (isTomorrow) return `Tomorrow, ${timeStr}`;

  const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${dateStr}, ${timeStr}`;
}

export function formatRelativeCountdown(timestamp, now = Date.now()) {
  const diffMs = timestamp - now;
  const absSec = Math.round(Math.abs(diffMs) / 1000);

  if (absSec < 45) {
    return diffMs >= 0 ? 'in <1 min' : 'just now';
  }
  const absMin = Math.round(absSec / 60);
  if (absMin < 60) {
    return diffMs >= 0 ? `in ${absMin}m` : `${absMin}m overdue`;
  }
  const absHours = Math.floor(absMin / 60);
  const remMin = absMin % 60;
  if (absHours < 24) {
    const label = remMin > 0 ? `${absHours}h ${remMin}m` : `${absHours}h`;
    return diffMs >= 0 ? `in ${label}` : `${label} overdue`;
  }
  const absDays = Math.round(absHours / 24);
  return diffMs >= 0 ? `in ${absDays}d` : `${absDays}d overdue`;
}

export function categorizeReminders(reminders, now = Date.now()) {
  const upcoming = [];
  const due = [];
  const completed = [];

  for (const r of reminders) {
    if (r.status === 'completed') {
      completed.push(r);
    } else if (r.status === 'fired' || r.remindAt <= now) {
      due.push(r);
    } else {
      upcoming.push(r);
    }
  }

  upcoming.sort((a, b) => a.remindAt - b.remindAt);
  due.sort((a, b) => b.remindAt - a.remindAt);
  completed.sort((a, b) => (b.completedAt || b.remindAt) - (a.completedAt || a.remindAt));

  return { upcoming, due, completed };
}
