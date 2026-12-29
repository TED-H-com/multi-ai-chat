# Multi-AI Chat v0.5.4

2026-12-29

This maintenance release updates the ChatGPT label check and the extension build. No changes to permissions, chat storage or provider selection are required.

## ChatGPT compatibility

ChatGPT's public startup scripts no longer include the English Stop tooltip for the old placeholder composer. The weekly check now records that absence and still compares the translations in all 65 catalogs, including three distinct labels used by older tabs. A missing English label for the active Stop control still fails the check.

The check runs on GitHub Actions. It reads public assets without using a browser profile or sending chats. Signed-in provider sessions were not tested.

## Build and verification

- Updated webpack-cli to 8.0.0 and webpack to 5.114.5. The two side panel scripts now total 338,497 bytes, down from 339,758. The ZIP is 207,328 bytes, down from 207,844.
- Updated Oxlint and rimraf. The Store workflow pins Google authentication 3.1.0 by commit. Store submission and review are separate from this GitHub release.
- The release checks cover the catalog change, production builds on Node.js 22.18.0 and 24.22.1, and Chromium tests on simulated provider pages.

## Manual installation

[Download the ZIP and SHA-256 file](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4). Back up your chats first. When updating an unpacked copy, replace the contents of the existing folder and reload the extension in Chrome to keep its ID and local history.

```text
108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637  multi-ai-chat-store-v0.5.4.zip
```
