# Multi-AI Chat: Chrome Side Panel

[English](./README.md) · [繁體中文](./README.zh-TW.md) · **日本語** · [Deutsch](./README.de.md) · [한국어](./README.ko.md)

[Chrome ウェブストアからインストール](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah) · [公式サイト](https://ted-h-com.github.io/multi-ai-chat/?lang=ja) · [v0.5.4 リリース](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) · [デスクトップ版](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=ja)

質問は一度だけ。4つのAIをまとめて動かせます。Multi-AI Chat は、ログイン済みの **ChatGPT、Claude、Gemini、Grok** タブを連携させる軽量な Chrome Side Panel です。普段アクセスしている provider ページをそのまま利用するため、モデルAPIキーも独自のチャットbackendも必要ありません。

**最新リリース：v0.5.4** · Chrome 114+ · Manifest V3 · 5言語UI · MIT

**v0.5.4 には、初期状態ではオフの実験的な Meta AI 待機オプションがあります。** 初期状態では従来の4つが有効です。「**設定 → 待機中の AI**」でそのうち1つを選ぶと Meta AI が代わりに有効になり、同時に有効な AI は常に4つです。Meta を有効にすると meta.ai へのアクセスを求め、拒否した場合は Meta が待機のままになります。送信先と役割は自動調整され、再起動後も選択が保持されます。既存のタブやログインは削除しません。ゲスト利用は Meta の現在のサイトや地域によります。無効な入力欄は準備完了と判定しません。

> Multi-AI Chat は第三者のWeb UIを自動操作します。Provider 側のデザイン変更によってページ selector が一時的に動作しなくなることがあります。また、自動化は各サービスの利用規約の対象となる場合があります。利用権限のあるアカウントとコンテンツのみを使用してください。

![Chrome で複数 provider の workflow を実行する Multi-AI Chat](./store/screenshot-1280x800.png)

## v0.5.4 の使い方

### 下書きを残して再接続する

ページが応答しない場合は、実行の終了を待つか停止してからタブを切り替えます。

1. **AI 接続** サービス名を選んで元のタブに戻り、必要ならログインします。
2. **新しいタブを使う** 反応がなければ新しいチャットを開きます。下書きは元のタブに残ります。新しい会話の URL を取得するまで、保存済みのリンクは残ります。
3. **モデルを確認** サービスのページで利用可能なモデルを選び、「準備完了」を待ちます。
4. **会話を続ける** 再送する前に、直前のメッセージがサイトに届いていないか確認します。

- 先に下書きを保存してください。「この会話を開き直す」を選ぶと、連携中の各タブで保存済みのリンクが開きます。サービスによってはログイン画面やホーム、別の URL に転送されます。「準備完了」はページが使える目安です。元の会話が開いたか確認してください。
- 会話の切り替えやその記録に失敗したら、再試行が成功するまで「送信」は使えません。未完了の切り替えが記録されている場合は、パネルを開き直しても再試行が必要です。
- 保存に失敗したら再試行するか、閉じる前に書き出してください。容量が足りなくても、古い会話の選択で新しい履歴が消えることはありません。
- 「停止」やエラー、ワーカーの中断で回答が途切れても、途中までの回答は画面に残り、次の質問には含まれません。復旧した同じリクエストの最終回答で一度だけ置き換えられます。手順の復旧に入ると、失敗したリクエストの途中経過は削除されます。
- Meta AI にはサイトへのアクセス権限が必要です。HackMD への公開は 20 秒でタイムアウトし、リダイレクトを拒否してノートのリンクを確認します。

### ローカルで Chromium テストを実行

Node.js 22.18 以降を使います。公開処理のテストには POSIX 互換シェル、Bash、unzip、jq が、パッケージ作成には Python 3 が必要です。`npm run verify` で型チェック、ビルド、テスト、バージョンの照合を順に行います。Linux では OpenSSL を用意し、プロジェクトのルートで以下を実行します。Chromium で下書きの保持を確認し、4つの模擬サイトで2回分の質問と回答のストリーミングを検証します。最後に、保存した全10件のメッセージを読み直します。

```sh
npm ci
npm run verify
npx playwright install --with-deps chromium
npm run test:browser
npm run benchmark
```

ローカル処理の変更前後の中央値です。Node.js 24.22.1 で 4 回の準備実行後、両版を交互に各 9 回測定しました。出力は一致しました。

| | 8a3da45 | 2c4cfd2 |
|---|---:|---:|
| 会話 30 件の容量調整 | 91.77 ms | 20.54 ms |
| 文脈の構築 × 1,000 | 92.41 ms | 4.57 ms |
| 最後の回答の更新 × 5,000 | 50.77 ms | 5.24 ms |
| 履歴の比較 × 100 | 215.23 ms | 2.55 ms |

バックグラウンドでタブの接続元を検証し、切り替えを順に処理します。旧 ChatGPT リンクはモデル指定を外して chatgpt.com に移し、Claude は /new、Gemini は /app で開きます。React は個別にキャッシュし、履歴のサイズは保存時に計算します。

[UPSTREAMS.md](./UPSTREAMS.md) · [Chromium](./test/browser-smoke.mjs) · [OPEN_LOGIN](./docs/api-specification.md#open_login)

## v0.5.4 の変更点

- Multi-AI Chat v0.5.4 では、ChatGPT のボタン名を毎週確認する処理を修正しました。以前から開いているタブでも停止ボタンを認識できます。ダウンロードサイズが小さくなり、拡張機能の権限は変わりません。 [リリースノート](./store/RELEASE-v0.5.4.md)

## v0.5.3 の変更点

- Multi-AI Chat v0.5.3 では、Gemini と Claude で日本語、韓国語、ドイツ語などの停止ボタンを認識できるようになりました。ChatGPT の停止ボタンが消えても、最新の回答が生成中かどうかを本文の表示から確認します。ログインせずにローカルの模擬ページで検証しました。 [リリースノート](./store/RELEASE-v0.5.3.md)

## v0.5.2 の変更点

- **どの言語の ChatGPT でも。** ChatGPT の表示言語にかかわらず使えます。ログイン中のアカウントを認識し、ChatGPT の送信ボタンと停止ボタンもどの言語でも見つけます。これまでは表示言語が英語以外だと、ChatGPT は「確認中」のままでプロンプトを受け取れませんでした（[#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)）。[リリースノート](./store/RELEASE-v0.5.2.md)

## v0.5.1 の変更点

- **回答。** コードブロックなどで分かれた番号付きリストも番号を保ち、入れ子のリストの後の文章も元の位置に残します。手順の中のコードブロックは、書き出したときもその手順の中に残ります。ページがスクリーンリーダーから隠している内容は回答に入りません。
- **送信と停止。** ChatGPT と Grok では、エディタにフォーカスしたときにページが復元した下書きを上書きしません。Claude は、引用符内の文字列が複数行にわたるプロンプトを既存の下書きと誤認して止めなくなりました。完全に透明なコントロールと Claude の非表示の停止ボタンは無視します。Grok では、1 以外から始まる番号付きリストを含むプロンプトも送信を確認できます。
- **検証。** CI はローカルのテストページを使って Chromium でリリース ZIP をテストし、変更のたびにサイドパネルのチェックと Gemini・ChatGPT・Grok のページのチェックを実行します。[リリースノート](./store/RELEASE-v0.5.1.md)

## v0.5.0 の変更点

- **接続。** 送信を確認すると、回答がエラーで終わっても会話の URL に合わせてリンクを更新します。送信を確認できず、回答の一部やエラーしか届かない場合は保存しません。
- **送信。** Grok と Gemini で標準のエディタへの入力を検証します。下書きを保護し、送信結果が不明な場合は自動で再送しません。
- **履歴。** 操作していないパネルを再表示するかフォーカスを戻すと、変更された履歴を読み直します。閉じるとすぐに未保存の変更を書き込み始めます。同時に編集すると最後の保存が優先されるため、パネルは一度に1つだけ使ってください。
- **検証。** Chromium でローカルの模擬サイトを使って2往復をテストします。実際のログイン環境では未検証です。Meta AI は試験提供中で、初期設定では無効です。[リリースノート](./store/RELEASE-v0.5.0.md)

## エディションを選ぶ

| エディション | おすすめの用途 |
|---|---|
| **Browser extension（この repository）** | 普段使っている provider タブを小さな Chrome Side Panel から操作したい |
| [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=ja) | provider ごとの独立 profile、集中表示できるライブ WebView、snapshot、replay、checkpoint、ローカルファイル workflow が必要 |

どちらも provider のWeb sessionを使用し、モデルAPIキーは不要です。

## 主な特長

- 1つの質問を ChatGPT、Claude、Gemini、Grok へ送り、実行前に各 provider の準備状態を確認できます。
- Request ID が遅延応答を分離します。Stop は待機中の request をキャンセルし、provider ページにも生成停止を要求します。
- 最大30件の会話をローカル保存。安全な Markdown 表示、継続質問、「新しい会話」に対応します。
- English、繁體中文、日本語、Deutsch、한국어 の5言語UI。
- ライト、ダーク、システム連動の表示。文字コントラストは WCAG 基準で確認済みです。
- 自分の Token を使った HackMD 公開は、明示的に実行した場合のみ行われます。

## モードとエラー復旧

| モード | 流れ |
|---|---|
| **自由送信** | 選択済みで準備完了の provider へ並列送信 |
| **四者討論** | 賛成 → 反対 → 判定 → 統合 |
| **多角相談** | 独立回答2件 → Review → 最終回答 |
| **Coding** | 仕様、Review、実装、Test、修正、受入を8ステップで実行 |
| **円卓討論** | 5ラウンド × 4 AI = 20発言 |

円卓討論では発言をスキップするか、処理を中止できます。再試行には新しいリクエスト ID を使います。送信済みの場合や送信結果が不明な場合、再試行は無効です。手動復旧では4分以内に選んでください。

自動復旧の試行は、各ステップで初回を含めて最大2回です。サービスワーカーが再起動しても回数は引き継がれます。開始・復旧時の進捗の保存や終了時の削除に失敗しても、処理が終了し、接続を変更できるようになります。

どの AI でも有効な送信ボタンが必要です。別の入力欄専用のボタンは除外しますが、複数の入力欄が同じ枠内にあっても送信できます。ボタンを1回押して送信を確認します。Claude だけは、送信ボタンを特定できないときに代わりに Enter を1回押します。二重に送信することはありません。

画面の言語と回答の言語は別です。言語や翻訳先の明示的な指定を優先し、次にこの会話で有効な希望、それもなければ質問の言語で答えるよう指示します。引用文や過去の AI の回答は参考資料です。履歴の引用では古いメッセージを省いたり長文を短くしたりすることがあります。

Grok では、送信内容と一致する新しいユーザーメッセージがページに現れた場合だけ送信を確認できます。確認できなくても届いている可能性があります。再度質問する前に Grok の会話を確認してください。結果が不明な送信の自動再試行、別の下書きの上書き、利用制限の回避は行いません。

Gemini ではエディタ標準の機能で文字を挿入し、改行や空白を含む全文を照合してから送信ボタンを1回押します。別の下書きがある場合、入力が元に戻った場合、送信が無効な場合や結果が不明な場合は処理を止めます。エディタの DOM を直接書き換えたり、結果が不明なまま再送したりしません。

## インストール

### Chrome ウェブストア（推奨）

[Chrome ウェブストアから Multi-AI Chat をインストール](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)できます。承認済みの更新は Chrome が自動的に適用するため、通常はこちらをお使いください。

Chrome ウェブストアは GitHub とは別に更新されます。ストア用ワークフローがパッケージをアップロードし、Google の審査を通過するまでは、旧版（執筆時点では v0.3.0）が表示されることがあります。[公開手順](./store/PUBLISHING-RECOVERY.md)

### 手動または開発者向けインストール

GitHub Release の ZIP は手動インストール用のバックアップです。unpacked extension として直接読み込めるため、ソースの build は不要です。

> 手動でインストールする場合は [GitHub のリリースページ](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4)から v0.5.4 をダウンロードしてください。

1. [`multi-ai-chat-store-v0.5.4.zip`](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip) と [checksum ファイル](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip.sha256)をダウンロードします。
2. アーカイブを検証します。正しい SHA-256 は `108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637` です。

   ```powershell
   (Get-FileHash .\multi-ai-chat-store-v0.5.4.zip -Algorithm SHA256).Hash.ToLower()
   ```

   ```sh
   shasum -a 256 multi-ai-chat-store-v0.5.4.zip
   ```

3. ZIP を常設フォルダーへ展開します。その直下に `manifest.json` があります。
4. `chrome://extensions` を開き、**デベロッパーモード**を有効にして、**パッケージ化されていない拡張機能を読み込む**から展開したフォルダーを選びます。
5. **Multi-AI Chat** を固定し、サイドパネルと各 AI のページを開きます。必要に応じてログインします。 「準備完了」はページの状態から判断します。Grok は生成中の操作ボタンだけで、Meta AI はゲスト用の入力欄が使えれば準備完了になることがあります。送信時にログインを求められる場合があります。

更新前に大切な会話を書き出してください。同じフォルダーの中身を新版に入れ替え、`chrome://extensions` で既存の拡張機能の「再読み込み」を押します。マニフェストに固定キーがないため、別のフォルダーから読み込むと拡張機能 ID が変わり、履歴、設定、HackMD トークンは引き継がれません。元の拡張機能を削除すると保存データも消えます。

### ソースから build

Chrome 114 以降、Node.js 22.18 以降、npm、Git を用意します。公開処理のテストには POSIX 互換シェル、Bash、unzip、jq が、パッケージ作成には Python 3 が必要です。ストアへの公開ツールには Bash 3.2 以降、curl、jq が必要です。

```sh
git clone https://github.com/TED-H-com/multi-ai-chat.git
cd multi-ai-chat
npm ci
npm run verify
```

完了後、`chrome://extensions` から生成された `dist/` を読み込みます。開発中は `npm run dev` を実行し、拡張機能ページで再読み込みしてから Side Panel を開き直してください。

## 使い方

1. Workflow のモードカードを選びます。
2. 自由モードでは初期状態で4つすべてが選択されています。不要な provider は解除できます。
3. **AI 接続**を展開し、不足している provider を開くかログインします。
4. サイドパネルに質問を入力し、Enter キーを押すか「**送信**」をクリックします。
5. Workflow の状態を確認します。必要ならいつでも **停止**できます。
6. 完了後も質問を続けるか、メニューから **新しい会話**を始めます。

直列 workflow の実行中は Side Panel を開いたままにしてください。

## 既知の制限

- **Microsoft Edge + Claude：**Edge が `claude.ai` 上での拡張機能の実行を遮断し、Claude カードが「開く」のままになることがあります。ツールバーには「このサイトでは拡張機能が許可されていません」と表示され、サイトアクセスも許可できません。ChatGPT、Gemini、Grok は影響を受けません。同じ build は Google Chrome で動作するため、現在の Claude 向け回避策は Chrome の利用です。
- **AI ごとにタブは1つ：**拡張機能は AI ごとに1つのタブを使います。そのタブを閉じるか、タブがサービスのサイトを離れると、同じ AI の別の開いているタブに切り替わります。そのタブには別の会話が表示されていることがあり、次の質問にはそれまでの会話も添えられます。AI ごとにタブを1つだけにするか、送信前にどの会話が開いているかを確認してください。

## 権限とプライバシー

| アクセス | 必要な理由 |
|---|---|
| `sidePanel` | 操作UI全体を表示します |
| `tabs` | Provider タブの検索とフォーカス、読み込み・遷移・再読み込み・閉じた状態の追跡に使います。ほかのタブは Provider タブかどうかを URL で確かめるだけで、内容は読みません |
| `scripting` | Provider タブが拡張機能の再読み込み前から開いていた場合や content script が破棄された場合に、同梱 script だけを再注入します。Provider タブの現在のページを識別するだけの空の script も実行し、Meta AI を有効にしたときは同梱の Meta script を登録します。リモートコードは実行しません |
| `storage` | UI設定、最大30件のローカル会話、任意の HackMD Token を端末内へ保存します |
| Provider hosts | `chatgpt.com`、`chat.openai.com`、`claude.ai`、`gemini.google.com`、`grok.com` で prompt の入力・送信と画面上の応答の読み取りを行い、選択した workflow を実行します |
| `meta.ai`, `www.meta.ai` | 試験提供中の Meta AI を有効にするときに求められる任意の権限 |
| `api.hackmd.io` | **公開**を明示的に選んだ場合のみ、自分の Token で guest-readable なノートを作成するために接続します |

質問は各 AI のページに直接送信します。**Multi-AI Chat のサーバー、解析、追跡、広告、テレメトリはなく、モデルの API キーも不要です**。任意の HackMD トークンを読み取れるのは信頼された拡張機能の実行環境だけです。各 AI サービスと HackMD のプライバシーポリシーが適用されます。

追加の質問には、以前のあなたのメッセージが含まれることがあります。送信先を変えたり、新しいタブや別のタブを使ったり、会話を開き直したり、いずれかの AI が1回分のやり取りを受け取れなかったりすると、パネルは過去の回答が必要かどうかを AI ごとに記録します。1つでも必要な場合は、その質問の送信先すべてに他の AI の回答を含む同じ抜粋が届くことがあります。履歴の引用は最大16件、1件あたり2,500文字、合計12,000文字までです。ワークフローでは、ある AI の回答を別の AI に渡すこともあります。機密情報を扱う場合は、送信先を変える前に「新しい会話」を始めてください。

「新しい会話」を始めても、前の会話は履歴に残ります。消すには会話を選んで「削除」を押します。端末に保存する会話は最大30件です。保存容量の目安は7,500,000バイトで、超えると古い会話から自動的に削除します。最新の会話だけで超える場合は、その中の古いメッセージから削ります。

詳細は[プライバシーポリシー](./store/PRIVACY.md)をご覧ください。

## 開発

```sh
npm run typecheck
npm run test
npm run build
npm run verify
npm audit
```

### 主要モジュール

- `src/background/service-worker.ts` ワークフローの制御、リクエストの分離、キャンセル、タブの復旧
- `src/content/base.ts` 入力の検証、送信、回答の追跡
- `src/content/*.ts` 各 AI のページで使うセレクターとエディタの操作
- `src/sidepanel/` React のサイドパネル、ローカルセッション、Markdown、テーマ、言語切り替え
- `src/shared/` 共通の型、定数、復旧方針、エラー処理、翻訳

Pull Request の前に `npm run verify` を実行してください。Provider ページが動作しなくなった場合は、provider 名とブラウザーのバージョンを添えて [Issue](https://github.com/TED-H-com/multi-ai-chat/issues) を作成できます。スクリーンショットや log から prompt、応答、アカウント情報、Token を削除してください。

## プロジェクトとクレジット

- [公式サイト](https://ted-h-com.github.io/multi-ai-chat/?lang=ja)
- [GitHub Releases](https://github.com/TED-H-com/multi-ai-chat/releases)
- [ソースと Issue tracker](https://github.com/TED-H-com/multi-ai-chat)
- [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=ja)
- [MIT License](./LICENSE)

[AI-Sister.com](https://ai-sister.com) のスポンサーにより開発されています。作者：Ted Huang（[TED@TED-H.com](mailto:TED@TED-H.com)、[ted-h.com](https://ted-h.com)）。

送信・応答の信頼性、接続復旧、多言語エラー処理、ダークモード、Side Panel UX、透明アイコン、プロジェクトライセンスなど、v0.2.x に多大な貢献をしてくださった [@DaveTseng2019](https://github.com/DaveTseng2019) に感謝します。

## AI サービスの連携設計

[連携設計ガイド](./docs/provider-architecture.md)では、各 AI の設定、テスト用の環境変数、エラーからの復旧方法を説明しています。
