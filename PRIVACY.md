# Privacy Policy — AI Reply Reminder

**Effective Date:** November 2026

AI Reply Reminder is designed with a strict **local-first, zero-tracking** architecture.

## 1. Data Stored Locally
All reminders you create—including the AI message snippet, optional personal note, chat title, conversation URL, scheduled reminder time, and your notification settings—are stored **exclusively on your device** inside Chrome's local extension storage (`chrome.storage.local`).

## 2. No External Servers or Analytics
- AI Reply Reminder has **no backend server**, **no telemetry**, **no analytics**, and **no third-party tracking**.
- Your AI conversations and reminder contents are never sent to the developer or any third party.

## 3. Optional Google Calendar Phone Sync
Phone notifications are completely optional:
- **1-Click Google Calendar Link (Default):** Generates a standard `calendar.google.com` URL locally in your browser and opens it in a new tab. No OAuth token is requested and no background API calls are made.
- **Google Calendar Auto-Sync (Optional OAuth):** Only if you explicitly configure your own Google OAuth Client ID and click **Connect Google Account** in Settings, the extension uses `chrome.identity` to request the `https://www.googleapis.com/auth/calendar.events` scope and communicates **directly between your browser and Google's Calendar API (`https://www.googleapis.com`)** solely to create, reschedule, or delete the reminder events you request. The OAuth access token is stored locally in `chrome.storage.local` and is deleted immediately when you click **Disconnect**.

## 4. Data Export & Deletion
You can export, delete individual reminders, clear completed reminders, disconnect Google Calendar, or remove all extension data at any time from the extension's **Settings** page or by uninstalling the extension from Chrome.
