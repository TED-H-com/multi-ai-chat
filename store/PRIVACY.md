# Privacy Policy: Multi-AI Chat (Chrome extension)

**Effective date:** 2026-12-23 · **Last updated:** 2026-12-23

Multi-AI Chat is a Chrome Side Panel extension that lets you send one prompt to the
ChatGPT, Claude, Gemini, and Grok tabs you are already signed into. The extension also
supports Meta AI as an experimental replacement, with exactly four providers active at once.
Meta can use an enabled guest composer when the site offers one. This policy explains
what it accesses and what it does **not** do.

## The short version

- **No developer server.** There is no Multi-AI Chat backend. Your prompts go directly to the
  provider pages you already use.
- **No analytics, no tracking, no ads, no telemetry.**
- **No model API keys**, and no account data is collected by the developer.
- The extension saves history locally. Prompts can include earlier messages and other providers’ answers.

## What the extension accesses

- **Prompt and response text on provider pages.** To run a workflow, the content script types
  your prompt into the provider's composer, sends it, and reads the on-page response so it can be
  shown in the Side Panel and passed to the next step. The panel assembles conversation context locally. In the
  Chrome Web Store disclosures, this is declared as both **Website content** and **Personal
  communications** because prompts and AI responses are chat messages.
- **Local storage.** Your settings, selected targets, up to 30 recent conversations
  with their provider chat links, workflow checkpoints, and an optional HackMD API
  token are stored with `chrome.storage.local` on your device. The HackMD token is confined to
  trusted extension pages so provider content scripts cannot read it. Short-lived markers for a
  running workflow are kept in `chrome.storage.session`, which stays in memory on your device.
- **Tab state.** The extension detects when a provider tab loads, navigates, reloads, or closes
  so it can show accurate connection status. It checks each tab's address only to recognize
  provider tabs, and never reads, messages, or injects scripts into other tabs.

## What is sent off your device, and only when you ask

- **Provider pages.** When you send a prompt, selected providers receive your task
  and instructions such as the response language. Follow-ups may include earlier
  user messages from the same conversation. After you change targets, open a
  fresh tab or reopen a conversation, or when a provider moves to another tab
  or misses a turn, the panel tracks which providers still need earlier
  answers. If one needs them, all recipients of that prompt can receive the
  same excerpt, including answers from other providers.
  Replay prioritizes your messages and includes up to 16 messages, up to 2,500
  characters of content each and 12,000 characters total including labels and
  separators. Older messages and parts of long messages may be omitted.
- **Workflow steps.** Separately, a workflow can send one provider's answer to
  another, for example for review. Each provider's privacy policy applies.
  **For sensitive topics, start a New chat before changing recipients.**
- **HackMD publishing (optional).** If, and only if, you click **Publish**, the current
  conversation is sent to HackMD using your own token to create a note. Published HackMD notes are
  guest-readable per HackMD's settings. If you never publish, nothing is sent to HackMD.

Nothing is ever sent to the developer.

## Data retention and control

- **New chat** keeps the previous conversation in history. To remove a local
  conversation, select it in history and choose **Delete**. **Use new tab**
  keeps the saved chat link until a new thread link is captured.
- The extension keeps up to 30 conversations. To meet a 7,500,000-byte storage
  target, it automatically drops older conversations. If the newest conversation
  alone is too large, it trims the oldest messages in that conversation, keeping
  at least the last two if present. Export important conversations first.
- You can clear the optional HackMD token in Settings.
- Removing the extension deletes its local storage.

## Data sharing

The developer never receives, sells, rents, or uses your data. Selected providers
can receive your prompt, conversation excerpts and answers from other providers
as described above. Only **Publish** sends the current conversation and your token
to HackMD. Deleting local history does not delete copies held by those services.

Use of information received from Google APIs adheres to the Chrome Web Store User Data Policy,
including its Limited Use requirements.

## Permissions, briefly

`sidePanel` (the UI), `tabs` (find/focus provider tabs and read connection status),
`scripting` (re-inject the extension's own bundled content scripts when needed, run an empty
script that only identifies a provider tab's current page, and register the bundled Meta AI
script when you activate Meta; never remote code), `storage` (local settings/conversations/token
and in-memory workflow markers), host access to the provider app domains
(`chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, and `grok.com`,
to automate their pages) and `api.hackmd.io` (only when you publish).
Access to `www.meta.ai` and `meta.ai` is optional, requested only when you activate Meta;
declining keeps Meta on standby. Meta authentication domains, Facebook, and Instagram do not
receive extension content scripts or additional host permissions. Normal browser login
navigation remains available.

## Changes

Material changes to this policy will be reflected by updating the effective date above.

## Contact

Ted Huang: [TED@TED-H.com](mailto:TED@TED-H.com) · [ted-h.com](https://ted-h.com)
