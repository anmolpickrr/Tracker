# Delivery alarms: one-time setup

Delivery alarms reach people in two ways:

- **On the dashboard.** While the Tracker is open, even minimised or in a background tab, a vintage alarm clock rings on screen. Part B makes this work without anyone clicking.
- **When the dashboard is closed.** The Tracker's server sends each person their due tasks as a Google Chat message 10–20 minutes before each deadline. Chat shows it as a desktop and phone notification with sound. If Chat can't reach someone, they get an email instead. Part A sets this up.

Nobody on the team has to do anything. Only the Workspace admin does Parts A and B, once. Timings, days and the "Always ring for" names are set by the owner under **Access → Delivery alarms**. The same section has the **When the dashboard is closed** setting: Google Chat, Email, or off.

---

## Part A: Google Chat app (Workspace admin, about 15 minutes)

1. **Create a project.** Go to <https://console.cloud.google.com>, create a project (for example "Creative Ops Tracker") and enable the **Google Chat API**.
2. **Create a service account and key.**
   1. Go to **IAM & Admin → Service accounts → Create service account** and give it any name. It needs no roles.
   2. Open the service account, then go to **Keys → Add key → JSON**. A file downloads.
   3. Keep this file private. Never email it, never put it in chat, and never commit it.
3. **Configure the Chat app.** Go to **APIs & Services → Google Chat API → Configuration** and set:
   - **App name:** Creative Ops Tracker. Add an avatar and a description ("Delivery alarms").
   - **Interactive features:** off. The app only sends messages.
   - **Visibility:** everyone in your domain, or the creative team's group.
4. **Install it for the team.** In the Admin console, go to **Apps → Google Workspace Marketplace apps** (or **Google Chat → Chat apps**) and install the app for the team. That way nobody has to add it themselves.
5. **Connect the key to the Tracker.**
   1. Open the Apps Script project and go to **Project Settings → Script properties → Add property**.
   2. **Name:** `CHAT_APP_KEY`.
   3. **Value:** paste the whole content of the JSON file.
   4. Save, then delete the downloaded file.
6. **Test it.** Open the dashboard, go to **Access → Delivery alarms** and press **Send me a test message**. The message should arrive in Google Chat from Creative Ops Tracker.

Each copy of the Tracker (Pickrr and Shiprocket) is its own Apps Script project. Each needs its own `CHAT_APP_KEY`, and its own Chat app in that company's Workspace.

Until the key is added, the closed-dashboard alarms go by email.

---

## Part B: Browser policy (IT, about 5 minutes)

Without this policy, browsers need one click on the page before they play sound, and they ask each person whether to allow notifications. These Chrome and Edge policies grant both for the Tracker only.

Where to set them:
- **Chrome:** Admin console → Devices → Chrome → Settings → Users & browsers.
- **Edge:** Intune or Group Policy. The policy names are the same.

| Policy | Value |
|---|---|
| `NotificationsAllowedForUrls` | `https://script.google.com`, `https://[*.]googleusercontent.com`, `https://anmolpickrr.github.io` |
| `AutoplayAllowlist` | the same three addresses |
| `BackgroundModeEnabled` | `true` (Chrome keeps delivering notifications after its windows are closed) |

On the computer itself:
- **macOS:** System Settings → Notifications → Google Chrome (or Microsoft Edge) → Allow, with the style set to Alerts. With an MDM, push a notification-settings profile for `com.google.Chrome`.
- **Windows:** Settings → System → Notifications → Chrome on. Focus assist hides alerts while it is on.

On phones, the Google Chat app has to be installed and signed in. Its notifications are on by default.

---

## What can't be done, and why

- **The vintage alarm sound and the full-screen clock only appear while the dashboard is open.** Even minimised or in a background tab is enough. A closed web page can't run code or play sound. When the dashboard is closed, the alert is the Google Chat notification and its sound.
- **No one can grant notification or sound permission for someone else.** The browser policy in Part B is the supported way for IT to do it for everyone at once.
- **Do Not Disturb, Focus modes and a muted computer still silence alerts.** This is by design of the operating system.
