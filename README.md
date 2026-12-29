# Multi-AI Chat: Chrome Side Panel

**English** · [繁體中文](./README.zh-TW.md) · [日本語](./README.ja.md) · [Deutsch](./README.de.md) · [한국어](./README.ko.md)

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah) · [Official website](https://ted-h-com.github.io/multi-ai-chat/) · [v0.5.4 release](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) · [Desktop edition](https://ted-h-com.github.io/multi-ai-chat-desktop/)

Ask once and put four AIs to work. Multi-AI Chat is a lightweight Chrome Side Panel that coordinates your signed-in **ChatGPT, Claude, Gemini, and Grok** tabs. It uses the provider pages you already have access to. There are no model API keys and no separate chat backend.

**Current release: v0.5.4** · Chrome 114+ · Manifest V3 · Five interface languages · MIT

**v0.5.4 includes experimental Meta AI as a standby provider that stays off by default.** The original four remain active by default. In **Settings → Standby provider**, choose one of them to activate Meta AI in its place; exactly four providers stay active. Activating Meta asks for access to meta.ai, and declining keeps Meta on standby. Targets and workflow roles follow the selection, which persists across restarts. Existing tabs and sign-ins are preserved. Meta guest access depends on the current site/region, and an inert or disabled composer is not treated as ready.

> Multi-AI Chat automates third-party web interfaces. A provider redesign can temporarily break page selectors, and automated use may be governed by each provider's terms. Use only accounts and content you are authorized to use.

![Multi-AI Chat running a multi-provider workflow in Chrome](./store/screenshot-1280x800.png)

## Using v0.5.4

### Reconnect without losing a draft

A provider tab has stopped responding. Let the current run finish or stop it before switching tabs.

1. **AI connections** Select the provider to focus its tab. Sign in if asked.
2. **Use new tab** If the page is stuck, open a fresh chat. Your draft stays in the original tab. The saved link stays available until the extension captures a new thread URL.
3. **Check the model** Choose an available model on the provider page and wait for Ready.
4. **Continue** Check the last message on the site before sending again.

- Save drafts first. **Reopen this conversation** opens the saved links in the connected tabs. A provider may redirect you to sign-in, its home page or a different URL. **Ready** means the page appears usable. Check which thread opened.
- If the panel cannot record or complete a switch, **Send** stays disabled until you retry successfully. If the panel saved the pending switch, reopening it won’t enable Send.
- If a local save fails, retry or export before closing. Selecting an older chat cannot evict newer history to make it fit.
- After Stop, an error or a worker interruption, partial answers stay visible and are excluded from follow-ups. A recovered final answer can replace its partial once. Step recovery removes the failed request’s partial.
- Meta AI requires site access. HackMD publishing times out after 20 seconds, rejects redirects and checks the note link.

### Run the local Chromium test

Use Node.js 22.18 or later. Publishing tests need a POSIX shell with Bash, unzip and jq. Packaging needs Python 3. `npm run verify` checks types, builds the extension, runs tests and checks versions. On Linux, install OpenSSL and run these commands from the project root. Chromium checks the draft, both prompts and streamed replies on four local pages, then reloads all ten finished messages.

```sh
npm ci
npm run verify
npx playwright install --with-deps chromium
npm run test:browser
npm run benchmark
```

Local work only. Median time before and after the changes over nine runs on Node.js 24.22.1, following four warm-ups. The outputs matched.

| | 8a3da45 | 2c4cfd2 |
|---|---:|---:|
| Fit 30 chats | 91.77 ms | 20.54 ms |
| Build replay × 1,000 | 92.41 ms | 4.57 ms |
| Update last reply × 5,000 | 50.77 ms | 5.24 ms |
| Compare history × 100 | 215.23 ms | 2.55 ms |

The worker verifies tab origins and serializes connection changes. Old ChatGPT links move to chatgpt.com without the legacy model parameter. Fresh Claude and Gemini sessions start at /new and /app. The panel caches React separately and sizes history on write.

[UPSTREAMS.md](./UPSTREAMS.md) · [Chromium](./test/browser-smoke.mjs) · [OPEN_LOGIN](./docs/api-specification.md#open_login)

## What changed in v0.5.4

- Multi-AI Chat v0.5.4 fixes the weekly ChatGPT label check and keeps support for Stop buttons in older tabs. The download is smaller. Extension permissions are unchanged. [Release notes](./store/RELEASE-v0.5.4.md)

## What changed in v0.5.3

- Multi-AI Chat v0.5.3 recognizes more Stop buttons in Gemini and Claude, including Japanese, Korean and German labels. ChatGPT now checks the latest answer for streaming activity when the Stop button disappears. These cases were tested on local pages without signing in. [Release notes](./store/RELEASE-v0.5.3.md)

## What changed in v0.5.2

- **ChatGPT in any language.** ChatGPT works whatever language its interface uses: the extension recognizes the signed-in account and finds ChatGPT's Send and Stop buttons in every language. Before, ChatGPT stayed on Checking and could not receive prompts unless its interface was in English ([#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)). [Release notes](./store/RELEASE-v0.5.2.md)

## What changed in v0.5.1

- **Answers.** A numbered list that is split, for example by a code block, keeps its numbers, text after a nested list stays in place and code inside a step stays inside it when exported. Content the page hides from screen readers stays out of answers.
- **Sending and Stop.** ChatGPT and Grok no longer replace a draft that the page restores on focus. Claude no longer stops a prompt whose quoted text spans lines as an existing draft. Transparent controls and hidden Claude Stop buttons are ignored. Grok confirms prompts whose numbered list does not start at 1.
- **Verification.** CI tests the release ZIP in Chromium against local provider pages and, on every change, runs the side panel check and the Gemini, ChatGPT and Grok page checks. [Release notes](./store/RELEASE-v0.5.1.md)

## What changed in v0.5.0

- **Connections.** After confirmed submission, the saved link follows the thread URL even if the reply fails. A partial reply or error alone saves no link.
- **Sending.** Grok and Gemini check native input. The adapters protect drafts and avoid repeating uncertain sends.
- **History.** An idle panel reloads changed history when it regains focus or becomes visible. Closing it starts any pending save immediately. Use one panel at a time. With simultaneous edits, the last save wins.
- **Verification.** Chromium tests two turns with local fixtures. Live signed-in flows remain unverified. Meta AI is experimental and off by default. [Release notes](./store/RELEASE-v0.5.0.md)

## Choose your edition

| Edition | Best for |
|---|---|
| **Browser extension (this repository)** | A small Chrome Side Panel that works with the provider tabs you already use |
| [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/) | Isolated provider profiles, focused live WebViews, snapshots, replay, checkpoints, and local-file workflows |

Both editions use the providers' web sessions and do not require model API keys.

## Highlights

- One prompt across ChatGPT, Claude, Gemini, and Grok, with per-provider readiness shown before a run.
- Request IDs isolate late responses; Stop cancels active waiters and asks provider pages to stop generating.
- Up to 30 conversations are stored locally, with safe Markdown rendering, follow-up messages, and New chat.
- English, Traditional Chinese, Japanese, German, and Korean UI.
- Light, dark, or system appearance with WCAG-checked contrast.
- Optional, explicit publishing to HackMD with your own token.

## Workflows and recovery

| Mode | Workflow |
|---|---|
| **Free** | Send in parallel to every selected provider that is ready |
| **Debate** | Pro → Con → Judge → Synthesis |
| **Consult** | Two independent answers → Review → Final answer |
| **Coding** | Eight steps covering specification, review, implementation, testing, revision, and acceptance |
| **Roundtable** | Five rounds × four AIs = twenty contributions |

Roundtable lets you skip a contribution or cancel. Retry uses a new request ID and is disabled if the send succeeded or is uncertain. In manual recovery you have four minutes to decide.

Automatic recovery allows at most two attempts per turn, including the first, even across service-worker restarts. If saving progress at startup or restore fails, or cleanup fails, the run ends and you can change connections again.

All five providers need an enabled Send button. The extension skips buttons clearly tied to another editor, allows shared layouts, clicks once and checks for confirmation. Only in Claude, if the Send button is not recognized, it presses Enter once instead. Nothing is sent twice.

The interface language is separate from the answer language. Instructions prioritize explicit language or translation requests, then applicable preferences from this conversation, then the language of your task. Quotes and earlier AI replies are reference material. Replay may omit older messages and shorten long ones.

Grok confirms submission only when a new user message matches the prompt. An uncertain send may already have reached Grok. Check the provider conversation before asking again. The extension does not automatically repeat an uncertain send, overwrite a different draft or bypass usage limits.

Gemini uses native text insertion and checks the full prompt, including line breaks and whitespace, before one Send activation. A different draft, editor rollback, disabled Send or uncertain acceptance stops the attempt. The extension never patches the editor’s DOM or repeats an ambiguous send.

## Install

### Chrome Web Store (recommended)

[Install Multi-AI Chat from the Chrome Web Store](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah). Chrome installs approved updates automatically, so this is the best option for regular use.

The Chrome Web Store updates separately from GitHub, after the Store workflow uploads the package and Google approves it. The listing may show an older version (v0.3.0 at the time of writing). [Publishing procedure](./store/PUBLISHING-RECOVERY.md)

### Manual or developer install

The GitHub Release ZIP is a manual backup that can be loaded as an unpacked extension; no source build is required.

> Use the [GitHub v0.5.4 release](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) for manual installation.

1. Download [`multi-ai-chat-store-v0.5.4.zip`](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip) and its [checksum file](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip.sha256).
2. Verify the archive. The expected SHA-256 is `108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637`.

   ```powershell
   (Get-FileHash .\multi-ai-chat-store-v0.5.4.zip -Algorithm SHA256).Hash.ToLower()
   ```

   ```sh
   shasum -a 256 multi-ai-chat-store-v0.5.4.zip
   ```

3. Extract the ZIP to a permanent folder. Its root contains `manifest.json`.
4. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select that extracted folder.
5. Pin **Multi-AI Chat**, open the Side Panel and visit each provider. Sign in if asked. Ready reflects signals on the page. Grok can show Ready from generation controls alone. Meta AI can show Ready with an enabled guest composer. You may still need to sign in.

For updates, export important conversations first. Replace the contents of the same folder and click Reload on the existing entry in `chrome://extensions`. The manifest has no fixed key. Loading a different folder creates a different extension ID. History, settings and the HackMD token do not carry over. Removing the old entry deletes its storage.

### Build from source

Use Chrome 114+, Node.js 22.18 or later, npm and Git. Publishing tests require a POSIX shell with Bash, unzip and jq. Packaging requires Python 3. The Store client uses Bash 3.2+, curl and jq.

```sh
git clone https://github.com/TED-H-com/multi-ai-chat.git
cd multi-ai-chat
npm ci
npm run verify
```

Then load the generated `dist/` folder from `chrome://extensions`. During development, run `npm run dev`, reload the extension from that page, and reopen the Side Panel.

## Use

1. Choose a workflow card.
2. In Free mode, keep all four providers selected or turn off any you do not need.
3. Expand **AI connections** and open or sign in to missing providers.
4. Type your question in the Side Panel and press Enter or click **Send**.
5. Follow the workflow status; press **Stop** at any time.
6. Continue the conversation after completion, or use the menu to start a **New chat**.

Keep the Side Panel open while a serial workflow is running.

## Known limitation

- **Microsoft Edge + Claude:** Edge may prevent the extension from running on `claude.ai`, leaving the Claude card at **Open** with “This extension is not allowed on this site” and no usable site-access control. ChatGPT, Gemini, and Grok are unaffected. The same build works in Google Chrome, which is the current workaround for Claude.
- **One tab per AI service:** The extension works with one tab of each service. If that tab is closed or leaves the service’s site, the extension moves to another open tab of the same service. That tab may show a different chat, and your next prompt then carries the earlier conversation into it. Keep a single tab per service, or check which chat is open before sending.

## Permissions and privacy

| Access | Why it is needed |
|---|---|
| `sidePanel` | Displays the entire control interface |
| `tabs` | Finds and focuses provider tabs and tracks their load, navigation, reload, and close state; other tabs' addresses are checked only to recognize provider tabs, and their content is never read |
| `scripting` | Re-injects only the extension's packaged content scripts when a provider tab predates an extension reload or its script was evicted, runs an empty script that only identifies a provider tab's current page, and registers the packaged Meta AI script when you activate it; no remote code is executed |
| `storage` | Stores interface settings, up to 30 local conversations, and an optional HackMD token on your device |
| Provider hosts | On `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, and `grok.com`, types prompts, sends them, and reads on-page responses for the selected workflow |
| `meta.ai`, `www.meta.ai` | Optional access when you activate experimental Meta AI |
| `api.hackmd.io` | Contacted only after you explicitly choose **Publish**, using your token to create a guest-readable note |

Prompts go directly to provider pages. There is **no Multi-AI Chat server, analytics, tracking, advertising, telemetry or model API key**. Only trusted extension contexts can read the optional HackMD token. Provider and HackMD privacy policies apply.

Follow-ups can include earlier messages you wrote. After a recipient change, a fresh or different tab, a reopened chat or a turn a provider missed, the panel tracks which providers still need earlier answers. If one does, all providers receiving that prompt can see the same excerpt, including other AIs’ answers. Replay is limited to 16 messages, 2,500 characters per message and 12,000 characters total. Workflows can also pass one provider’s answer to another. For sensitive topics, start a New chat before changing recipients.

New chat keeps the previous conversation in history. Select it and choose Delete to remove it. Chrome stores up to 30 chats locally. To stay within a 7,500,000-byte budget, the extension automatically drops older chats or trims the oldest messages if the newest chat alone is too large.

Read the complete [privacy policy](./store/PRIVACY.md).

## Development

```sh
npm run typecheck
npm run test
npm run build
npm run verify
npm audit
```

### Core Modules

- `src/background/service-worker.ts` Workflow orchestration, request isolation, cancellation and tab recovery
- `src/content/base.ts` Input verification, sending and response tracking
- `src/content/*.ts` Provider selectors and editor behavior
- `src/sidepanel/` React panel, local sessions, Markdown, themes and localization
- `src/shared/` Shared types, constants, recovery policies, errors and translations

Please run `npm run verify` before opening a pull request. For a provider-page breakage, [open an issue](https://github.com/TED-H-com/multi-ai-chat/issues) with the provider and browser version, but remove prompts, responses, account details, and tokens from screenshots or logs.

## Project and credits

- [Official website](https://ted-h-com.github.io/multi-ai-chat/)
- [GitHub Releases](https://github.com/TED-H-com/multi-ai-chat/releases)
- [Source and issue tracker](https://github.com/TED-H-com/multi-ai-chat)
- [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/)
- [MIT License](./LICENSE)

Sponsored by [AI-Sister.com](https://ai-sister.com). Created by Ted Huang ([TED@TED-H.com](mailto:TED@TED-H.com), [ted-h.com](https://ted-h.com)).

Special thanks to [@DaveTseng2019](https://github.com/DaveTseng2019) for substantial v0.2.x contributions: send and response reliability, connection recovery, localized error handling, dark mode, Side Panel UX, the transparent icon, and the project license.

## Provider Architecture Documentation

The [provider architecture guide](./docs/provider-architecture.md) covers provider setup, test environment variables and recovery after errors.
