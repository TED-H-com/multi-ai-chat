# Integration sources

The browser extension lives in [TED-H-com/multi-ai-chat](https://github.com/TED-H-com/multi-ai-chat).
The default branch is `master`. The desktop application has its own repository.
This tree has no Git submodules, vendored chat engine or upstream merge remote.

## Signed-in web sessions

| Provider | Fresh chat | Compatibility boundary |
|---|---|---|
| ChatGPT | `https://chatgpt.com/` | Restore old chat.openai.com threads on chatgpt.com and drop their obsolete model query parameter. |
| Claude | `https://claude.ai/new` | Login uses /login. The adapter requires a recognizable send control. |
| Gemini | `https://gemini.google.com/app` | Verify multiline text after native insertion. |
| Grok | `https://grok.com/` | Check the new user message before accepting submission. |
| Meta AI | `https://www.meta.ai/` | Optional host permission and a dynamic content script. Off by default. |

Select a model on the provider site. The panel has no fixed model list.
[Provider configuration](./src/shared/constants.ts), [origin checks](./src/shared/providerUrl.ts)
and [manifest permissions](./public/manifest.json) must agree. Local tests
exercise provider page fixtures. They cannot guarantee access to an account
or continued compatibility with a live editor. The optional HackMD export
sends a note to `https://api.hackmd.io/v1/notes` only on explicit publication.

## Dependency and PR integration

Use `npm ci` with the committed [lockfile](./package-lock.json). The v0.5.4 source
build uses TypeScript 7.1.2 and ts-loader 10. The `typescript-legacy` alias
provides TypeScript 6.0.3 for test fixtures that call `transpileModule`.

| Reviewed PRs | Result in the source tree |
|---|---|
| #128–130 | webpack-cli 8.0.0, webpack 5.114.5 (supersedes #129), Google authentication action 3.1.0 pinned by commit |
| #104, #107–110 | webpack-cli 7.3.3, webpack 5.114.2, Tailwind and its PostCSS plugin 4.3.5, PostCSS 8.5.35 |
| #113, #121 | Pinned setup-node 7.2.0 and upload-pages-artifact 5.0.1 by commit |
| #116–118, #122 | Updated minifier and path dependencies. Copy the static panel HTML directly and remove the redundant generator including its cross-spawn dependency. |
| #105 | Regression coverage for cancellation with an incomplete scope |
| #106 | Bounded history and replay scans, incremental response updates and output checks against the regression benchmarks |

The [CI workflow](./.github/workflows/ci.yml) verifies the committed bundle
and exercises the four default providers in local Chromium. It builds the ZIP
and checks it against `store/multi-ai-chat-store-v<version>.zip.sha256` when
that file exists. The [Store workflow](./.github/workflows/chrome-web-store.yml)
also checks the archive before upload and requires version confirmation before
submission. See the [publishing procedure](./store/PUBLISHING-RECOVERY.md). The
[Pages workflow](./.github/workflows/pages.yml) publishes the static `site/`
directory on relevant pushes to `master`. After merging, a maintainer can
also dispatch it with `gh workflow run pages.yml --ref master`.

## Measurement notes

The README compares the runtime at `8a3da45` with `2c4cfd2` on Node.js 24.22.1.
For each case, compare the outputs for deep equality, warm up four times,
then alternate which revision runs first in nine timed pairs. Each value
is the median for a whole batch. The timings exclude network and model time.

| Case | Data per call | Calls per batch |
|---|---|---:|
| Storage sizing | 30 conversations, one 500,000-character ASCII message each | 1 |
| Replay | 1,000 messages with alternating user and assistant roles | 1,000 |
| Streaming | Replace the last partial reply among 1,000 rows | 5,000 |
| Unchanged history | Compare 1,000 unchanged message objects with shared references | 100 |

`npm run benchmark` checks three regression budgets in the current checkout.
The side panel loads React separately so Chrome can cache it independently.
The production scripts total 338,497 bytes (120,590 for the application and
217,907 for React). The combined script at `8a3da45` was 331,551 bytes.

## ChatGPT label monitoring

The [weekly check](.github/workflows/chatgpt-labels.yml) runs on Tuesdays at 09:37 UTC. Run it manually in Actions or with `python3 -I scripts/check-chatgpt-labels.py`. The script reads public startup files and translation catalogs as data in a temporary directory. It compares the messages and locale coverage, ignoring unrelated build and filename changes. It neither executes downloaded JavaScript nor updates the repository. A blocked request or an unrecognized build fails the check separately from a label difference.

Build `a74de5bc` still provides 65 translations for the old placeholder Stop tooltip, but the public startup scripts no longer define its English default. The check tracks the translations and would report a returning default. The active Stop control still requires its own English label.

For a changed label, verify its meaning against the corresponding composer or profile action. Regenerate the fixture with [the extraction script](scripts/chatgpt-catalog-fixture.py), update the matching list in [chatgptDom.ts](src/content/chatgptDom.ts) and run the catalog tests and Chromium composer check. Check that idle, voice and dictation controls still cannot be mistaken for a reply action.
