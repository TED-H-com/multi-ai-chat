# Multi-AI Chat v0.5.2

2026-12-23

This patch release makes ChatGPT work whatever language its interface uses.
Everything else works as in [v0.5.1](RELEASE-v0.5.1.md).

## Fixes

- ChatGPT no longer stays on Checking when its interface is not in English
  ([#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)). Only a
  provider that shows Ready receives prompts, so ChatGPT could not be used
  in, for example, Japanese. ChatGPT's current page marks the buttons the
  extension uses with nothing stable but their labels, and the extension
  knew only the English ones. It now recognizes them in every language:
  - **Signed-in account.** The account button in ChatGPT's sidebar was
    recognized only by its English label, "Open profile menu". The
    extension now also knows that label in each of the 65 translations
    ChatGPT ships, taken from ChatGPT's own message catalogs. A signed-out
    page labels the same button "Open settings", which does not count as a
    signed-in account in any language, and visible sign-in buttons still
    show Sign in.
  - **Send.** The Send button was found only by its English label. The
    extension now finds it in every language as the composer's submit
    button. The voice and dictation buttons in the same place, and the send
    buttons of ChatGPT's dictation and audio recording bars, are not submit
    buttons, so they are never clicked as Send, even where they are labeled
    Send.
  - **Stop.** While ChatGPT writes, the same button turns into Stop. The
    extension now recognizes it under ChatGPT's Stop label in every
    language, so a reply counts as unfinished while that button shows Stop,
    even during a pause, and cancelling a run in the panel stops ChatGPT's
    reply. The send buttons of ChatGPT's dictation and audio recording bars
    also read Stop while it writes. They count as a reply in progress, but
    cancelling never clicks them, so it never sends what you are dictating
    or recording.
  - **Queue and Steer.** Where ChatGPT lets you queue a message while it
    writes, typing in its composer turns the same button into Queue or
    Steer, which would send what you typed. The extension now treats either
    label, in every language, as a reply still in progress: it waits for the
    reply to finish, answers a prompt sent meanwhile with "ChatGPT is
    already working on a response" instead of clicking the button, and
    never clicks it to stop a reply.
- Status checks run after every change on the ChatGPT page. The account
  check now reuses the button it found last while that button is still on
  the page and still labeled as an account, and the signed-out check no
  longer repeats the account and composer checks.

## Testing

- Unit tests compare each ChatGPT label list with a fixture of the labels in
  ChatGPT's own translations, as shipped, so a typo or a missing language
  fails a test. They also check that no Stop, Queue or Steer label equals a
  label the button shows while ChatGPT is not writing, in any language, and
  run the real Send and Stop selectors through a strict CSS matcher.
- The Chromium check of the ChatGPT composer covers a Japanese page: Ready,
  Send, the voice button shown before Send, a reply that pauses while Stop
  or Queue shows, Stop, cancelling a run while Queue shows or while the
  dictation or recording bar is open, and a reply that starts just before
  Send. It also checks that an English dictation bar's send button, labeled
  Send, is never clicked as Send.
- Each of 25 deliberate mutations, such as a typo in a label, a missing
  language or a cancel that clicks a recording bar's send button, fails at
  least one unit test, and 13 of them also fail the Chromium check. The
  v0.5.1 code fails 10 of the Chromium check's 25 scenarios.

## Validation

- `npm run verify` covers type checking, type-aware Oxlint, the production
  build, **1,153 tests** and version consistency across the package,
  lockfile and manifests. The tests pass on Node 22.18.0, the minimum
  version and the one CI uses, and on Node 24.
- `npm run test:browser` passed on the extracted release archive.
- `scripts/check-readiness-ui.cjs`, `check-gemini-input.cjs`,
  `check-chatgpt-composer.cjs` and `check-grok-auth.cjs` passed.
- `python3 scripts/package-extension.py` produces the ZIP and checksum.
  The release archive contains **15 files** (207,371 bytes)
  with `manifest.json` at the root.

## Downloads

- [GitHub release v0.5.2](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.2)
- [Extension ZIP](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.2/multi-ai-chat-store-v0.5.2.zip)
- [SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.2/multi-ai-chat-store-v0.5.2.zip.sha256)

SHA-256: `a9e0dc8b163a812939fb0443dc433f10eea9573292e38c964c5cb48ae64de6e2`

For a first install, verify the ZIP, extract it to a permanent folder and use
**chrome://extensions → Developer mode → Load unpacked**. For an update,
export important conversations first. Replace the contents of the **same
folder** and click **Reload** on the existing entry. Loading a different
folder creates a different extension ID without your history, settings or
HackMD token. Removing the old entry deletes its storage.

## Chrome Web Store status and limits

The [Chrome Web Store listing](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)
can show an older version (v0.3.0 at the time of writing) until the Store
workflow uploads the package and Google approves it. See the
[publishing procedure](PUBLISHING-RECOVERY.md).

Provider flows were checked only with local fixtures. Live signed-in sessions
remain unverified, including ChatGPT in other languages. The labels come from
ChatGPT's published translations and the Send and Stop markup from its public
web code; only the Japanese account label was also confirmed on a live page,
by the person who reported #124.

Two ChatGPT states show no sign that a reply is unfinished, so a pause of
more than three seconds in them counts as the end of the reply. Where ChatGPT
lets you steer a reply but not queue messages, typing in its composer while
it writes keeps the button labeled Send, as when it is idle. While a file
upload is pending, ChatGPT hides Stop. Leave ChatGPT's composer alone while
the extension waits for its reply.

While ChatGPT shows Queue or Steer, or while its dictation or recording bar
is open, it shows no Stop button. Cancelling a run then stops ChatGPT's
reply only if Stop returns within 10 seconds; otherwise ChatGPT keeps
writing.

Meta AI remains experimental and off by default. The limits listed for
[v0.5.0](RELEASE-v0.5.0.md#chrome-web-store-status-and-limits) still apply.
