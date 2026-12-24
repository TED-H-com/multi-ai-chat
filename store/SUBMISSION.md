# Chrome Web Store: submission pack

Submission material for **Multi-AI Chat v0.5.3**. Source and both manifests are 0.5.3. [GitHub Release v0.5.3](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.3) provides `multi-ai-chat-store-v0.5.3.zip` and its checksum. See the [release notes](RELEASE-v0.5.3.md) for changes, validation and known limits.

The public Chrome Web Store listing was last verified as **v0.3.0** on 2026-11-06 (last listing update: 2026-09-23). Versions 0.4.0 and 0.4.1 were released on GitHub only, because Google Cloud authentication failed before any upload. The publishing identity was rebuilt on 2026-12-23 and now passes authentication. The service account still has to be linked once in the Developer Dashboard, so v0.5.0 through v0.5.2 were released on GitHub only as well. See [publishing recovery](PUBLISHING-RECOVERY.md) for that step and for the commands that check access and submit v0.5.3.

Required permissions and optional Meta AI access are unchanged from v0.3.0. Meta AI remains experimental and off by default; authenticated Meta send and receive remains unverified. Activating Meta requests optional access, and declining leaves it on standby. Its packaged content script is registered dynamically after access is granted.

Copy each listing block into the matching field when editing the listing. Items marked **[you]** require the publishing Google account.

---

## 0. Before you upload: action items **[you]**

1. **Register a developer account** at https://chrome.google.com/webstore/devconsole, one-time **US$5** fee (Google account + card). New accounts may need identity verification (can take a few days), and the publishing Google account must have **2-Step Verification** enabled.
2. **Privacy policy.** Use the public repository copy at `https://github.com/TED-H-com/multi-ai-chat/blob/master/store/PRIVACY.md` (or mirror it on the developer's own domain). A privacy-policy URL is **required** because the extension reads page content.
3. **Upload the package** `multi-ai-chat-store-v0.5.3.zip` (see §6), or link the service account and run the submission workflow. Avoid creating a second submission while one is pending.
4. **Add the screenshot and small promo tile** from `store/` (see §5).
5. Fill the fields below, complete the **Privacy practices** tab (§4), then **Submit for review**.

---

## 1. Store listing

| Field | Value |
|---|---|
| **Item name** | `Multi-AI Chat` |
| **Summary** (≤132 chars) | `Run reliable multi-AI workflows across ChatGPT, Claude, Gemini, and Grok from one side panel.` |
| **Category** | `Productivity` (Workflow & Planning) |
| **Language** | English (listing can be localized later to zh-TW / ja / de / ko) |

### Detailed description

```
Multi-AI Chat turns the ChatGPT, Claude, Gemini, and Grok tabs you already use into one
multi-AI workflow, right inside Chrome's Side Panel. There are no model API keys and no
separate chat backend. You can replace one provider with experimental Meta AI, which is off by default.

WORKFLOWS
• Free sends in parallel to selected providers that are Ready. It skips the rest and needs at least one ready selection.
• Debate: Pro → Con → Judge → Synthesis.
• Consult: two independent answers → review → final answer.
• Coding: an eight-step plan/review/implement/test/accept pass.
• Roundtable: five rounds of structured debate that converge on an answer.

WHY IT'S RELIABLE
• All five providers need an enabled Send button. The extension skips buttons clearly tied to another editor, allows shared layouts, clicks once and checks for confirmation. Only in Claude, if the Send button is not recognized, it presses Enter once instead. Nothing is sent twice.
• Each request has an ID to match late replies to the correct step.
• Stop cancels pending requests and asks provider pages to stop generating.
• Roundtable lets you skip a contribution or cancel. Retry uses a new request ID and is disabled if the send succeeded or is uncertain. Automatic recovery allows at most two attempts per turn, including the first, even across service-worker restarts.
• Ready reflects signals on the page. Grok can show Ready from generation controls alone. Meta AI can show Ready with an enabled guest composer. You may still need to sign in.
• Save drafts before reopening a chat. The provider can redirect a tab from the saved link. Even if you see Ready, check which chat opened. If the panel can’t record or complete a switch, Send stays disabled until you retry successfully. A saved pending switch still blocks Send after reopening.

ALSO
• New chat keeps the previous conversation in history. Select it and choose Delete to remove it. Chrome stores up to 30 chats locally. To stay within a 7,500,000-byte budget, the extension automatically drops older chats or trims the oldest messages if the newest chat alone is too large.
• “Use new tab” leaves the draft in place and keeps the link until a new thread URL is captured. After confirmed submission, the saved link follows the thread URL even if the reply fails. A partial reply or error alone saves no link.
• Use one panel at a time. If you edit in two panels, the last save wins.
• Responses render as safe Markdown.
• Five UI languages: English, Traditional Chinese, Japanese, German, Korean.
• Optional one-click publish of a conversation to HackMD (using your own token).

PRIVACY
Follow-ups can include earlier messages you wrote. After a recipient change, a fresh or different tab, a reopened chat or a turn a provider missed, the panel tracks which providers still need earlier answers. If one does, all providers receiving that prompt can see the same excerpt, including other AIs’ answers. Replay is limited to 16 messages, 2,500 characters per message and 12,000 characters total. Workflows can also pass one provider’s answer to another. For sensitive topics, start a New chat before changing recipients.
Prompts go directly to provider pages. Settings, history and your optional HackMD token are stored locally. Only Publish sends the current conversation and token to HackMD. There is no developer server, analytics or model API key.

NOTE
This extension automates third-party web interfaces. A provider redesign can temporarily break
selectors, and automated use may be governed by each provider's terms. Use accounts and content
you are authorized to use. Known issue: on Microsoft Edge, Claude may not connect because the
browser can block the extension on claude.ai; use Google Chrome for Claude.
```

---

## 2. Single purpose

```
Multi-AI Chat provides one Chrome Side Panel that sends a single prompt to the user's
already-signed-in ChatGPT, Claude, Gemini, and Grok tabs and orchestrates multi-step
comparison workflows (free, debate, consult, coding, roundtable) across them.
```

---

## 3. Permission justifications

Paste each into the matching "reason" box on the **Privacy practices** tab.

| Permission | Justification |
|---|---|
| `sidePanel` | Renders the extension's entire UI (mode selection, connection status, transcript, input) in Chrome's Side Panel. |
| `tabs` | Locates and focuses the user's existing ChatGPT/Claude/Gemini/Grok tabs and detects when a provider tab loads, navigates, reloads, or closes, so the panel shows accurate connection status. Not used to read tab contents. |
| `scripting` | Re-injects the extension's own bundled content script into a provider tab when that tab predates the extension load or its content script was evicted (e.g. after the service worker restarts). No remote or dynamically fetched code is ever executed. |
| `storage` | Saves the user's own data locally: UI language, up to 30 recent conversations, and the optional HackMD token. Nothing is sent to the developer. |
| **Host access** to `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `grok.com` | The content script must run on these provider pages to type the prompt into the composer, press send, and read back the on-page response so it can be shown in the Side Panel and passed to the next workflow step. These are the required hosts. Optional access to meta.ai is a separate row. |
| Host access to `api.hackmd.io` | Contacted only when the user explicitly clicks Publish, to create a HackMD note from the current conversation using the user's own token. Never contacted otherwise. |
| Optional host access to `https://www.meta.ai/*` and `https://meta.ai/*` | Requested only when the user activates experimental Meta AI. If the user declines, Meta stays on standby. The packaged `content/meta.js` is registered dynamically after the grant; it is not a static content script and not a required install-time host permission. |
| **Remote code** | **No.** All code is packaged in the extension; nothing is fetched and executed at runtime. |

The optional meta.ai row above is part of the live **v0.3.0** listing. Authenticated Meta send and receive has not been exercised on a real signed-in page. That caveat is for user reports. Publishing this package did not depend on that exercise. The reference remains [the Meta AI smoke checklist](./META-AI-SMOKE.md).

---

## 4. Privacy practices: data collection

Declare the following data types and reasons; leave every other type unchecked.

| Data type | Collected? | What / why |
|---|---|---|
| **Website content** | Yes | The extension reads prompts and answers to display the transcript and run workflows. A new target or fresh tab may receive earlier user messages and AI answers. Later steps can send one provider's answer to another. Only Publish sends the current conversation to HackMD. The developer receives nothing. |
| **Personal communications** | Yes | Chat history is stored locally. Selected providers can receive prompts, earlier messages and other providers' answers after a target or tab change or during a workflow. Replay covers up to 16 messages, 2,500 characters each and 12,000 total. For sensitive topics, start a New chat before changing recipients. Only Publish sends the conversation to HackMD. Nothing goes to the developer. |
| **Authentication information** | Yes | The optional HackMD API token the user pastes in Settings, stored locally and sent only to HackMD when publishing. |
| PII, health, financial, location, web history, user activity | No | Not collected. |

**Three required certifications (all true):**
- ☑ I do not sell or transfer user data to third parties outside the approved use cases.
- ☑ I do not use or transfer user data for purposes unrelated to the item's single purpose.
- ☑ I do not use or transfer user data to determine creditworthiness or for lending.

**Privacy policy URL:** `https://github.com/TED-H-com/multi-ai-chat/blob/master/store/PRIVACY.md`

---

## 5. Screenshots

- Chrome Web Store requires **1280×800** or **640×400** (≥1 screenshot; up to 5).
- `store/screenshot-1280x800.png` is a full-bleed 1280×800 crop of the repo's real browser capture, with the Side Panel and provider tabs in action. It has square canvas edges and no padding.
- `store/promo-small-440x280.png` is the required **440×280 small promo tile**. It uses the extension's neutral four-circle mark, fills the complete frame, and contains no text or third-party provider logos.
- Regenerate both listing images with `npm run assets:store` after changing the source screenshot, icon, or brand treatment.

---

## 6. Build the upload package

The store wants a zip whose **root** contains `manifest.json`. Since `dist/` is the built,
load-unpacked extension, zip its contents:

```powershell
# from the repo root
Compress-Archive -Path dist\* -DestinationPath store\multi-ai-chat-store-v0.5.3.zip -Force
```

```sh
# or with the zip CLI
(cd dist && zip -r ../store/multi-ai-chat-store-v0.5.3.zip .)
```

This filename is the v0.5.3 release asset. Its published SHA-256 is `e5ffcd99a46ec418228ac2862c4ebefe09a36711f4ee04d61facbe9cd8b785e2`, which identifies the **GitHub Release** ZIP that users download and verify.

The Chrome Web Store workflow and GitHub release use the same deterministic packaging script, which sorts file names and normalizes ZIP timestamps and permissions:

```sh
python3 scripts/package-extension.py
```

Repeated packaging of the same build produces the same ZIP and checksum. The script writes both files in `store/`; the workflows use `--output` to put them in a temporary directory. CI builds the archive on every run and fails when it differs from the committed checksum. The script refuses to replace an existing checksum with a different one unless you pass `--overwrite-checksum`, which is meant only for preparing a new release. The manual ZIP commands above remain usable, but their metadata may produce a different checksum. Compare extracted file contents when checking a manually created archive.

Always run `npm run verify` first so `dist/` reflects the current source.

### Automated updates

Maintainers can run the **Chrome Web Store** workflow from GitHub Actions on
`master`. Choose one of four modes; for every mode except `status-only`, enter the
exact `public/manifest.json` version:

- `status-only` makes a read-only API request to verify authentication and item access;
- `upload-only` uploads the package but does not submit it for review;
- `staged` submits it for review and holds an approved revision for a later manual release;
- `automatic` submits it for review and publishes it automatically after approval.

If the item has a policy warning or is taken down, the workflow permits only
`status-only` and `upload-only`, so a remediation package can be uploaded without
accidentally submitting it.

The workflow checks authentication and publisher access before installing or
building, verifies the source and committed `dist/`, compares the built archive
with the committed release checksum, then refreshes its short-lived Google Cloud
credentials through Workload Identity Federation before upload. It rechecks store
status before uploading. `staged` and `automatic` submit only after the upload
response confirms the expected version, and the run reports a successful
submission only when the API returns a recognized accepted state. The shell
client needs Bash 3.2 or later, curl and jq. See
[publishing recovery](PUBLISHING-RECOVERY.md) for failed or unconfirmed requests.
The `chrome-web-store` GitHub Environment must define these variables:

| Variable | Value |
|---|---|
| `GCP_PROJECT_ID` | `multi-ai-chat-cws-261222` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/308170900248/locations/global/workloadIdentityPools/github-actions/providers/multi-ai-chat` |
| `GCP_SERVICE_ACCOUNT` | `multi-ai-chat-cws-publisher@multi-ai-chat-cws-261222.iam.gserviceaccount.com` |
| `CWS_PUBLISHER_ID` | `12888b87-afac-40bd-877d-8fb7de1cdf1f` |
| `CWS_EXTENSION_ID` | `nomhpmmhkmolkmpkjfeainjoifkipdah` |

The service account must also be registered under **Account** in the Chrome Web
Store Developer Dashboard. Keep the environment limited to the `master` branch and
use required reviewers when the repository plan supports them.

The Google Workload Identity provider must likewise restrict tokens to the immutable
repository and owner IDs, `refs/heads/master`, this workflow's `workflow_ref`, the
`workflow_dispatch` event, and the `chrome-web-store` environment. The service
account has publisher-wide access, so a repository-wide provider condition is not a
substitute for these checks.

---

## 7. Localized listings (zh-TW / ja / de / ko)

The Web Store lets you add a localized **Summary** and **Detailed description** per language
(same screenshots). The item name stays `Multi-AI Chat` in every locale. Permission
justifications and the privacy tab are single (English) and are not localized.

### 繁體中文 (zh-TW)

**Summary (≤132):** `用一個 Side Panel，跨 ChatGPT、Claude、Gemini、Grok 執行可靠的多 AI workflow。`

```
Multi-AI Chat 可從 Chrome 側邊面板直接操作你已登入的 ChatGPT、Claude、Gemini 和 Grok 分頁。不需要模型 API 金鑰，也沒有額外的對話伺服器。你可以用實驗性的 Meta AI 取代其中一家，預設不啟用。

模式
• 自由分送會同時傳給已勾選且就緒的 AI，略過尚未就緒的對象。至少要有一家就緒才能送出。
• 四方辯證：正方 → 反方 → 判官 → 綜合。
• 多方諮詢：兩份獨立回答 → 審查 → 最終答案。
• Coding：規格、審查、實作、測試、驗收共八步。
• 道理辯證：四家 AI 五輪辯證，逐步收斂。

為什麼可靠
• 五家 AI 都需要可用的傳送按鈕。擴充功能會略過明確屬於其他輸入框的按鈕，但允許多個輸入框共用同一區塊。只按一次按鈕，再確認是否送出。只有在 Claude 中認不出傳送按鈕時，才會改按一次 Enter；任何情況都不會重複送出。
• 每筆請求都有專屬 ID，方便將晚到的回答對應到正確的步驟。
• 按「停止」會取消等待中的請求，並要求各 AI 網頁停止生成。
• 道理辯證可略過這一棒或取消流程。重試會使用新的請求 ID。已送出或無法確認是否送出時，重試按鈕會停用。自動復原每個步驟最多嘗試兩次，包含第一次。即使背景服務程式重新啟動，次數也不會歸零。
• 「就緒」是根據網頁狀態判斷的。Grok 只要出現生成控制項就可能顯示就緒。Meta AI 的訪客輸入框可用時也能顯示就緒。送出時仍可能需要登入。
• 重新開啟對話前請先儲存草稿。已連結的分頁會開啟儲存的網址，服務可能會重新導向。即使顯示「就緒」，也請確認是否開啟了原本的對話。如果無法切換對話或儲存切換狀態，必須重試成功才能「送出」。如果面板已記下未完成的切換，重新開啟面板後仍須重試。

還有
• 開啟「新對話」後，上一段對話仍會保留在記錄中。若要移除，請選取該對話並按「刪除」。本機最多保留 30 筆對話。超過 7,500,000 位元組的儲存預算時，擴充功能會自動移除較舊的對話。若最新一筆就超出預算，會從最早的訊息開始刪減。
• 「改用新分頁」會保留原分頁的草稿，取得新對話的網址前也會保留原連結。確認送出後，即使回答途中發生錯誤，仍會更新對話連結。若只有回答片段或錯誤訊息，無法確認是否送出，就不會儲存新連結。
• 請一次只用一個面板。同時編輯時，以最後儲存的內容為準。
• 回應用安全的 Markdown 呈現。
• 五種 UI 語言：English、繁體中文、日本語、Deutsch、한국어。
• 可選的一鍵發佈：用你自己的 token 把對話發到 HackMD。

隱私
追問時，系統可能會附上你先前的訊息。更換傳送對象、改用新分頁或重新開啟對話後，面板會分別記錄哪些 AI 還需要先前的回答。只要其中一家需要，這次收到提問的所有 AI 都可能收到同一份摘錄，包含其他 AI 的回答。最多會引用 16 則訊息，每則最多 2,500 字，合計最多 12,000 字。工作流程也會將一家 AI 的回答交給另一家。討論敏感內容時，請先開啟「新對話」再更換傳送對象。
提示詞直接送到各 AI 網頁。設定、對話記錄和選填的 HackMD 權杖都存在本機。只有按「發佈」才會將目前的對話和權杖送到 HackMD。沒有開發者伺服器或分析追蹤，也不需要模型 API 金鑰。

說明
本外掛會自動操作第三方網頁；provider 改版可能暫時使 selector 失效，自動化也可能受各服務條款約束，請只使用你有權使用的帳號與內容。已知問題：在 Microsoft Edge 上，Claude 可能因瀏覽器封鎖外掛在 claude.ai 執行而無法連線，請改用 Google Chrome。
```

### 日本語 (ja)

**Summary (≤132):** `1つの Side Panel から ChatGPT・Claude・Gemini・Grok をまたぐ安定した複数AI workflow を実行。`

```
Multi-AI Chat は Chrome のサイドパネルから、ログイン済みの ChatGPT、Claude、Gemini、Grok のタブを直接操作します。モデルの API キーや専用サーバーは不要です。1つを試験提供中の Meta AI に切り替えられます。初期設定では無効です。

モード
• 自由送信では選択した AI のうち、準備完了の AI にだけ同時に送信します。準備中の AI はスキップし、1つも準備できていなければ送信できません。
• 四者討論：賛成 → 反対 → 判定 → 統合。
• 多角相談：独立回答2件 → Review → 最終回答。
• Coding：仕様・Review・実装・Test・修正・受入の8ステップ。
• 円卓討論：4つの AI が5ラウンドで議論し収束。

信頼性
• どの AI でも有効な送信ボタンが必要です。別の入力欄専用のボタンは除外しますが、複数の入力欄が同じ枠内にあっても送信できます。ボタンを1回押して送信を確認します。Claude だけは、送信ボタンを特定できないときに代わりに Enter を1回押します。二重に送信することはありません。
• リクエストごとに ID を付け、遅れて届いた回答を元の手順に対応付けます。
• 「停止」で応答待ちを解除し、各 AI のページに生成の停止を求めます。
• 円卓討論では発言をスキップするか、処理を中止できます。再試行には新しいリクエスト ID を使います。送信済みの場合や送信結果が不明な場合、再試行は無効です。自動復旧の試行は、各ステップで初回を含めて最大2回です。サービスワーカーが再起動しても回数は引き継がれます。
• 「準備完了」はページの状態から判断します。Grok は生成中の操作ボタンだけで、Meta AI はゲスト用の入力欄が使えれば準備完了になることがあります。送信時にログインを求められる場合があります。
• 会話を開き直す前に下書きを保存してください。各タブで保存済みのリンクを開きますが、転送される場合があります。「準備完了」でも元の会話が開いたか確認してください。会話の切り替えやその記録に失敗したら、再試行が成功するまで「送信」は使えません。未完了の切り替えが記録されている場合は、パネルを開き直しても再試行が必要です。

その他
• 「新しい会話」を始めても、前の会話は履歴に残ります。消すには会話を選んで「削除」を押します。端末に保存する会話は最大30件です。保存容量の目安は7,500,000バイトで、超えると古い会話から自動的に削除します。最新の会話だけで超える場合は、その中の古いメッセージから削ります。
• 「新しいタブを使う」では元の下書きが残り、新しい会話の URL を取得するまで元のリンクも残ります。送信を確認すると、回答がエラーで終わっても会話の URL に合わせてリンクを更新します。送信を確認できず、回答の一部やエラーしか届かない場合は保存しません。
• 同時に編集すると最後の保存が優先されるため、パネルは一度に1つだけ使ってください。
• 応答は安全な Markdown で表示。
• 5言語UI：English、繁體中文、日本語、Deutsch、한국어。
• 任意のワンクリック公開：自分のトークンで会話を HackMD に投稿。

プライバシー
追加の質問には、以前のあなたのメッセージが含まれることがあります。送信先を変えたり、新しいタブを使ったり、会話を開き直したりすると、パネルは過去の回答が必要かどうかを AI ごとに記録します。1つでも必要な場合は、その質問の送信先すべてに他の AI の回答を含む同じ抜粋が届くことがあります。履歴の引用は最大16件、1件あたり2,500文字、合計12,000文字までです。ワークフローでは、ある AI の回答を別の AI に渡すこともあります。機密情報を扱う場合は、送信先を変える前に「新しい会話」を始めてください。
質問は各 AI のページに直接送信します。設定、履歴、任意の HackMD トークンは端末に保存します。「公開」を選んだ場合だけ、今の会話とトークンを HackMD に送信します。開発者のサーバーやアクセス解析はなく、モデルの API キーも不要です。

注意
本拡張は第三者のWeb UIを自動操作します。provider の変更で selector が一時的に壊れることがあり、自動化は各サービスの規約の対象となる場合があります。利用権限のあるアカウントとコンテンツのみ使用してください。既知の問題：Microsoft Edge では、ブラウザが claude.ai 上での拡張機能実行をブロックするため Claude に接続できないことがあります。Google Chrome をご利用ください。
```

### Deutsch (de)

**Summary (≤132):** `Zuverlässige Multi-KI-Workflows über ChatGPT, Claude, Gemini und Grok, aus einem Side Panel.`

```
Multi-AI Chat steuert deine angemeldeten Tabs für ChatGPT, Claude, Gemini und Grok direkt im Chrome-Seitenbereich. Du brauchst weder Modell-API-Schlüssel noch einen separaten Chatserver. Du kannst einen Anbieter durch das experimentelle Meta AI ersetzen. Es ist standardmäßig deaktiviert.

Modi
• Frei sendet parallel an ausgewählte, bereite Anbieter und überspringt die übrigen. Mindestens einer muss bereit sein.
• Debatte: Pro → Contra → Urteil → Synthese.
• Beratung: zwei unabhängige Antworten → Prüfung → Ergebnis.
• Coding: acht Schritte (Spezifikation, Reviews, Umsetzung, Tests, Abnahme).
• Rundtisch: vier KIs debattieren in fünf Runden bis zur Konvergenz.

Warum zuverlässig
• Alle fünf Dienste brauchen eine aktive Sendetaste. Auch in einem gemeinsamen Bereich überspringt die Erweiterung Tasten, die eindeutig zu einem anderen Eingabefeld gehören. Sie klickt einmal und prüft den Versand. Nur bei Claude drückt sie stattdessen einmal Enter, wenn sie die Sendetaste nicht erkennt. Doppelt gesendet wird nie.
• Eine eigene ID pro Anfrage ordnet verspätete Antworten dem richtigen Schritt zu.
• „Stopp“ beendet das Warten auf Antworten und fordert die Anbieter auf, die Ausgabe zu stoppen.
• Am Rundtisch kannst du Beiträge überspringen oder abbrechen. „Erneut versuchen“ nutzt eine neue ID und ist bei bestätigtem oder unklarem Versand gesperrt. Die automatische Wiederherstellung erlaubt höchstens zwei Versuche pro Beitrag. Der erste zählt mit, auch nach einem Neustart des Service Workers.
• „Bereit“ hängt von der Seite ab. Bei Grok können schon Bedienelemente für die laufende Antwort genügen, bei Meta AI ein aktives Eingabefeld für Gäste. Beim Senden kann eine Anmeldung nötig sein.
• Sichere Entwürfe vor dem Chatwechsel. Die Tabs öffnen die gespeicherten Links. Prüfe nach einer Weiterleitung auch bei „Bereit“, welcher Chat offen ist. Scheitert der Wechsel oder das Speichern, bleibt „Senden“ bis zum erfolgreichen Neuversuch gesperrt. Ein als offen gespeicherter Wechsel blockiert „Senden“ auch nach erneutem Öffnen des Panels.

Außerdem
• „Neuer Chat“ behält den bisherigen Chat. Zum Entfernen wähle ihn aus und klicke auf „Löschen“. Lokal bleiben bis zu 30 Chats. Bei mehr als 7.500.000 Byte entfallen ältere Chats. Ist der neueste allein zu groß, entfallen seine ältesten Nachrichten.
• „Neuer Tab“ behält den Entwurf und den Link zum bisherigen Chat, bis eine neue Chat-URL vorliegt. Nach bestätigtem Versand folgt der Link der Chat-URL auch bei Fehlern. Eine Teilantwort oder ein Fehler allein genügt nicht.
• Nutze nur ein Panel. Bei parallelen Änderungen zählt der letzte Speicherstand.
• Antworten werden als sicheres Markdown dargestellt.
• Fünf UI-Sprachen: English, 繁體中文, 日本語, Deutsch, 한국어.
• Optionale Ein-Klick-Veröffentlichung eines Gesprächs auf HackMD (mit deinem eigenen Token).

Datenschutz
Rückfragen können frühere Nachrichten von dir enthalten. Nach Empfängerwechsel, neuem Tab oder erneutem Öffnen merkt sich das Panel für jeden Anbieter, ob er frühere Antworten braucht. Dann können alle Empfänger denselben Auszug mit KI-Antworten erhalten (maximal 16 Nachrichten, je 2.500 Zeichen, insgesamt 12.000 Zeichen). Workflows können Antworten an andere Anbieter weitergeben. Bei sensiblen Themen vor dem Wechsel „Neuer Chat“ wählen.
Prompts gehen direkt an die Seiten der Anbieter. Einstellungen, Verlauf und optionaler HackMD-Token liegen lokal im Browser. Nur „Veröffentlichen“ sendet den aktuellen Chat und das Token an HackMD. Es gibt keinen Entwicklerserver, keine Nutzungsanalyse und keine Modell-API-Schlüssel.

Hinweis
Diese Erweiterung automatisiert Weboberflächen Dritter; Provider-Änderungen können Selektoren vorübergehend beschädigen, und automatisierte Nutzung kann den jeweiligen Bedingungen unterliegen. Verwende nur berechtigte Konten und Inhalte. Bekanntes Problem: Unter Microsoft Edge verbindet sich Claude möglicherweise nicht, weil der Browser die Erweiterung auf claude.ai blockieren kann; nutze dafür Google Chrome.
```

### 한국어 (ko)

**Summary (≤132):** `하나의 Side Panel에서 ChatGPT, Claude, Gemini, Grok을 아우르는 안정적인 다중 AI workflow.`

```
Multi-AI Chat는 Chrome 측면 패널에서 로그인한 ChatGPT, Claude, Gemini, Grok 탭을 직접 제어합니다. 모델 API 키나 별도 대화 서버가 필요 없습니다. 한 곳을 실험 기능인 Meta AI로 바꿀 수 있습니다. 기본 설정에서는 꺼져 있습니다.

모드
• 자유 전송은 선택한 AI 중 준비된 곳에만 동시에 전송하고 나머지는 건너뜁니다. 하나 이상 준비돼야 전송할 수 있습니다.
• 사자 토론: 찬성 → 반대 → 판정 → 종합.
• 다자 자문: 독립 답변 2개 → 검토 → 최종 답변.
• Coding: 명세, 검토, 구현, 테스트, 인수의 8단계.
• 원탁 토론: 4개 AI가 5라운드로 토론하며 수렴.

안정성
• 다섯 AI 모두 활성화된 전송 버튼이 필요합니다. 다른 입력란 전용 버튼은 건너뛰지만 여러 입력란이 한 영역에 있어도 전송할 수 있습니다. 버튼을 한 번 누른 뒤 전송 여부를 확인합니다. 전송 버튼을 찾지 못하면 Claude에서만 대신 Enter 키를 한 번 누릅니다. 두 번 전송하는 일은 없습니다.
• 요청마다 ID를 부여해 늦게 도착한 답변도 해당 단계에 연결합니다.
• 중지를 누르면 응답 대기를 취소하고 각 AI 페이지에 생성을 멈추도록 요청합니다.
• 원탁 토론에서 이번 발언을 건너뛰거나 취소할 수 있습니다. 다시 시도할 때는 새 요청 ID를 사용합니다. 이미 전송했거나 전송 여부가 불확실하면 다시 시도 버튼이 비활성화됩니다. 자동 복구 시 단계별 시도 횟수는 첫 시도를 포함해 최대 두 번입니다. 서비스 워커가 다시 시작돼도 횟수는 유지됩니다.
• ‘준비됨’은 페이지 상태를 기준으로 표시됩니다. Grok은 답변 생성 제어 버튼만 보여도, Meta AI는 게스트 입력란을 사용할 수 있어도 준비됨으로 표시될 수 있습니다. 전송 시 로그인이 필요할 수 있습니다.
• 대화를 다시 열기 전에 초안을 저장하세요. 연결된 탭에서 저장된 링크를 열어도 다른 페이지로 이동할 수 있습니다. ‘준비됨’이 표시돼도 원래 대화가 열렸는지 확인하세요. 대화 전환이나 전환 상태 저장에 실패하면 다시 시도해 성공할 때까지 ‘전송’이 비활성화됩니다. 미완료 상태가 저장됐다면 패널을 다시 열어도 재시도해야 합니다.

그 외
• ‘새 대화’를 시작해도 이전 대화는 기록에 남습니다. 지우려면 대화를 선택하고 ‘삭제’를 누르세요. 기기에 최대 30개 대화를 저장합니다. 저장 기준인 7,500,000바이트를 넘으면 오래된 대화부터 자동으로 삭제합니다. 최신 대화 하나만으로 기준을 넘으면 그 대화에서 가장 오래된 메시지부터 줄입니다.
• ‘새 탭 사용’은 기존 탭에 초안을 남기고 새 대화 주소를 확인할 때까지 기존 링크를 유지합니다. 전송이 확인되면 답변 도중 오류가 나도 대화 주소에 맞춰 링크를 갱신합니다. 전송 확인 없이 답변 일부나 오류만 받으면 링크를 저장하지 않습니다.
• 두 패널에서 동시에 편집하면 마지막에 저장한 내용이 남습니다. 한 번에 패널 하나만 사용하세요.
• 응답은 안전한 Markdown으로 표시.
• 5개 언어 UI: English, 繁體中文, 日本語, Deutsch, 한국어.
• 선택적 원클릭 게시: 본인 토큰으로 대화를 HackMD에 게시.

개인정보
추가 질문에는 이전에 작성한 메시지가 포함될 수 있습니다. 전송 대상을 바꾸거나 새 탭을 사용하거나 대화를 다시 열면 패널은 이전 답변이 필요한 AI를 개별적으로 기록합니다. 한 곳이라도 필요하면 이번 질문을 받는 모든 AI에 다른 AI의 답변이 담긴 같은 발췌문이 전달될 수 있습니다. 이전 대화는 최대 16개 메시지, 메시지당 2,500자, 총 12,000자까지 포함됩니다. 워크플로에서도 한 AI의 답변을 다른 AI에 전달할 수 있습니다. 민감한 주제라면 전송 대상을 바꾸기 전에 ‘새 대화’를 시작하세요.
질문은 각 AI 페이지로 직접 전송됩니다. 설정, 기록, 선택 사항인 HackMD 토큰은 기기에 저장합니다. ‘게시’를 누를 때만 현재 대화와 토큰을 HackMD에 보냅니다. 개발자 서버나 이용 분석 기능은 없으며 모델 API 키도 필요 없습니다.

참고
이 확장 프로그램은 제3자 웹 UI를 자동화합니다. provider 변경으로 selector가 일시적으로 깨질 수 있으며, 자동화는 각 서비스 약관의 적용을 받을 수 있습니다. 사용 권한이 있는 계정과 콘텐츠만 이용하세요. 알려진 문제: Microsoft Edge에서는 브라우저가 claude.ai에서 확장 프로그램 실행을 차단할 수 있어 Claude가 연결되지 않을 수 있습니다. Google Chrome을 사용하세요.
```
