# dsh-mail-mobile

Mail for [DSH-Android](https://github.com/jackwener/DSH-Android) that runs entirely on the phone.
IMAP/SMTP are done in Node inside the app's own engine (no Python, no PC, no dsh-mail desktop plugin),
and the UI is a native app panel (Mail, in the plugin's page and the conversation drawer).

Features: inbox, unread filter, search, read, reply, write, delete, mark unread, several accounts,
presets for Gmail / QQ / 163 / Outlook / iCloud or a custom server, English / 中文.

## AI assistant access

The plugin gives the DSH agent three tools: `mail_read` (list, open, search), `mail_draft`, `mail_send`. All are **off** until you
turn them on under **Mail → AI access** (also a row on the plugin's page): read, search, write drafts, add attachments, and
send (Off / Ask me first / Allow). With *Ask me first* the assistant's message waits in **Drafts** until you tap Send.
Passwords are never given to the assistant. Drafts live in the plugin (`drafts.json`), not in the server's Drafts folder.

## Install

In the app: 设置 → 扩展 → add a plugin from a GitHub link, an `npm pack` tarball (`dsh-mail-mobile-0.3.1.tgz`)
or an npm name. Restart the engine if asked, then open **Mail** from the plugin page.
QQ / 163 need an authorization code and Gmail an app password, not the login password.

## Notes

- Accounts and passwords are stored in `<DSH_HOME>/dsh-mail-mobile/accounts.json` (app-private storage, mode 600).
- Attachments: the compose screen has an **Attach file** button (system picker; needs a DSH-Android build with the `FilePicker` panel control, otherwise the button is hidden). Not yet supported: downloading
  received attachments, HTML rendering (shown as text), new-mail notifications, other folders than INBOX.
- Tests: `npm test` (panel logic with a fake mail layer). The IMAP/SMTP layer needs a real account to verify.

MIT
