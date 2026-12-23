# Multi-AI Chat v0.5.1

2026-12-23

This patch release keeps answers in their original structure, keeps ChatGPT
and Grok from replacing a draft that their page restores on its own, stops
rejecting prompts whose quoted text spans lines and makes Stop and Send ignore
controls that cannot be seen.
Everything else works as in [v0.5.0](RELEASE-v0.5.0.md).

## Fixes

Answers shown in the panel, saved in history, passed to other providers and
exported to HackMD:

- Numbered lists keep their numbers when an answer splits a list, for example
  around a code block. Each part used to restart at 1.
- Text that follows a nested list stays after it, so steps keep their order.
- A code block inside a numbered step or a quote stays inside it when the
  answer is exported as Markdown. The panel shows that code without the
  step's indentation, and answers saved by v0.5.0 keep their code as saved.
- In the panel, a step that starts with a code block shows the code inside
  that step. The steps after it no longer appear as code.
- In the panel, code that contains its own triple-backtick fence is shown
  whole. It used to end at that fence, and the text after it could appear
  as code.
- Content the page hides from screen readers (`aria-hidden`) stays out of
  answers, links and inline code, also inside lists and tables: duplicate
  copies of text, list items, table rows and code previews. Icon titles and
  code previews that the page does not display stay out as well. A hidden
  loading image no longer counts as a generated image.
- Inline code made only of spaces keeps its spaces. A one-space separator
  used to become three spaces.

Sending and Stop:

- Grok confirms a prompt whose numbered list does not start at 1, so such a
  send no longer ends as unconfirmed.
- If ChatGPT or Grok restores a draft when its editor gains focus, the send
  stops with an existing-draft error instead of replacing that draft. A
  restored draft is sent only when it matches the prompt; in a rich editor
  only its line breaks may differ.
- A prompt whose quoted text spans lines, such as a multi-line string or a
  docstring, is no longer stopped as an existing draft after it was
  inserted. Claude's editor turns each line into a paragraph, and the check
  used to count the extra line breaks inside quotes.
- When ChatGPT's editor does not take typed text and the prompt is written
  as paragraphs instead, a prompt with a blank line is no longer reported
  as an existing draft.
- A fully transparent editor or button counts as hidden. It can no longer
  receive the prompt or the Send or Stop click meant for the visible one.
- Cancelling a Grok request before it was sent no longer stops another answer
  that is already running on the page.
- Claude ignores hidden Stop buttons when it decides whether an answer is
  still being written and when you press Stop. A hidden disabled button, or
  one that belongs to another editor, no longer blocks the Enter fallback.

Errors and diagnostics:

- A plain error message from a provider page is reported as an error, and an
  answer that quotes an `i18n:` example within its text is no longer shown
  or reported as one.
- Diagnostics record only the extension's own error codes, never words from
  an answer that looks like an error.

## Testing

- 176 new tests, including those below. Regression tests cover the
  response formatter, Grok's prompt confirmation, the ChatGPT, Claude,
  Gemini, Grok and Meta AI page scripts, and the worker's connection
  probes, chat switches, standby changes and reply routing. Each fix above
  was first reproduced by a failing test.
- CI and the Store workflow now run the Chromium test on the extracted
  release archive, which is what users install and what the Store receives,
  instead of `dist/`.
- CI also runs the side panel check in five languages and the Gemini input,
  ChatGPT composer and Grok sign-up checks on every change.
- New tests check the privacy policy against the code: network access,
  storage, permissions, the HackMD token, uploads, diagnostics and script
  injection. Others pin the documented limits of history, replay, recovery
  and HackMD, and that only the side panel can read chat links or start a
  send. The privacy policy, README and API specification now describe tab,
  script and session storage use as the code does it.
- A test checks that the README files, the site, the Store submission text
  and these notes give the committed checksum and link only to this
  release.
- The v0.5.0 archive was rebuilt from a fresh clone of its tag and matched
  the published checksum, and a fresh clone of this release rebuilt its
  `dist/` and archive byte for byte.

## Validation

- `npm run verify` covers type checking, type-aware Oxlint, the production
  build, **1,131 tests** and version consistency across the package,
  lockfile and manifests. The tests pass on Node 22.18.0, the minimum
  version and the one CI uses, and on Node 24.
- `npm run test:browser` passed on the extracted release archive.
- `scripts/check-readiness-ui.cjs`, `check-gemini-input.cjs`,
  `check-chatgpt-composer.cjs` and `check-grok-auth.cjs` passed.
- `python3 scripts/package-extension.py` produces the ZIP and checksum.
  The release archive contains **15 files** (203,305 bytes)
  with `manifest.json` at the root.

## Downloads

- [GitHub release v0.5.1](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.1)
- [Extension ZIP](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.1/multi-ai-chat-store-v0.5.1.zip)
- [SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.1/multi-ai-chat-store-v0.5.1.zip.sha256)

SHA-256: `58d524f472e2e58d9fbfc65a5b98fb1bd16b2da8a9c9461f54db3948da018ce7`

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
remain unverified. Meta AI remains experimental and off by default. The
limits listed for [v0.5.0](RELEASE-v0.5.0.md#chrome-web-store-status-and-limits)
still apply.
