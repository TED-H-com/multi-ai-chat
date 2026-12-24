# Multi-AI Chat v0.5.3 交接索引

Multi-AI Chat 是以 TypeScript 和 React 開發的 Chrome 側邊面板擴充功能，採用 Manifest V3。它直接操作已登入的 ChatGPT、Claude、Gemini 和 Grok 分頁，支援自由分送、四方辯證、多方諮詢、Coding 和道理辯證。不需要模型 API 金鑰，也沒有獨立的對話伺服器。

## 程式與文件

| 位置 | 用途 |
| --- | --- |
| [public/manifest.json](public/manifest.json) | 擴充功能版本、權限、側邊面板與背景服務程式的進入點 |
| [src/background/](src/background/) | `service-worker.ts` 管理分頁、分派請求，並依儲存的進度復原工作流程 |
| [src/content/](src/content/) | `base.ts` 處理輸入、送出與擷取回答，各家 AI 的檔案負責辨識網頁元素 |
| [src/sidepanel/](src/sidepanel/) | `App.tsx` 管理介面、對話切換與歷史記錄，`replay.ts` 追蹤各家 AI 是否需要先前的回答 |
| [src/shared/](src/shared/) | 共用型別、五語介面文字、對話儲存與復原規則 |
| [test/](test/)、[scripts/](scripts/) | `test/` 收錄回歸、瀏覽器與效能測試。`scripts/` 提供版本檢查、打包和商店發布工具 |
| [store/](store/) | [版本說明](store/RELEASE-v0.5.3.md)、[商店文案](store/SUBMISSION.md)、[隱私權政策](store/PRIVACY.md)與 [Meta AI 實測清單](store/META-AI-SMOKE.md) |
| [site/](site/)、[.github/workflows/](.github/workflows/) | `site/` 包含官網靜態檔案與五語文案。工作流程分別負責 CI、Pages 部署和商店發布 |

## 本機驗證

使用 Node.js 22.18 以上版本，先在專案根目錄執行 `npm ci`。測試需要 Bash、unzip、jq 和 Python 3。商店發布工具需要 Bash 3.2 以上版本、curl 和 jq。瀏覽器測試另需 OpenSSL 和 Playwright 的 Chromium。

1. `npm run verify` 依序檢查型別、執行 oxlint、建置正式版、執行回歸測試，並比對套件、鎖定檔與兩份資訊清單的版本。
2. `npm run test:browser` 載入 `dist/`，在四個本機模擬網站檢查草稿保留、兩輪提問與串流回答，再確認重新載入面板後能讀回全部 10 則完整訊息。Linux 可先執行 `npx playwright install --with-deps chromium`。
   設定 `EXTENSION_DIR` 可改載入其他解壓縮後的版本。CI 與商店工作流程都會改載入解壓縮後的發布 ZIP，CI 也會執行 `scripts/` 中的面板、多語系取消、Gemini、ChatGPT 與 Grok 瀏覽器檢查。
3. `npm run benchmark` 檢查對話儲存、整理對話摘錄和更新串流回答的效能。

## 三個發布管道

- **GitHub Releases**　確認版本一致後，執行 `python3 scripts/package-extension.py`，將產生於 `store/` 的 ZIP 和 SHA-256 檔附到 [v0.5.3 發布頁面](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.3)。[CI](.github/workflows/ci.yml) 會重新打包，若版本庫中已有對應的 `.sha256` 檔，就會比對雜湊值。打包時若要覆寫不同的雜湊值，須指定 `--overwrite-checksum`。
- **GitHub Pages**　推送到 `master` 的變更若包含 `site/` 或 [pages.yml](.github/workflows/pages.yml)，就會部署官網。也可以手動執行。
- **Chrome 線上應用程式商店**　請參閱[發布與復原程序](store/PUBLISHING-RECOVERY.md)，在 `master` 手動執行[商店工作流程](.github/workflows/chrome-web-store.yml)。先用 `status-only` 檢查權限，再填入 `public/manifest.json` 的版本並選擇 `automatic`。流程確認上傳版本後才會送審，Google 核准後就會自動發布給所有使用者。商店可能暫時顯示舊版。

## 已知限制

- 目前只用本機模擬網站驗證收發流程，尚未登入各家服務實測。Meta AI 仍為實驗性功能，預設關閉。啟用時須授權存取網站，並將原本的一家 AI 改為待命。
- 重新開啟對話時，服務可能會將分頁導向其他網址。開啟途中若按「上一頁」，或在「要離開網站嗎？」的提示選擇留下，分頁會停在當時顯示的頁面。面板顯示「就緒」只表示網頁可用，送出前請確認對話內容。
- 每家 AI 只使用一個分頁。使用中的分頁若關閉或離開該服務的網站，擴充功能會改用同一家 AI 其他已開啟的分頁，裡面可能是另一段對話，下一次提問會附上先前的對話內容。建議每家 AI 只保留一個分頁。
- 若有任一家 AI 需要先前的回答（更換對象、改用其他分頁、重新開啟對話，或漏掉一輪），這次提問的所有對象都可能收到相同的對話摘錄。處理敏感內容時，請先開啟「新對話」再更換傳送對象。
- 閒置的面板重新顯示或取得焦點時會檢查對話記錄是否有變動。兩個面板同時編輯時，以最後儲存的內容為準，請一次只用一個面板。
