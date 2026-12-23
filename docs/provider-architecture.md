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
  - `CHATGPT_BROWSER`
- **Playwright Configuration:**
  - `PLAYWRIGHT_MODULE`: Defaults to 'playwright'. Allows overriding the playwright module if needed.
  - `READINESS_CDP_URL`: Optional. Connect to an existing browser instance via Chrome DevTools Protocol (CDP) instead of launching a new one.
  - `EXTENSION_SMOKE_CDP_URL`: Required by the Meta AI smoke. It never launches a browser. See [the prepared profile steps](../store/META-AI-SMOKE.md).
- **Test Output:** Path to save test reports or JSON results.
  - `READINESS_OUTPUT`, `GEMINI_OUTPUT`, `GROK_OUTPUT`, `EXTENSION_SMOKE_OUTPUT`, `CHATGPT_OUTPUT`
- **Specific Configurations:**
  - `EXTENSION_DIR`: The unpacked build that `npm run test:browser` loads. Defaults to `dist/`.
  - `READINESS_LOCALES`: Comma-separated list of locales to test in the readiness UI.
  - `EXTENSION_SMOKE_LEXICAL_BUNDLE`: Set to bundle the Lexical editor for smoke tests.
  - `EXTENSION_SMOKE_EDITOR`: Specifies the editor kind ('textarea' or 'contenteditable') for smoke tests.

## Tab ownership and recovery

The worker validates provider origins and top-frame reports before changing
readiness. A delayed tab scan cannot claim a newer connection. A standalone
panel must match the extension's own top-level panel URL. The same gate serializes
tab creation, workflow starts and checkpoint restores. Meta activation requires
optional host access. The worker reconciles revocations after busy workflows.

**Use new tab** ([OPEN_LOGIN](./api-specification.md#open_login)) leaves the
original draft in place. The panel keeps the saved thread link until it
captures a new one and ignores late updates from the replaced tab. After
confirmed submission, the worker follows the sending page's URL through
subsequent reports, even if the reply ends in an error. A successful final
reply also confirms delivery. A partial reply or error alone saves no link.

Reopening a conversation waits for tab discovery, then navigates each linked
active tab to its saved chat or, without a usable link, the provider's entry
page. Save drafts first. The provider may redirect to sign-in, its home page
or a canonical URL. The worker ignores reports from the outgoing document
when it can identify it, until another document reports. It allows same-page
fragment navigation. Ready indicates page usability. Check the thread before
sending because the destination can differ from the saved chat.

A provider uses one tab. During a switch, other tabs of that provider that
were already open stay out of ownership until the provider reports Ready
again, so a closed or redirected owner cannot hand the next prompt to an older
chat. A tab opened afterwards can take over. The exclusion is kept in memory
and a worker restart during a switch loses it.

Before dispatch the worker binds the request to the page's current document.
If the page changes its thread URL in the same document during that check,
the worker waits up to three seconds for Ready and sends once. A document
that was replaced in the meantime refuses the send, and Retry stays available.

The adapters check drafts before insertion. Gemini verifies multiline text
in the native editor and Grok checks for the submitted user message. All five
reject a Send control if its nearest container with recognized editors
excludes the chosen editor. Shared or unfamiliar layouts alone do not rule
out a match. Claude also checks the button's form and fieldset. Each adapter
requires an enabled Send control, activates it once and checks for confirmation.
A missing button never triggers Enter, with one exception. When Claude's Send
button is not recognized and no control in its composer is disabled, the
adapter presses Enter once in the verified editor. That is still the single
activation, and its confirmation deadline follows as usual.

Ready reflects provider-specific page signals. Grok can report Ready from
generation controls alone. Meta can accept a usable guest composer. Free
sends only to ready selections and needs at least one. Other modes require
every assigned provider to be ready.

Manual recovery is the default for recoverable turns. Skip records a missing
contribution. Cancel ends the run. Retry uses a fresh request ID only when
submission evidence is `not_submitted`. The decision times out after four
minutes. Optional automatic recovery allows two attempts in total for a safe
insertion failure (the initial attempt and one retry). An existing draft
blocks automatic retry. The attempt count survives service-worker restarts.
Once the limit is reached, Strict mode asks for a decision. Safe and
best-effort skip the contribution. An uncertain or
accepted send disables Retry and is never resent automatically. If a required
checkpoint write fails during startup or restore, the worker ends the run.
It releases the workflow even if it cannot clear one of the saved records.

A refusal that the page settled before dispatch keeps its reason and Retry
across a worker restart. A restore waits up to 30 seconds for provider pages
that are still loading or switching, and Stop ends that wait. A loaded page
that cannot tell its sign-in state holds the restore for at most five more
seconds. Stop also records the workflow in session storage, so a stopped
workflow whose saved progress could not be cleared is not restored by the
next worker. A restored answer takes its chat link from the page that
produced it.

## Panel state and local history

The panel records a pending switch before navigating. If the write or the
switch fails, Send stays disabled until a successful retry. A saved pending
switch also blocks Send when the panel reopens.

The panel updates one message per request and provider. After Stop, an error
or a worker interruption, unfinished answers stay visible and are excluded from
replay. A recovered final answer can replace its matching partial once.
When the panel opens step recovery, it removes the failed request's partial.

Follow-ups can include earlier user messages. The panel tracks which providers
need earlier answers after a target change, a fresh tab, a reopened chat, a
move to another tab or a turn the provider did not confirm. Every turn marks
all providers, and the panel clears each provider's flag on confirmed
submission or response extraction.
If any ready recipient needs those answers, the shared prompt can include
them for all recipients on that turn.
Replay prioritizes user messages and limits the excerpt to 16 entries,
2,500 characters of content per entry and 12,000 characters including labels
and separators. Within a workflow, later roles can receive earlier answers
separately. For sensitive topics, start **New chat** before changing recipients.

New chat keeps the previous conversation in history. Use Delete to remove
it. Writes retain up to 30 chats and drop older chats to meet a 7,500,000-byte
target for the encoded array. If the newest chat alone exceeds the target,
the panel trims older messages but keeps the last two. An older selection outside the
retained prefix causes a visible save failure. Retry or export before closing.

On focus or return to visibility, an idle panel with no unsaved changes
reloads history if the stored revision changed. On close, it issues the
pending write immediately. Chrome completes it asynchronously. Use one panel
at a time because concurrent edits are last-writer-wins.

Explicit publishing to HackMD uses a 20-second timeout, rejects redirects
and only accepts HTTPS note links on hackmd.io. Published notes allow guest
reading. Check for an existing note before retrying a timed-out request.

## Release verification

Use Node.js 22.18 or later and npm. The publishing tests need a POSIX shell
with Bash and jq. The Store client uses Bash 3.2 or later, curl and jq in
addition to Node.js. Packaging requires Python 3. Run `npm ci` first.

Run `npm run verify` for type checking, the production build, regression tests,
and version consistency. `npm run benchmark` runs the optional latency checks.
The production-panel browser checks, including mode switching, selected-target
dispatch and independent response aggregation, live in
`scripts/check-readiness-ui.cjs`; they use simulated Chrome APIs and are not a
live-provider E2E pass. CI runs them on every change, together with the Gemini,
ChatGPT and Grok fixture scripts. Locally, run each script with `node` and the
browser variables above.

On Linux, put OpenSSL on the path and run
`npx playwright install --with-deps chromium` followed by
`npm run test:browser`. The production extension runs with a disposable profile
and a local HTTPS origin mapped to the four default provider hosts. CI and the
Store workflow load it from the extracted release archive. The test
pins the fixture certificate key and retains a draft across a tab change.
It checks both typed prompts and both streamed replies for each provider,
then compares all ten finished messages before and after reload. Meta permissions
and worker restarts have separate fixtures. Live account availability depends
on the provider, region and account.

Package the verified build with `python3 scripts/package-extension.py`. This
creates the versioned ZIP and SHA-256 file in `store/` with stable ordering and
metadata. Replacing a different checksum requires `--overwrite-checksum`.
CI and the Store workflow rebuild the ZIP and compare its checksum with
`store/multi-ai-chat-store-v<version>.zip.sha256` when that file exists.
The Store client requires the upload to confirm the requested version before
submission. See the [publishing procedure](../store/PUBLISHING-RECOVERY.md).
