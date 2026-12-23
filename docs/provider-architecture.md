# Multi-Provider Configuration and Architecture

## Provider Integration Setup

Multi-AI Chat uses signed-in provider tabs. Model selection, availability and
usage limits belong to each provider account. The extension stores provider
IDs and conversation URLs. See [upstream entry points](../UPSTREAMS.md).

- **Content Scripts:** Provider-specific DOM selectors and editor strategies are injected into the respective web pages (`src/content/*.ts`).
- **Standby Provider Substitution:** The extension supports exactly four active providers at a time. Meta AI is included as an experimental standby provider. Through the extension settings, users can swap out one of the default providers to route requests to Meta AI instead. Roles and targets automatically follow the active selection, which persists across restarts.

## Environment Variable Requirements

When developing or running UI and integration tests (located in `scripts/`), the following environment variables can be configured to control the test execution environment:

- **Browser Executables:** Path to the browser executable to use for tests.
  - `READINESS_BROWSER`
  - `GEMINI_BROWSER`
  - `GROK_BROWSER`
  - `EXTENSION_SMOKE_BROWSER`
  - `CHATGPT_BROWSER`
- **Playwright Configuration:**
  - `PLAYWRIGHT_MODULE`: Defaults to 'playwright'. Allows overriding the playwright module if needed.
  - `READINESS_CDP_URL`, `EXTENSION_SMOKE_CDP_URL`: Connect to an existing browser instance via Chrome DevTools Protocol (CDP) instead of launching a new one.
- **Test Output:** Path to save test reports or JSON results.
  - `READINESS_OUTPUT`, `GEMINI_OUTPUT`, `GROK_OUTPUT`, `EXTENSION_SMOKE_OUTPUT`, `CHATGPT_OUTPUT`
- **Specific Configurations:**
  - `READINESS_LOCALES`: Comma-separated list of locales to test in the readiness UI.
  - `EXTENSION_SMOKE_LEXICAL_BUNDLE`: Set to bundle the Lexical editor for smoke tests.
  - `EXTENSION_SMOKE_EDITOR`: Specifies the editor kind ('textarea' or 'contenteditable') for smoke tests.

## Tab ownership and recovery

The worker validates provider origins and top-frame reports before changing
readiness. A delayed tab scan cannot claim a newer connection. A standalone
panel must match the extension's own top-level panel URL. A fresh tab and a
workflow start share a gate so they cannot race. Meta activation requires
optional host access. The worker reconciles revocations after busy workflows.

Use [OPEN_LOGIN](./api-specification.md#open_login) to retain an existing
draft in its tab. Restoring a conversation instead navigates the linked tabs.
The adapter checks draft text before insertion. Gemini verifies multiline
text in the native editor and Grok checks for the submitted user message.
Claude targets the send control specifically. All five adapters require an
enabled Send control and check for submission after one activation. A missing
button never triggers Enter.

Ready reflects provider-specific page signals. Grok can report Ready from
generation controls alone. Meta can accept a usable guest composer. Free
sends only to ready selections and needs at least one. Other modes require
every assigned provider to be ready.

Manual recovery is the default for recoverable turns. Skip records a missing
contribution. Cancel ends the run. Retry uses a fresh request ID only when
submission evidence is `not_submitted`. The decision times out after four
minutes. Optional automatic recovery allows two attempts in total for a safe
insertion failure (the initial attempt and one retry). An existing draft
blocks automatic retry. The checkpoint stores the attempt count. Recovery
after a worker restart must keep the same budget. Strict mode then asks for
a decision. Safe and best-effort skip the contribution. An uncertain or
accepted send disables Retry and is never resent automatically.

## Panel state and local history

The panel updates one message per request and provider. After Stop or a
worker interruption, the partial answer stays visible and is excluded from
replay. A matching final from a recovered checkpoint can replace it once.
When the panel opens step recovery, it removes the failed request's partial.

Follow-ups can include earlier user messages. After a target change or a
fresh provider tab, the next prompt can also include other providers' answers.
Replay prioritizes user messages and limits the excerpt to 16 entries,
2,500 characters of content per entry and 12,000 characters including labels
and separators. Within a workflow, later roles can receive earlier answers
separately. For sensitive topics, start **New chat** before changing recipients.

New chat keeps the previous conversation in history. Use Delete to remove
it. Writes retain up to 30 chats and drop older chats to meet a 7,500,000-byte
target for the encoded array. If the newest chat alone exceeds the target,
the panel trims older messages but keeps the last two. An older selection outside the
retained prefix causes a visible save failure. Retry or export before closing.
Explicit publishing to HackMD uses a 20-second timeout, rejects redirects
and only accepts HTTPS note links on hackmd.io. Published notes allow guest
reading. Check for an existing note before retrying a timed-out request.

## Release verification

Use Node.js 22.18 or later and npm. The publishing tests need a POSIX shell
with Bash and jq. Packaging requires Python 3. Run `npm ci` first.

Run `npm run verify` for type checking, the production build, regression tests,
and version consistency. `npm run benchmark` runs the optional latency checks.
The production-panel browser checks, including mode switching, selected-target
dispatch and independent response aggregation, live in
`scripts/check-readiness-ui.cjs`; they use simulated Chrome APIs and are not a
live-provider E2E pass. Run the provider fixture scripts separately using the
browser variables above.

On Linux, put OpenSSL on the path and run
`npx playwright install --with-deps chromium` followed by
`npm run test:browser`. The production extension runs with a disposable profile
and a local HTTPS origin mapped to the four default provider hosts. The test
pins the fixture certificate key, retains a draft across a tab change, streams
two rounds and checks the ten saved messages after reload. Meta permissions
and worker restarts have separate fixtures. Live account availability depends
on the provider, region and account.

Package the verified build with `python3 scripts/package-extension.py`. This
creates the versioned ZIP and SHA-256 file in `store/` with stable ordering and
metadata. Both release destinations use this script. Publisher authentication
recovery is documented in [PUBLISHING-RECOVERY.md](../store/PUBLISHING-RECOVERY.md).
