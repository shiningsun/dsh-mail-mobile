# dsh-mail-mobile

A phone UI for the [dsh-mail](https://github.com/mysterycode-liwen/dsh-email) plugin, as a
[DSH mobile extension](https://github.com/WNLUO/dsh-mobile-extensions) for dsh-android.

It is a plain web page (no framework, no network of its own). All mail work goes to dsh-mail's
own `/api/dsh-mail` route on your computer through the app's host-data channel, so mail
credentials never reach the phone.

Features: Inbox/Sent, search, reading (plain text, or HTML in a script-less sandbox with remote
images blocked), reply, compose with attachments, drafts, translate, delete, account switching,
light/dark from the app theme, English/中文.

## Install

The extension has to ship inside an installed plugin. Copy `mail/` into the dsh-mail plugin as
`extensions/mail/` and add this to the plugin's `package.json`:

```json
"dshMobileExtensions": "extensions",
"dshMobileDataServices": [{ "service": "dsh-mail", "allow": ["/api/dsh-mail"] }]
```

and add `"extensions"` to its `files` array. Then restart DSH, pull down to refresh on the app's
extensions page, install it, and approve `host.data`. The paired phone also needs **write**
permission, because every mail action is a POST.

Search and drafts need the dsh-mail `searchMessages` / `saveDraft` ops (see
https://github.com/mysterycode-liwen/dsh-email/pull/1); without them the page filters locally and
hides the Draft button.

## Limits

- Attachments sent from the phone: about 1.4 MB in total (requests are capped at 2 MiB).
- Saving a received attachment to the phone: up to 8 MB.
- Not yet tested on a real device.

## License

MIT, see [LICENSE](LICENSE).
