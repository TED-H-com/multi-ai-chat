# Multi-AI Chat v0.5.0

__RELEASE_DATE__

This release adds a way to reconnect through a fresh tab, retry a failed
conversation switch and recover from a local save failure.

## Changes

- Choose **Use new tab** after a run to open a fresh provider chat and leave
  the original draft in place. Reopening a saved conversation navigates
  linked tabs, so save drafts first. Retry a failed switch before sending.
- Restore legacy ChatGPT links on chatgpt.com without the obsolete model
  parameter. Start fresh Claude and Gemini chats at `/new` and `/app`.
- Check panel senders and provider origins. Serialize connection changes and
  check optional Meta AI site access in the worker.
- Protect existing drafts and check native input on Grok and Gemini. Check
  for confirmation after a single Send activation. If the result is unclear,
  Retry is disabled. Check the provider page before asking again.
- Keep partial answers visible after Stop or a worker interruption and exclude
  them from replay. A recovered final answer can replace its partial once.
  Opening step recovery removes the failed request's partial.
- Offer retry and export when a local save fails. Refuse to save an older
  selection if that would displace newer conversations. Limit history scans
  and replay, and look for the newest streaming reply first.
- Limit HackMD publishing requests to 20 seconds, reject redirects and check
  the returned note link. Check HackMD before retrying a timed-out request.
- Move to TypeScript 7, check for unused code and load React separately in
  the panel. Exercise the packaged extension with local Chromium fixtures.

## Hardening before release

The following fixes are being integrated for the final build.

- Keep translated connection and workflow log strings in Traditional Chinese,
  Japanese, German and Korean when English defaults are available.
- Guard provider tab ownership against delayed status reports and navigation
  races.
- Restore workflow checkpoints after worker restarts. Keep the recovery
  attempt count and submission evidence to prevent duplicate sends.
- Clear recovery timers and clean up pending requests after cancellation.
- Protect history when two panels are open and repair saved role assignments.
- Keep unresolved conversation switches pending when the panel reopens.
- Protect drafts in Grok, Claude, Gemini and Meta AI editors. Tie ChatGPT
  response tracking to the current request.
- Verify the uploaded version before Store submission and protect the release
  checksum from accidental replacement.

## Validation

- `npm run verify` covers type checking, the production build, **__TEST_COUNT__ tests**
  and version consistency across the package, lockfile and manifests.
- `npm run test:browser` checks a retained draft, two streamed turns with the
  four default providers and the saved conversation after panel reload.
- `npm run benchmark` checks local performance. See the
  [measurement notes](../UPSTREAMS.md#measurement-notes) for the comparison.
- `python3 scripts/package-extension.py` produces the ZIP and checksum.
  The release archive contains **__ZIP_FILE_COUNT__ files** (__ZIP_BYTES__ bytes)
  with `manifest.json` at the root.

## Downloads

- [GitHub release v0.5.0](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.0)
- [Extension ZIP](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.0/multi-ai-chat-store-v0.5.0.zip)
- [SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.0/multi-ai-chat-store-v0.5.0.zip.sha256)

SHA-256: `__SHA256_V050__`

For a first install, verify the ZIP, extract it to a permanent folder and use
**chrome://extensions → Developer mode → Load unpacked**. For an update,
export important conversations first. Replace the contents of the **same
folder** and click **Reload** on the existing entry. Loading a different
folder creates a different extension ID without your history, settings or
HackMD token. Removing the old entry deletes its storage.

## Chrome Web Store status and limits

The [Chrome Web Store listing](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)
remains at **v0.3.0** (updated 2026-09-23). Submission of **v0.5.0** is pending.

Provider flows were checked only with local fixtures. Live signed-in sessions
remain unverified. Meta AI remains experimental and off by default.

When you change recipients or open a fresh provider tab, the next prompt can
include earlier messages and other providers' answers. Workflows can also
pass answers between providers. For sensitive topics, start **New chat**
before changing recipients. See the [privacy policy](PRIVACY.md).
