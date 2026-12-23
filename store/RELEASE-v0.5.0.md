# Multi-AI Chat v0.5.0

2026-12-23

This release adds a way to reconnect through a fresh tab, retry a failed
conversation switch and recover from a local save failure.

## Changes

- Choose **Use new tab** after a run to open a fresh provider chat and leave
  the original draft in place. **Reopen this conversation** navigates each
  linked provider tab to its saved chat link, so save drafts first. Providers
  may redirect to sign-in, their home page or a canonical URL. **Ready** means
  the page appears usable. Check that the original thread opened before sending.
- Restore legacy ChatGPT links on chatgpt.com without the obsolete model
  parameter. Start fresh Claude and Gemini chats at `/new` and `/app`.
- Check panel senders and provider origins. Serialize connection changes and
  check optional Meta AI site access in the worker.
- Protect existing drafts and check native input on Grok and Gemini. Check
  for confirmation after a single Send activation. If the result is unclear,
  Retry is disabled. Check the provider page before asking again.
- Recognize Claude's Send button in more interface languages. If it still
  cannot be identified and no control in Claude's composer is disabled, press
  Enter once in Claude's editor instead. The other providers never use Enter.
- Keep partial answers visible after Stop or a worker interruption and exclude
  them from replay. A recovered final answer can replace its partial once.
  Opening step recovery removes the failed request's partial. A reply that
  was still streaming when the panel closed reopens as partial and continues
  if its workflow is still running.
- Send the earlier conversation to a provider that missed a turn or moved to
  another tab, the next time it takes part. Save links for Gemini Gem chats
  and Grok project chats.
- Offer retry and export when a local save fails. Refuse to save an older
  selection if that would displace newer conversations. Limit history scans
  and replay, and look for the newest streaming reply first.
- Limit HackMD publishing requests to 20 seconds, reject redirects and check
  the returned note link. Check HackMD before retrying a timed-out request.
- Move to TypeScript 7, check for unused code and load React separately in
  the panel. Exercise the packaged extension with local Chromium fixtures.

## Hardening before release

- **Service worker lifecycle and restore.** Recovery kept pending draft
  decisions, submission evidence and the attempt count across restarts.
  We limited automatic recovery to two attempts per turn including the first,
  and disabled Retry after uncertain or accepted delivery. Cancellation stopped
  pending recovery, and reconnecting panels could no longer adopt finished runs.
  The worker released the workflow even when required progress records could
  not be saved at startup or restore, or cleared at the end.
- **Provider tabs and saved links.** The worker waited for tab discovery before
  navigation and for tab changes before resuming a workflow. It ignored reports
  from the outgoing page while allowing redirects, reloads and fragment changes.
  **Use new tab** kept the saved link until a new thread URL arrived. After
  confirmed submission, the worker tracked the sending page's URL even if the
  reply ended in an error. A partial reply or error alone saved no link.
- **Content adapters.** All five rejected Send buttons tied to another editor
  while allowing shared containers. Claude also checked the form and fieldset.
  Grok checked the live input, Gemini preserved line breaks and Meta AI stopped
  delayed pastes after cancellation or draft changes. The adapters checked for
  the matching prompt before accepting a reused reply slot or a new answer
  in a shortened transcript.
- **Side panel history.** The panel kept repaired chats in order, marked
  unfinished replies as interrupted and tracked replay needs per provider.
  Send stayed disabled if the panel could not record or complete a chat
  switch. A saved pending switch still required a retry after reopening.
  An idle panel refreshed changed history on focus or return to visibility
  and cleared the previous workflow log when the active chat changed.
  HackMD publishing also gained stricter checks for note links.
- **Sending, Retry and Stop.** A refusal before Send kept Retry available,
  also after a restart. An inconclusive reply after Send disabled it. Stop
  released a stalled provider, also while a saved workflow was still resuming,
  and a stopped workflow did not resume when the worker restarted. A URL change
  inside the provider page no longer failed a healthy send or dropped its reply.
- **Opening a chat.** The worker held prompts back until Chrome reported the
  opened chat as loaded. It then accepted whichever page was shown: the saved
  chat, a sign-in page, or the earlier page after Back or Stay. Tabs of the
  same provider that were already open stayed out until the provider was Ready
  again. A page showing "Leave site?" could not hang the next switch.
- **After a restart.** A resumed workflow waited for provider pages that were
  still loading. It stayed deferred while its chat was switching and continued
  once the switch succeeded. Restored answers kept the link of the page that
  produced them.
- **Release tooling and CI.** Development builds switched from eval to external
  source maps. CI built the release ZIP and checked it against the committed
  checksum when present. Packaging required `--overwrite-checksum` to change
  an existing checksum. The Store client gained Bash 3.2 support, checked for
  jq before making requests and required the upload to confirm the expected
  version before submission.

## Validation

- `npm run verify` covers type checking, type-aware Oxlint, the production
  build, **953 tests** and version consistency across the package,
  lockfile and manifests.
- `npm run test:browser` checks the retained draft, the exact question and
  streamed answer for each of the four default providers on both turns, and
  all ten finished messages in storage and after panel reload.
- `npm run benchmark` checks local performance. See the
  [measurement notes](../UPSTREAMS.md#measurement-notes) for the comparison.
- `python3 scripts/package-extension.py` produces the ZIP and checksum.
  The release archive contains **15 files** (199675 bytes)
  with `manifest.json` at the root.

## Downloads

- [GitHub release v0.5.0](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.0)
- [Extension ZIP](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.0/multi-ai-chat-store-v0.5.0.zip)
- [SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.0/multi-ai-chat-store-v0.5.0.zip.sha256)

SHA-256: `24f43fcd60b7cc489500ac0980d0c5c9aa3730fcaddb3f5fd1f577cf1d670012`

For a first install, verify the ZIP, extract it to a permanent folder and use
**chrome://extensions → Developer mode → Load unpacked**. For an update,
export important conversations first. Replace the contents of the **same
folder** and click **Reload** on the existing entry. Loading a different
folder creates a different extension ID without your history, settings or
HackMD token. Removing the old entry deletes its storage.

## Chrome Web Store status and limits

The [GitHub release](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.0)
provides v0.5.0 separately. The [Chrome Web Store listing](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)
can show an older version (v0.3.0 at the time of writing) until the Store
workflow uploads the package and Google approves it. See the
[publishing procedure](PUBLISHING-RECOVERY.md).

Provider flows were checked only with local fixtures. Live signed-in sessions
remain unverified. Meta AI remains experimental and off by default.
The panel starts any pending history write immediately on close. Use one
panel at a time. If two panels edit concurrently, the last write wins.

Keep one tab per AI service. If the tab in use is closed or leaves the
service's site, the extension moves to another open tab of that service, which
may show a different chat. If you go Back or choose Stay while a chat is
opening, the provider stays on the page it shows. In both cases check the
thread before sending. If a provider page changes in a way the extension does
not recognize, a send can end as unconfirmed with Retry disabled. Check the
provider page before asking again.

When you change recipients, reopen a chat or use a fresh tab, or when a
provider moved to another tab or missed a turn, all recipients of a prompt can
receive earlier messages and other AIs' answers if one needs that context.
Workflows can also pass answers between providers. For sensitive topics, start
**New chat** before changing recipients. See the [privacy policy](PRIVACY.md).
