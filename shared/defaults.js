export const STORAGE_KEYS = {
  REMINDERS: 'reminders',
  SETTINGS: 'settings',
  GOOGLE_AUTH: 'googleAuth',
  PENDING_HIGHLIGHT: 'pendingHighlight',
  PENDING_QUICK_ADD: 'pendingQuickAdd'
};

export const ALARM_PREFIX = 'ai_reply_reminder:';

export const PLATFORMS = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    accent: '#4285F4',
    badgeBg: 'rgba(66, 133, 244, 0.14)',
    badgeText: '#1a73e8'
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    shortName: 'ChatGPT',
    accent: '#10A37F',
    badgeBg: 'rgba(16, 163, 127, 0.14)',
    badgeText: '#0d8a6a'
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    shortName: 'Claude',
    accent: '#D97757',
    badgeBg: 'rgba(217, 119, 87, 0.15)',
    badgeText: '#c45e3d'
  },
  web: {
    id: 'web',
    name: 'Web Page',
    shortName: 'Web',
    accent: '#6366F1',
    badgeBg: 'rgba(99, 102, 241, 0.14)',
    badgeText: '#4f46e5'
  }
};

export const DEFAULT_PRESETS = [
  { id: '30m', label: 'In 30 min', kind: 'relative', minutes: 30 },
  { id: '1h', label: 'In 1 hour', kind: 'relative', minutes: 60 },
  { id: '3h', label: 'In 3 hours', kind: 'relative', minutes: 180 },
  { id: 'tonight', label: 'Tonight 8 PM', kind: 'timeOfDay', dayOffset: 0, hour: 20, minute: 0 },
  { id: 'tomorrow', label: 'Tomorrow 9 AM', kind: 'timeOfDay', dayOffset: 1, hour: 9, minute: 0 }
];

export const DEFAULT_SETTINGS = {
  notifications: {
    desktopEnabled: true,
    persistent: true,
    soundEnabled: true,
    soundStyle: 'gentle',
    badgeEnabled: true,
    autoOpenTab: false,
    defaultSnoozeMinutes: 15
  },
  phone: {
    mode: 'link', // 'off' | 'link' | 'oauth'
    defaultChecked: false,
    oauthClientId: '',
    calendarId: 'primary',
    eventDurationMinutes: 15
  },
  platforms: {
    gemini: true,
    chatgpt: true,
    claude: true,
    contextMenu: true
  },
  presets: DEFAULT_PRESETS
};

export function mergeSettings(saved) {
  const src = saved && typeof saved === 'object' ? saved : {};
  return {
    notifications: {
      ...DEFAULT_SETTINGS.notifications,
      ...(src.notifications || {})
    },
    phone: {
      ...DEFAULT_SETTINGS.phone,
      ...(src.phone || {})
    },
    platforms: {
      ...DEFAULT_SETTINGS.platforms,
      ...(src.platforms || {})
    },
    presets: Array.isArray(src.presets) && src.presets.length > 0
      ? src.presets
      : DEFAULT_PRESETS.map((p) => ({ ...p }))
  };
}

export function detectPlatformFromUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('gemini.google.com')) return 'gemini';
    if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return 'chatgpt';
    if (host.includes('claude.ai')) return 'claude';
  } catch {
    // ignore invalid URL
  }
  return 'web';
}
