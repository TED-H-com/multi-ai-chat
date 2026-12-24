# Multi-AI Chat v0.5.3

2026-12-24

[Download the ZIP and SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.3).
Back up your chats first. For an unpacked update, replace the contents of the existing folder and reload the extension in Chrome to keep its ID and local history.

```text
e5ffcd99a46ec418228ac2862c4ebefe09a36711f4ee04d61facbe9cd8b785e2  multi-ai-chat-store-v0.5.3.zip
```

## Cancelling a reply

- Gemini sometimes reuses the Send button for Stop. The extension now recognizes the Stop class and the dedicated Stop test ID in the composer, excludes Stop from sending and waits through the button's cooldown. It also recognizes response-specific labels in Japanese, Korean, German, Portuguese and Traditional Chinese. Dictation controls are separate.
- Claude now recognizes additional response-specific labels inside a composer, including Japanese, Korean and German examples. The labels are compatibility fallbacks tested on simulated pages. The current signed-in wording has not been confirmed.
- Grok already recognizes both Stop test IDs. No provider permissions changed. Meta AI remains experimental and off by default.

## ChatGPT reply tracking

The latest assistant Markdown can signal that text is still arriving even while the composer shows Send or is busy uploading a file. When that marker is present, a pause longer than three seconds no longer ends the reply. We also updated the Serbian Queue label and kept the previous spelling for open tabs.

A weekly read-only [catalog check](../.github/workflows/chatgpt-labels.yml) compares 14 messages in English and 65 public translation catalogs. It runs outside the extension and never sends chats or uses a provider account.

## Verification and limits

Chromium checks the packaged extension on local provider pages. The new cancellation suite covers translated buttons, both Gemini structures, unrelated controls and a temporary cooldown. ChatGPT coverage includes a reply that pauses without a visible Stop button. No signed-in sessions were tested.

When a page exposes no progress signal at all, a pause can still look like completion. Cancelling can stop generation only if the provider makes a usable Stop control available within ten seconds. See the [earlier limitations](RELEASE-v0.5.2.md) for details.

The Chrome Web Store updates separately after review. GitHub builds can be installed manually.
