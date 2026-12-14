# Brave Proxy

A Manifest V3 extension for Brave that stores multiple Squid/HTTP proxy profiles and switches between them with one click.

## Installing in Brave

1. Download `brave-proxy-*.zip` from the [Releases](https://github.com/minoricin/brave-proxy/releases/latest) page and extract it to a folder (or download this repository).
2. Open `brave://extensions` in Brave and turn on **Developer mode** in the top right corner.
3. Click **Load unpacked** and select the extracted folder.
4. In the extension details, turn on **Allow in Private**.

Do not delete or move the folder, since the extension runs directly from it. Loading it unpacked avoids the verification lock Brave applies to `.crx` files from outside the store.

## Features

- Multiple proxy profiles: IP/host, port, username and password.
- The country of the proxy host is shown automatically when you add a profile.
- Switch the active proxy or turn it off with one click from the popup.
- Normal and private Brave windows keep separate active profiles.
- Proxy authentication is handled automatically through `webRequestAuthProvider`.
- Settings only affect the Brave profile where the extension is installed. The Windows system proxy and other browsers are left untouched.
- Multiple languages: the interface follows Brave's UI language (Turkish, English, German, Spanish). More languages can be added with `_locales/<lang>/messages.json` files. `default_locale` is English, so missing keys fall back to English.

## Private windows

**Allow in Private** must be turned on in the extension details. Open the popup in a private window to pick an active profile separate from your normal windows. If private access is off, no proxy is applied there.

## Development checks

```powershell
node test/validate.mjs
node --check background.js
node --check popup.js
```

Real install and proxy test with a temporary Brave profile:

```powershell
$env:PROXY_HOST="203.0.113.10"; $env:PROXY_PORT="3128"; $env:PROXY_USER="username"; $env:PROXY_PASS="password"
node test/smoke.mjs
```

The test confirms that the extension loads, the country lookup works, the proxy setting is applied and page traffic leaves through the proxy IP. Without `PROXY_HOST` it only checks loading and the APIs. Your real Brave profile is never touched.

Language tests (popup text and error messages in 4 languages):

```powershell
node test/i18n.mjs
node test/i18n-errors.mjs
```

## Notes

- The country lookup sends the proxy host address to the `ipwho.is` service. If the service is unavailable, the profile is still saved with an empty country field.
- Usernames and passwords are stored as plain text in Brave's `chrome.storage.local`. This storage is protected by the Brave profile on your device, so do not add code you do not trust to the extension.
- This version uses the HTTP proxy scheme and works with Squid's HTTP proxy and HTTPS CONNECT support. SOCKS profiles are outside the scope of this version.
- The popup does not test the connection on every click. A broken proxy shows up as a Brave network error. Real connectivity can be verified with `test/smoke.mjs`.
