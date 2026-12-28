# Claude Account Swapper

A local-first Chrome extension for switching between Claude accounts you own. Save a session once, then select its account from the popup to switch and refresh your Claude tab.

<p align="center">
  <img src="docs/popup-preview.png" alt="Claude Account Swapper popup showing three fictional accounts and their plan badges" width="760">
</p>

<p align="center"><sub>Extension preview with fictional account data</sub></p>

> **Unofficial project.** This extension is unaffiliated with Anthropic. Storing and restoring session cookies may violate Claude’s terms or other applicable policies. Review the current terms before using it. Sessions can expire or be revoked at any time.

## Features

- Compact account list with names, emails, avatars and detected plan badges.
- Inline renaming and account removal.
- Separate private sign-in flow for adding accounts without clearing the normal session.
- Refreshes an existing Claude tab when switching and checks the displayed account identity.
- Local encrypted session snapshots, with no backend, analytics or sync service.

## Install in Chrome

1. Download or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.
4. Pin **Claude Account Swapper** from Chrome’s extensions menu.

No build step is required.

## Add and switch accounts

1. Open the extension and select **+**.
2. To use a separate sign-in window, enable **Allow in Incognito** in the extension’s Chrome details. Chrome requires this permission for private windows. Close any other private windows before starting the flow because they share a cookie store.
3. Sign in to Claude in the private window, completing any verification normally. Once the extension detects the account, it saves the session locally and closes its sign-in window.
4. Alternatively, use **Save current session** in the add panel while a signed-in normal Claude tab is active.
5. Click a saved account to switch. The extension refreshes an existing normal Claude tab or opens one if none exists.

Use the **⋯** menu to rename or remove an account. Renaming happens inline. The account list updates when a sign-in finishes.

Chrome shares normal Claude cookies across tabs in the same browser profile. Switching affects those tabs as well. Save any drafts before switching. Existing tabs may need a refresh to show the new account.

## Privacy and security

Session snapshots are encrypted with AES-GCM and stored in `chrome.storage.local`. The encryption key is stored in the same Chrome profile. Someone with access to that profile may be able to recover the sessions. Account names, emails, plan labels and avatar data are stored locally in plaintext.

The extension requests access to Claude cookies and pages, local storage, scripting, notifications, alarms and the active tab. Private-window access is optional. Avatar capture may temporarily use a visible-tab screenshot to crop the avatar locally. The full screenshot is not saved.

There is no project server, telemetry or `chrome.storage.sync`. Opening Claude connects to Claude normally. Never share your Chrome profile, session cookies or extension storage. See [SECURITY.md](SECURITY.md) for security guidance.

## Troubleshooting

- **Swap fails:** Check the open Claude tab. If the session is expired or revoked, sign in normally and save the account again. Expired individual cookies are skipped during restoration.
- **Plan says Unknown:** Claude’s visible account menu did not expose a recognizable plan. Switching to that account may update the badge.
- **Profile cannot be detected:** Claude’s interface may have changed. The extension reads the visible account menu to identify the signed-in user.
- **Private sign-in does not start:** Check **Allow in Incognito** in the extension details and close other private windows.
- **Changes do not appear after updating:** Select **Reload** for the extension at `chrome://extensions`.

Cookie-only sessions depend on Claude’s authentication behavior. The extension cannot bypass MFA, CAPTCHA, account recovery or access controls.

## Development

The extension uses plain JavaScript and Manifest V3. With a recent Node.js version installed, run

```sh
npm test
```

Tests use synthetic cookies and cover scope restrictions, restoration, rollback, expiration and encryption. Live Chrome/Claude integration still needs manual testing after interface changes.

```text
src/          Extension UI, background worker and session handling
tests/        Node.js tests
manifest.json Chrome extension manifest
```
