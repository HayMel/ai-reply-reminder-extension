# AI Reply Reminder (Chrome Extension)

Mark any specific AI message on **Google Gemini**, **ChatGPT**, or **Claude** to receive a reminder later—on your desktop and optionally on your phone via your Google account.

## Features

- **Per-Message "Remind me" Bell Button**: Injected directly into AI responses on Google Gemini (`gemini.google.com`), ChatGPT (`chatgpt.com` / `chat.openai.com`), and Claude (`claude.ai`).
- **Right-Click Fallback**: Right-click inside any AI reply (or highlighted text on any website) and choose **Remind me about this AI message**.
- **Jump-Back & Highlight**: Clicking a notification (or **Open Chat** in the extension popup) opens or focuses the exact conversation, scrolls directly to the saved AI message, and highlights it.
- **Configurable Notification Types**:
  - Desktop notification banner
  - Persistent notifications (stay visible with **Open Chat** & **Snooze** buttons)
  - Optional synthesized chime sound (`Gentle Triad`, `Crisp Bell`, `Double Ping`)
  - Toolbar icon badge counter for due/overdue reminders
  - Optional auto-open tab when due
- **Phone Notifications via Your Google Account**:
  - **Zero-Setup 1-Click Google Calendar Link** *(default)*: Opens a pre-filled Google Calendar event tab with your note, AI message excerpt, chat link, and exact time—clicking **Save** triggers native push notifications on any Android/iOS phone logged into the same Google account.
  - **Optional Google Calendar OAuth Auto-Sync**: Configure a free Google Cloud OAuth Client ID in **Settings → Phone Sync** to automatically create exact-time Google Calendar alerts in the background.
- **Reminder Manager & Backup**: View Upcoming, Due, and Completed reminders in the popup or search/reschedule/export JSON in the full Settings page.

## Installation (No Build Step Required)

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON (top-right corner).
3. Click **Load unpacked**.
4. Select the project folder (or unzip `ai-reply-reminder-v1.0.0.zip` and select the unzipped folder).
5. Pin **AI Reply Reminder** to your Chrome toolbar for quick access.

## Packaging, Sharing & Publishing

Run `powershell -ExecutionPolicy Bypass -File .\pack.ps1` to build a clean, Chrome Web Store-ready archive in `dist\ai-reply-reminder-v1.0.0.zip` containing only the runtime extension files.

- See [PUBLISHING.md](PUBLISHING.md) for step-by-step GitHub upload, sharing, and Chrome Web Store submission instructions (including ready-to-paste permission justifications).
- See [PRIVACY.md](PRIVACY.md) for the local-first privacy policy.
- Licensed under the [MIT License](LICENSE).

## Quick Verification

1. Click the extension icon → gear button (**Settings**).
2. Click **Send Test Notification** to confirm desktop alerts and sound chimes work on your system.
3. Open [Google Gemini](https://gemini.google.com/), hover any AI reply, and click the bell icon to set a 1-minute test reminder.

## Optional: Setting Up Automatic Google Calendar Phone Sync

By default, checking **"Also notify phone (Google Calendar)"** opens a pre-filled Google Calendar event tab (zero setup). If you want automatic background sync without clicking Save each time:

1. Open **Settings → Phone Sync (Google)** in the extension and copy your **Extension Redirect URI**.
2. Open [Google Cloud Console](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), create/select a project, and enable **Google Calendar API**.
3. Under **Google Auth Platform → Audience**, add your Gmail address as a **Test user**.
4. Under **Clients → Create Client → Web application**, paste the Redirect URI into **Authorized redirect URIs**, copy the resulting **Client ID** into the extension Settings, and click **Connect Google Account**.


**Made by Hayk Melikyan.**