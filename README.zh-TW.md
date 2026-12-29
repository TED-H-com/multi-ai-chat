# Multi-AI Chat: Chrome Side Panel

[English](./README.md) · **繁體中文** · [日本語](./README.ja.md) · [Deutsch](./README.de.md) · [한국어](./README.ko.md)

[從 Chrome 線上應用程式商店安裝](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah) · [官方網站](https://ted-h-com.github.io/multi-ai-chat/?lang=zh-TW) · [v0.5.4 Release](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) · [桌面版](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=zh-TW)

只問一次，讓四個 AI 一起工作。Multi-AI Chat 是輕量的 Chrome Side Panel，能協調你已登入的 **ChatGPT、Claude、Gemini、Grok** 分頁。它直接使用你原本就能存取的 provider 網頁，不需要模型 API Key，也沒有額外的對話後端。

**目前正式版本：v0.5.4** · Chrome 114+ · Manifest V3 · 五種介面語言 · MIT

**v0.5.4 包含實驗性 Meta AI 備用提供者，預設關閉。** 預設仍啟用原本四家。在「**設定 → 備用 AI**」選擇其中一家，即可讓 Meta AI 接替；同時固定啟用四家。啟用 Meta 時會要求 meta.ai 的存取權限，若拒絕則 Meta 維持備用。自由分送目標與工作流角色會同步調整，重開後保留選擇，既有分頁與登入不會被刪除。Meta 訪客使用取決於當下網站／區域，停用或 inert 的輸入框不會被判定為就緒。

> Multi-AI Chat 會自動操作第三方網頁介面。Provider 改版可能暫時使頁面 selector 失效，自動化也可能受各服務條款約束。請只使用你有權使用的帳號與內容。

![Multi-AI Chat 在 Chrome 中執行多 provider workflow](./store/screenshot-1280x800.png)

## v0.5.4 使用指南

### 分頁卡住時，保留草稿再重新連線

切換分頁前，請先等這一輪結束，或按「停止」。

1. **AI 連線** 點選服務名稱，切回原分頁。若頁面要求登入，請先登入。
2. **改用新分頁** 頁面仍無回應時，開啟新的聊天頁。原分頁的草稿會保留。取得新對話的網址前，原本的對話連結仍會保留。
3. **確認模型** 在服務網頁選擇帳號可用的模型，等面板顯示「就緒」。
4. **繼續對話** 再次送出前，先到服務網頁確認上一則訊息是否已送達。

- 請先儲存草稿。「重新開啟此對話」會在各個已連結的分頁開啟儲存的網址。服務可能會將你導向登入頁、首頁或其他網址。「就緒」只表示網頁可用，請確認開啟的是原本的對話。
- 如果無法切換對話或儲存切換狀態，必須重試成功才能「送出」。如果面板已記下未完成的切換，重新開啟面板後仍須重試。
- 本機儲存失敗時，可重試或在關閉前匯出。即使空間不足，選取舊對話也不會擠掉較新的紀錄。
- 按下「停止」、發生錯誤或背景程式中斷時，已收到的部分回答會留在畫面上，追問時不會引用。復原後，同一筆請求的完整回答可取代片段一次。進入步驟復原時，面板會移除失敗請求的回答片段。
- Meta AI 需要網站存取權。發布至 HackMD 時，請求超過 20 秒就會中止，並會拒絕重新導向、檢查筆記連結。

### 執行本機 Chromium 測試

請使用 Node.js 22.18 以上版本。發布測試需要 POSIX 相容的命令列環境、Bash、unzip 和 jq。打包需要 Python 3。`npm run verify` 會依序檢查型別、建置擴充功能、執行測試並比對版本號。在 Linux 上請先安裝 OpenSSL，再從專案根目錄執行以下指令。Chromium 會檢查草稿、四個本機模擬網站收到的兩次提問和串流回答，再重新載入全部 10 則完整訊息。

```sh
npm ci
npm run verify
npx playwright install --with-deps chromium
npm run test:browser
npm run benchmark
```

以下為本機處理耗時。使用 Node.js 24.22.1 暖機四次，交錯執行新舊版本各九次後取中位數，兩版輸出相同。

| | 8a3da45 | 2c4cfd2 |
|---|---:|---:|
| 容納 30 筆對話 | 91.77 ms | 20.54 ms |
| 建立回放內容 × 1,000 | 92.41 ms | 4.57 ms |
| 更新最後一則回覆 × 5,000 | 50.77 ms | 5.24 ms |
| 比對對話紀錄 × 100 | 215.23 ms | 2.55 ms |

背景程式會驗證分頁來源，並依序處理連線切換。舊 ChatGPT 對話會改走 chatgpt.com 並移除舊模型參數。Claude 與 Gemini 的新對話分別從 /new 和 /app 開啟。面板獨立快取 React，等到寫入時才計算紀錄大小。

[UPSTREAMS.md](./UPSTREAMS.md) · [Chromium](./test/browser-smoke.mjs) · [OPEN_LOGIN](./docs/api-specification.md#open_login)

## v0.5.4 更新

- Multi-AI Chat v0.5.4 修復了每週的 ChatGPT 標籤檢查，並保留舊分頁的停止按鈕辨識。下載檔更小，擴充功能權限不變。 [版本說明](./store/RELEASE-v0.5.4.md)

## v0.5.3 更新

- Multi-AI Chat v0.5.3 能辨識更多 Gemini 與 Claude 的停止按鈕，包括日文、韓文與德文標籤。ChatGPT 的停止按鈕消失時，擴充功能也會檢查最新回答是否仍在串流。這些情境已用本機模擬頁面驗證，未登入實測。 [版本說明](./store/RELEASE-v0.5.3.md)

## v0.5.2 更新

- **任何語言的 ChatGPT。** 不論 ChatGPT 介面使用哪種語言都能正常使用：擴充功能能辨識已登入的帳號，也能找到 ChatGPT 的「傳送」與「停止」按鈕。先前只要介面不是英文，ChatGPT 就會一直停在「檢查中」，也無法接收提示（[#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)）。[版本說明](./store/RELEASE-v0.5.2.md)

## v0.5.1 更新

- **回答。** 被程式碼區塊等內容分開的編號清單會保留原本的編號，巢狀清單後的文字維持原本順序，匯出時步驟中的程式碼區塊仍留在該步驟內。網頁對螢幕閱讀器隱藏的內容不會混入回答。
- **送出與停止。** ChatGPT 和 Grok 不會覆寫網頁在編輯器取得焦點時還原的草稿。Claude 不會再把引號內容跨行的提示誤判為既有草稿而停止送出。完全透明的控制項和 Claude 隱藏的停止按鈕都會被忽略。提示中的編號清單不是從 1 開始時，Grok 也能確認已送出。
- **驗證。** CI 會以本機的服務測試頁面在 Chromium 測試發布 ZIP，並在每次變更時執行側邊欄檢查，以及 Gemini、ChatGPT 和 Grok 的頁面檢查。[版本說明](./store/RELEASE-v0.5.1.md)

## v0.5.0 更新

- **連線。** 確認送出後，即使回答途中發生錯誤，仍會更新對話連結。若只有回答片段或錯誤訊息，無法確認是否送出，就不會儲存新連結。
- **傳送。** Grok 和 Gemini 會檢查原生編輯器的輸入內容。擴充功能會保護草稿，無法確認是否送出時不會自動重送。
- **對話記錄。** 閒置的面板重新顯示或取得焦點時，會重新載入有變動的對話記錄。關閉面板時會立即開始儲存尚未寫入的變更。請一次只用一個面板，同時編輯時以最後儲存的內容為準。
- **驗證。** Chromium 透過本機模擬網站測試兩輪對話，尚未以登入的帳號實測。Meta AI 仍為實驗性功能，預設關閉。[版本說明](./store/RELEASE-v0.5.0.md)

## 選擇適合的版本

| 版本 | 適合情境 |
|---|---|
| **瀏覽器外掛（本 repository）** | 用小巧的 Chrome Side Panel 控制平常就在使用的 provider 分頁 |
| [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=zh-TW) | 需要獨立 provider profile、聚焦即時 WebView、snapshot、replay、checkpoint 與本機檔案 workflow |

兩個版本都使用 provider 的網頁 session，皆不需要模型 API Key。

## 特色

- 一個問題同時交給 ChatGPT、Claude、Gemini、Grok，並在執行前顯示各家的就緒狀態。
- Request ID 隔離晚到的回應；Stop 會取消等待中的請求，並要求 provider 頁面停止生成。
- 最多 30 個對話只存在本機，支援安全 Markdown、後續追問與「新對話」。
- English、繁體中文、日本語、Deutsch、한국어 五種介面語言。
- 淺色、深色或跟隨系統，文字對比通過 WCAG 檢查。
- 可選擇用自己的 Token，經明確操作後發佈到 HackMD。

## 模式與失敗恢復

| 模式 | 流程 |
|---|---|
| **自由分送** | 平行送給所有已勾選且就緒的 provider |
| **四方辯證** | 正方 → 反方 → 判官 → 綜合 |
| **多方諮詢** | 兩份獨立回答 → 審查 → 最終答案 |
| **Coding** | 八步完成規格、review、實作、測試、修正與驗收 |
| **道理辯證** | 五輪 × 四家 AI = 二十次發言 |

道理辯證可略過這一棒或取消流程。重試會使用新的請求 ID。已送出或無法確認是否送出時，重試按鈕會停用。手動復原時，請在 4 分鐘內做出選擇。

自動復原每個步驟最多嘗試兩次，包含第一次。即使背景服務程式重新啟動，次數也不會歸零。啟動、復原或清除流程進度時若寫入失敗，流程會結束，你可以再次變更連線。

五家 AI 都需要可用的傳送按鈕。擴充功能會略過明確屬於其他輸入框的按鈕，但允許多個輸入框共用同一區塊。只按一次按鈕，再確認是否送出。只有在 Claude 中認不出傳送按鈕時，才會改按一次 Enter；任何情況都不會重複送出。

介面語言不決定回答語言。系統會優先要求 AI 遵照你指定的語言或翻譯目標，其次採用這段對話中仍適用的偏好，最後才依照提問的語言。引文和先前的 AI 回答僅供參考。引用對話時可能省略較舊的訊息或截短長文。

Grok 頁面必須出現內容相符的新使用者訊息，才能確認送出。無法確認時，Grok 可能已收到訊息。再次提問前，請先查看網頁上的對話。擴充功能不會自動重送結果不明的訊息、覆寫其他草稿或規避用量限制。

Gemini 使用編輯器原生的文字插入功能，確認包含換行與空白的完整內容後，只按一次傳送。遇到其他草稿、編輯器還原輸入內容、傳送按鈕停用或無法確認是否送出時，就會停止這次嘗試。擴充功能不會直接改寫編輯器的 DOM，也不會重送結果不明的訊息。

## 安裝

### Chrome 線上應用程式商店（建議）

[從 Chrome 線上應用程式商店安裝 Multi-AI Chat](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)。Chrome 會自動安裝審核通過的更新，一般使用建議選這個方式。

Chrome 線上應用程式商店與 GitHub 分開發布。商店發布流程上傳套件且 Google 審核通過後，商店才會更新。在此之前，商店可能仍顯示舊版（撰寫時為 v0.3.0）。[發布流程](./store/PUBLISHING-RECOVERY.md)

### 手動或開發者安裝

GitHub Release ZIP 是手動安裝的備援方案，可以直接當作 unpacked extension 載入，不必建置原始碼。

> 手動安裝請從 [GitHub 發布頁面](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4)下載 v0.5.4。

1. 下載 [`multi-ai-chat-store-v0.5.4.zip`](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip) 與它的 [checksum 檔](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip.sha256)。
2. 驗證壓縮檔；正確的 SHA-256 是 `108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637`。

   ```powershell
   (Get-FileHash .\multi-ai-chat-store-v0.5.4.zip -Algorithm SHA256).Hash.ToLower()
   ```

   ```sh
   shasum -a 256 multi-ai-chat-store-v0.5.4.zip
   ```

3. 把 ZIP 解壓縮到固定資料夾；該資料夾根目錄中會有 `manifest.json`。
4. 開啟 `chrome://extensions`、啟用「**開發人員模式**」、選擇「**載入未封裝項目**」，再指定剛才解壓縮的資料夾。
5. 固定 **Multi-AI Chat**，開啟側邊面板，再依序開啟各 AI 網頁。若網站要求登入，請先登入。 「就緒」是根據網頁狀態判斷的。Grok 只要出現生成控制項就可能顯示就緒。Meta AI 的訪客輸入框可用時也能顯示就緒。送出時仍可能需要登入。

更新前，建議先匯出重要對話。請用新版檔案取代原本同一個資料夾內的檔案，再到 `chrome://extensions`，按原有項目的「重新載入」。因為資訊清單沒有固定金鑰，從其他資料夾載入會產生不同的擴充功能 ID，無法沿用對話記錄、設定和 HackMD 權杖。移除舊項目會刪除它的本機資料。

### 從原始碼建置

請使用 Chrome 114 以上版本、Node.js 22.18 以上版本、npm 和 Git。發布測試需要 POSIX 相容的命令列環境、Bash、unzip 和 jq。打包需要 Python 3。商店發布工具需要 Bash 3.2 以上版本、curl 和 jq。

```sh
git clone https://github.com/TED-H-com/multi-ai-chat.git
cd multi-ai-chat
npm ci
npm run verify
```

完成後，從 `chrome://extensions` 載入產生的 `dist/`。開發時執行 `npm run dev`，回到擴充功能頁面重新載入，再重開 Side Panel。

## 使用方式

1. 選擇一張 workflow 模式卡。
2. 自由模式預設四家全選，也可以關掉不需要的 provider。
3. 展開「**AI 連線**」，開啟或登入缺少的 provider。
4. 在側邊面板輸入問題，按 Enter 或點選「**送出**」。
5. 查看 workflow 狀態；任何時候都能按「**停止**」。
6. 完成後可直接繼續追問，或從選單開始「**新對話**」。

串行 workflow 執行期間，請保持 Side Panel 開啟。

## 已知限制

- **Microsoft Edge + Claude：**Edge 可能封鎖擴充功能在 `claude.ai` 上執行，使 Claude 卡片一直停在「開啟」，工具列顯示「不允許此網站上的擴充功能」，也沒有可用的網站存取控制。ChatGPT、Gemini、Grok 不受影響；同一份 build 在 Google Chrome 可正常運作，目前 Claude 的解法是改用 Chrome。
- **每家 AI 只開一個分頁：**擴充功能對每家 AI 只使用一個分頁。這個分頁如果關閉或離開該服務的網站，擴充功能會改用同一家 AI 其他已開啟的分頁。那個分頁可能是另一段對話，下一次提問也會附上先前的對話內容。建議每家 AI 只保留一個分頁，或在送出前確認開啟的是哪一段對話。

## 權限與隱私

| 存取範圍 | 用途 |
|---|---|
| `sidePanel` | 顯示完整控制介面 |
| `tabs` | 尋找與聚焦 provider 分頁，追蹤載入、導頁、重新整理與關閉狀態；其他分頁只比對網址來辨認 provider 分頁，不會讀取內容 |
| `scripting` | Provider 分頁早於外掛重載或 content script 被清除時，只重新注入外掛內建的 script；也會執行一段只用來辨識 provider 分頁目前頁面的空白 script，並在你啟用 Meta AI 時註冊內建的 Meta script；不執行遠端程式碼 |
| `storage` | 在你的裝置保存介面設定、最多 30 個本機對話與選填的 HackMD Token |
| Provider hosts | 在 `chatgpt.com`、`chat.openai.com`、`claude.ai`、`gemini.google.com`、`grok.com` 輸入並送出 prompt，再讀取頁面回答以執行你選擇的 workflow |
| `meta.ai`, `www.meta.ai` | 啟用實驗性 Meta AI 時才會要求的選用權限 |
| `api.hackmd.io` | 只有你明確選擇「發佈」後才會連線，用你的 Token 建立可供訪客閱讀的筆記 |

提示詞直接送到各 AI 網頁。**沒有 Multi-AI Chat 伺服器、分析、追蹤、廣告或遙測，也不需要模型 API 金鑰**。只有受信任的擴充功能環境能讀取選填的 HackMD 權杖。各 AI 服務和 HackMD 的隱私權政策仍適用。

追問時，系統可能會附上你先前的訊息。更換傳送對象、改用新分頁或其他分頁、重新開啟對話，或某家 AI 漏掉一輪之後，面板會分別記錄哪些 AI 還需要先前的回答。只要其中一家需要，這次收到提問的所有 AI 都可能收到同一份摘錄，包含其他 AI 的回答。最多會引用 16 則訊息，每則最多 2,500 字，合計最多 12,000 字。工作流程也會將一家 AI 的回答交給另一家。討論敏感內容時，請先開啟「新對話」再更換傳送對象。

開啟「新對話」後，上一段對話仍會保留在記錄中。若要移除，請選取該對話並按「刪除」。本機最多保留 30 筆對話。超過 7,500,000 位元組的儲存預算時，擴充功能會自動移除較舊的對話。若最新一筆就超出預算，會從最早的訊息開始刪減。

請閱讀完整的[隱私權政策](./store/PRIVACY.md)。

## 開發

```sh
npm run typecheck
npm run test
npm run build
npm run verify
npm audit
```

### 核心模組

- `src/background/service-worker.ts` 協調工作流程、隔離請求、取消執行及復原分頁
- `src/content/base.ts` 驗證輸入、傳送訊息及追蹤回答
- `src/content/*.ts` 各 AI 網頁的選取器與編輯器操作方式
- `src/sidepanel/` React 側邊面板、本機工作階段、Markdown、佈景主題與在地化
- `src/shared/` 共用型別、常數、復原原則、錯誤處理與翻譯

開 Pull Request 前請執行 `npm run verify`。遇到 provider 頁面失效時，可到 [Issues](https://github.com/TED-H-com/multi-ai-chat/issues) 提供 provider 與瀏覽器版本；請先從截圖或 log 移除 prompt、回答、帳號資料與 Token。

## 專案與致謝

- [官方網站](https://ted-h-com.github.io/multi-ai-chat/?lang=zh-TW)
- [GitHub Releases](https://github.com/TED-H-com/multi-ai-chat/releases)
- [原始碼與 Issue tracker](https://github.com/TED-H-com/multi-ai-chat)
- [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=zh-TW)
- [MIT License](./LICENSE)

Sponsored by [AI-Sister.com](https://ai-sister.com)。作者 Ted Huang（[TED@TED-H.com](mailto:TED@TED-H.com)、[ted-h.com](https://ted-h.com)）。

特別感謝 [@DaveTseng2019](https://github.com/DaveTseng2019) 對 v0.2.x 的大量貢獻：送出／回應可靠性、連線恢復、在地化錯誤處理、深色模式、Side Panel UX、透明圖示與專案授權。

## AI 服務整合架構

[架構說明](./docs/provider-architecture.md)介紹如何設定各家 AI 服務、測試用的環境變數，以及發生錯誤時的復原方式。
