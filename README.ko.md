# Multi-AI Chat: Chrome Side Panel

[English](./README.md) · [繁體中文](./README.zh-TW.md) · [日本語](./README.ja.md) · [Deutsch](./README.de.md) · **한국어**

[Chrome 웹 스토어에서 설치](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah) · [공식 웹사이트](https://ted-h-com.github.io/multi-ai-chat/?lang=ko) · [v0.5.4 릴리스](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) · [데스크톱 버전](https://ted-h-com.github.io/multi-ai-chat-desktop/)

한 번 질문하고 네 개의 AI를 함께 활용하세요. Multi-AI Chat은 로그인된 **ChatGPT, Claude, Gemini, Grok** 탭을 조율하는 가벼운 Chrome Side Panel입니다. 이미 이용 권한이 있는 provider 페이지를 그대로 사용하므로 모델 API 키나 별도의 채팅 backend가 필요하지 않습니다.

**최신 릴리스: v0.5.4** · Chrome 114+ · Manifest V3 · 5개 인터페이스 언어 · MIT

**v0.5.4에는 기본적으로 꺼져 있는 실험적 Meta AI 대기 옵션이 있습니다.** 기본적으로 기존 네 제공자가 활성화됩니다. **설정 → 대기 AI**에서 기존 제공자 하나를 선택하면 Meta AI가 대신 활성화되며, 항상 네 제공자만 활성화됩니다. Meta를 활성화하면 meta.ai 접근을 요청하고, 거부하면 Meta는 대기 상태로 유지됩니다. 전송 대상과 역할이 조정되고 재시작 후에도 선택이 유지됩니다. 기존 탭과 로그인은 삭제하지 않습니다. 게스트 이용은 Meta 사이트와 지역에 따라 달라지며 비활성 입력란은 준비 완료로 표시하지 않습니다.

> Multi-AI Chat은 제3자 웹 UI를 자동으로 조작합니다. Provider의 화면 변경으로 페이지 selector가 일시적으로 작동하지 않을 수 있으며 자동화 사용에는 각 서비스 약관이 적용될 수 있습니다. 사용 권한이 있는 계정과 콘텐츠만 이용하세요.

![Chrome에서 여러 provider workflow를 실행하는 Multi-AI Chat](./store/screenshot-1280x800.png)

## v0.5.4 사용 방법

### 초안을 유지한 채 다시 연결하기

탭이 응답하지 않으면 진행 중인 작업이 끝날 때까지 기다리거나 중지한 뒤 탭을 바꾸세요.

1. **AI 연결** 서비스 이름을 눌러 기존 탭으로 이동합니다. 필요하면 로그인하세요.
2. **새 탭 사용** 페이지가 여전히 멈춰 있으면 새 채팅을 여세요. 초안은 원래 탭에 남습니다. 새 대화 주소를 확인할 때까지 기존 대화 링크를 유지합니다.
3. **모델 확인** 서비스 페이지에서 사용할 수 있는 모델을 선택하고 준비될 때까지 기다리세요.
4. **대화 계속하기** 다시 보내기 전에 마지막 메시지가 실제로 전송됐는지 사이트에서 확인하세요.

- 초안을 먼저 저장하세요. ‘이 대화 다시 열기’를 누르면 연결된 각 탭에서 저장된 링크를 엽니다. 서비스에 따라 로그인 화면이나 홈, 다른 주소로 이동할 수 있습니다. ‘준비됨’은 페이지를 사용할 수 있다는 뜻입니다. 원래 대화가 열렸는지 확인하세요.
- 대화 전환이나 전환 상태 저장에 실패하면 다시 시도해 성공할 때까지 ‘전송’이 비활성화됩니다. 미완료 상태가 저장됐다면 패널을 다시 열어도 재시도해야 합니다.
- 로컬 저장에 실패하면 다시 시도하거나 닫기 전에 내보내세요. 공간이 부족해도 이전 대화를 선택할 때 최신 기록이 사라지지 않습니다.
- ‘중지’를 누르거나 오류가 발생하거나 워커가 중단되면 그때까지 받은 답변이 화면에 남고 후속 질문에서는 제외됩니다. 같은 요청의 최종 답변이 복구되면 한 번만 대체합니다. 단계 복구를 시작하면 실패한 요청의 부분 답변은 삭제됩니다.
- Meta AI에는 사이트 액세스 권한이 필요합니다. HackMD 게시 요청은 20초 후 중단되며 리디렉션을 거부하고 노트 링크를 확인합니다.

### 로컬 Chromium 테스트 실행

Node.js 22.18 이상을 사용하세요. 게시 테스트에는 POSIX 호환 셸과 Bash, unzip, jq가 필요하며 패키징에는 Python 3가 필요합니다. `npm run verify`는 타입 검사, 빌드, 테스트, 버전 일치 확인을 차례로 실행합니다. Linux에서는 OpenSSL을 설치한 뒤 프로젝트 루트에서 아래 명령을 실행하세요. Chromium에서 초안과 로컬 모의 사이트 4개가 받은 두 질문 및 스트리밍 답변을 확인한 뒤 완성된 메시지 10개를 모두 다시 불러옵니다.

```sh
npm ci
npm run verify
npx playwright install --with-deps chromium
npm run test:browser
npm run benchmark
```

Node.js 24.22.1에서 로컬 처리 시간을 비교했습니다. 준비 실행 4회 후 두 버전을 각각 9회 교대로 측정한 중앙값이며 출력은 일치했습니다.

| | 8a3da45 | 2c4cfd2 |
|---|---:|---:|
| 대화 30개 용량 조정 | 91.77 ms | 20.54 ms |
| 문맥 구성 × 1,000 | 92.41 ms | 4.57 ms |
| 마지막 답변 갱신 × 5,000 | 50.77 ms | 5.24 ms |
| 기록 비교 × 100 | 215.23 ms | 2.55 ms |

백그라운드에서 탭 출처를 확인하고 연결 변경을 순서대로 처리합니다. 이전 ChatGPT 링크는 기존 모델 매개변수를 제거하고 chatgpt.com에서 엽니다. Claude는 /new, Gemini는 /app에서 시작합니다. React는 별도로 캐시하며 기록 크기는 저장할 때 계산합니다.

[UPSTREAMS.md](./UPSTREAMS.md) · [Chromium](./test/browser-smoke.mjs) · [OPEN_LOGIN](./docs/api-specification.md#open_login)

## v0.5.4 변경 사항

- Multi-AI Chat v0.5.4에서는 ChatGPT 버튼 이름을 매주 확인하는 작업의 오류를 수정했습니다. 기존 탭에서도 중지 버튼을 계속 인식합니다. 다운로드 파일이 작아졌으며 확장 프로그램 권한은 그대로입니다. [릴리스 노트](./store/RELEASE-v0.5.4.md)

## v0.5.3 변경 사항

- Multi-AI Chat v0.5.3은 Gemini와 Claude에서 한국어, 일본어, 독일어 등 더 많은 언어의 중지 버튼을 인식합니다. ChatGPT의 중지 버튼이 사라져도 최신 답변이 계속 생성 중인지 확인합니다. 로그인하지 않고 로컬 모의 페이지에서 검증했습니다. [릴리스 노트](./store/RELEASE-v0.5.3.md)

## v0.5.2 변경 사항

- **모든 언어의 ChatGPT.** ChatGPT 인터페이스 언어와 관계없이 사용할 수 있습니다. 로그인한 계정을 인식하고, 어떤 언어에서도 ChatGPT의 보내기 버튼과 중지 버튼을 찾습니다. 이전에는 인터페이스가 영어가 아니면 ChatGPT가 '확인 중'에 머물러 프롬프트를 받을 수 없었습니다([#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)). [릴리스 노트](./store/RELEASE-v0.5.2.md)

## v0.5.1 변경 사항

- **답변.** 코드 블록 등으로 나뉜 번호 목록도 원래 번호를 유지하고, 중첩 목록 뒤의 글도 원래 자리에 남습니다. 단계 안의 코드 블록은 내보낼 때도 그 단계 안에 남습니다. 페이지가 스크린 리더에서 숨긴 내용은 답변에 들어가지 않습니다.
- **전송과 중지.** ChatGPT와 Grok은 편집기에 포커스할 때 페이지가 복원한 초안을 덮어쓰지 않습니다. Claude는 따옴표 안의 내용이 여러 줄에 걸친 프롬프트를 기존 초안으로 오인해 멈추지 않습니다. 완전히 투명한 컨트롤과 Claude의 숨겨진 중지 버튼은 무시합니다. Grok은 1이 아닌 번호로 시작하는 목록이 있는 프롬프트도 전송을 확인합니다.
- **검증.** CI가 로컬 테스트 페이지로 Chromium에서 릴리스 ZIP을 테스트하고, 변경할 때마다 사이드 패널 검사와 Gemini, ChatGPT, Grok 페이지 검사를 실행합니다. [릴리스 노트](./store/RELEASE-v0.5.1.md)

## v0.5.0 변경 사항

- **연결.** 전송이 확인되면 답변 도중 오류가 나도 대화 주소에 맞춰 링크를 갱신합니다. 전송 확인 없이 답변 일부나 오류만 받으면 링크를 저장하지 않습니다.
- **전송.** Grok과 Gemini는 기본 편집기에 입력된 내용을 확인합니다. 확장 프로그램은 초안을 보호하고 전송 여부가 불확실할 때 자동으로 다시 보내지 않습니다.
- **대화 기록.** 유휴 상태인 패널이 다시 보이거나 포커스를 받으면 변경된 기록을 불러옵니다. 패널을 닫으면 남은 변경 사항을 즉시 저장하기 시작합니다. 동시에 편집하면 마지막에 저장한 내용이 남으므로 한 번에 패널 하나만 사용하세요.
- **검증.** Chromium에서 로컬 모의 사이트를 이용해 두 차례 대화를 테스트합니다. 실제 계정으로 로그인한 환경은 검증하지 않았습니다. 실험 기능인 Meta AI는 기본적으로 꺼져 있습니다. [릴리스 노트](./store/RELEASE-v0.5.0.md)

## 버전 선택

| 버전 | 적합한 용도 |
|---|---|
| **브라우저 확장 프로그램(이 repository)** | 평소 사용하는 provider 탭을 작은 Chrome Side Panel에서 제어할 때 |
| [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/) | 분리된 provider profile, 집중형 live WebView, snapshot, replay, checkpoint, 로컬 파일 workflow가 필요할 때 |

두 버전 모두 provider의 웹 session을 사용하며 모델 API 키가 필요하지 않습니다.

## 주요 기능

- 하나의 질문을 ChatGPT, Claude, Gemini, Grok에 보내고 실행 전에 provider별 준비 상태를 확인합니다.
- Request ID가 늦은 응답을 격리합니다. Stop은 활성 대기를 취소하고 provider 페이지에도 생성 중단을 요청합니다.
- 최대 30개의 대화를 로컬에 저장하며 안전한 Markdown 표시, 후속 질문, 새 대화를 지원합니다.
- English, 繁體中文, 日本語, Deutsch, 한국어의 5개 UI 언어.
- WCAG 대비를 확인한 라이트, 다크, 시스템 연동 테마.
- 본인 Token을 이용한 HackMD 게시는 명시적으로 선택했을 때만 실행됩니다.

## 모드와 오류 복구

| 모드 | 흐름 |
|---|---|
| **자유 전송** | 선택되고 준비된 모든 provider에 병렬 전송 |
| **사자 토론** | 찬성 → 반대 → 판정 → 종합 |
| **다자 자문** | 독립 답변 2개 → 검토 → 최종 답변 |
| **Coding** | 명세, 검토, 구현, 테스트, 수정, 인수를 8단계로 수행 |
| **원탁 토론** | 5라운드 × 4 AI = 20번 발언 |

원탁 토론에서 이번 발언을 건너뛰거나 취소할 수 있습니다. 다시 시도할 때는 새 요청 ID를 사용합니다. 이미 전송했거나 전송 여부가 불확실하면 다시 시도 버튼이 비활성화됩니다. 수동 복구 시 4분 안에 선택하세요.

자동 복구 시 단계별 시도 횟수는 첫 시도를 포함해 최대 두 번입니다. 서비스 워커가 다시 시작돼도 횟수는 유지됩니다. 시작 또는 복구 시 진행 상황 저장에 실패하거나 종료 시 삭제에 실패해도 작업은 종료되어 연결을 다시 변경할 수 있습니다.

다섯 AI 모두 활성화된 전송 버튼이 필요합니다. 다른 입력란 전용 버튼은 건너뛰지만 여러 입력란이 한 영역에 있어도 전송할 수 있습니다. 버튼을 한 번 누른 뒤 전송 여부를 확인합니다. 전송 버튼을 찾지 못하면 Claude에서만 대신 Enter 키를 한 번 누릅니다. 두 번 전송하는 일은 없습니다.

화면 언어와 답변 언어는 별개입니다. 명시한 언어나 번역 요청을 우선하고, 그다음에는 이 대화에서 아직 유효한 언어 설정을 따르도록 지시합니다. 둘 다 없으면 질문에 쓴 언어를 사용합니다. 인용문과 이전 AI 답변은 참고 자료입니다. 이전 대화에서 오래된 메시지는 빠지거나 긴 글은 줄어들 수 있습니다.

Grok은 페이지에 질문과 일치하는 새 사용자 메시지가 나타나야 전송을 확인합니다. 확인되지 않아도 이미 전달됐을 수 있으니 다시 묻기 전에 Grok 대화를 확인하세요. 전송 여부가 불확실하면 자동으로 다시 보내지 않으며, 다른 초안을 덮어쓰거나 사용량 제한을 우회하지 않습니다.

Gemini에서는 편집기의 기본 입력 기능을 사용합니다. 줄바꿈과 공백을 포함한 전체 내용을 확인한 뒤 전송 버튼을 한 번 누릅니다. 다른 초안이 있거나 입력이 되돌아가거나 전송 버튼이 비활성화되거나 전송 여부가 불확실하면 멈춥니다. 편집기의 DOM을 직접 수정하거나 전송 여부가 불분명한 메시지를 다시 보내지 않습니다.

## 설치

### Chrome 웹 스토어(권장)

[Chrome 웹 스토어에서 Multi-AI Chat을 설치](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah)하세요. 승인된 업데이트는 Chrome이 자동으로 설치하므로 일반 사용자에게 가장 적합한 방법입니다.

Chrome 웹 스토어는 GitHub와 별도로 업데이트됩니다. 스토어 게시 워크플로가 패키지를 업로드하고 Google이 승인할 때까지 이전 버전(작성 당시 v0.3.0)이 표시될 수 있습니다. [게시 절차](./store/PUBLISHING-RECOVERY.md)

### 수동 또는 개발자 설치

GitHub Release ZIP은 수동 설치용 대안이며 unpacked extension으로 바로 불러올 수 있어 소스 build가 필요하지 않습니다.

> 수동 설치용 v0.5.4은 [GitHub 릴리스 페이지](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4)에서 다운로드하세요.

1. [`multi-ai-chat-store-v0.5.4.zip`](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip)과 [checksum 파일](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip.sha256)을 다운로드합니다.
2. 압축 파일을 검증합니다. 올바른 SHA-256은 `108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637`입니다.

   ```powershell
   (Get-FileHash .\multi-ai-chat-store-v0.5.4.zip -Algorithm SHA256).Hash.ToLower()
   ```

   ```sh
   shasum -a 256 multi-ai-chat-store-v0.5.4.zip
   ```

3. ZIP을 계속 사용할 폴더에 풉니다. 그 폴더의 루트에 `manifest.json`이 있습니다.
4. `chrome://extensions`를 열고 **개발자 모드**를 켠 다음 **압축해제된 확장 프로그램을 로드합니다**를 선택해 방금 압축을 푼 폴더를 지정합니다.
5. **Multi-AI Chat**를 고정하고 측면 패널과 각 AI 페이지를 여세요. 필요하면 로그인하세요. ‘준비됨’은 페이지 상태를 기준으로 표시됩니다. Grok은 답변 생성 제어 버튼만 보여도, Meta AI는 게스트 입력란을 사용할 수 있어도 준비됨으로 표시될 수 있습니다. 전송 시 로그인이 필요할 수 있습니다.

업데이트 전에 중요한 대화를 먼저 내보내세요. 기존과 같은 폴더의 내용을 새 파일로 교체하고 `chrome://extensions`에서 기존 항목의 ‘새로고침’을 누르세요. 매니페스트에 고정 키가 없어 다른 폴더에서 로드하면 확장 프로그램 ID가 달라져 대화 기록, 설정, HackMD 토큰이 이전되지 않습니다. 기존 항목을 제거하면 저장된 데이터도 삭제됩니다.

### 소스에서 build

Chrome 114 이상, Node.js 22.18 이상, npm, Git을 준비하세요. 게시 테스트에는 POSIX 호환 셸과 Bash, unzip, jq가 필요하며 패키징에는 Python 3가 필요합니다. 스토어 게시 도구에는 Bash 3.2 이상, curl, jq가 필요합니다.

```sh
git clone https://github.com/TED-H-com/multi-ai-chat.git
cd multi-ai-chat
npm ci
npm run verify
```

완료 후 `chrome://extensions`에서 생성된 `dist/` 폴더를 불러옵니다. 개발 중에는 `npm run dev`를 실행하고 확장 프로그램 페이지에서 다시 로드한 뒤 Side Panel을 다시 여세요.

## 사용법

1. Workflow 모드 카드를 선택합니다.
2. 자유 모드는 기본적으로 네 provider가 모두 선택됩니다. 필요 없는 provider는 끌 수 있습니다.
3. **AI 연결**을 펼치고 누락된 provider를 열거나 로그인합니다.
4. 측면 패널에 질문을 입력한 뒤 Enter 키를 누르거나 **전송**을 클릭하세요.
5. Workflow 상태를 확인합니다. 언제든 **중지**할 수 있습니다.
6. 완료 후 계속 질문하거나 메뉴에서 **새 대화**를 시작합니다.

직렬 workflow가 실행되는 동안 Side Panel을 열어 두세요.

## 알려진 제한 사항

- **Microsoft Edge + Claude:** Edge가 확장 프로그램의 `claude.ai` 실행을 차단하여 Claude 카드가 '열기' 상태에 머물 수 있습니다. 도구 모음에는 '이 사이트에서는 확장 프로그램이 허용되지 않습니다'라고 표시되고 사이트 액세스 권한도 줄 수 없습니다. ChatGPT, Gemini, Grok은 영향을 받지 않습니다. 같은 build는 Google Chrome에서 동작하므로 현재 Claude용 해결 방법은 Chrome을 사용하는 것입니다.
- **AI 서비스마다 탭 하나:** 확장 프로그램은 서비스마다 탭 하나를 사용합니다. 그 탭을 닫거나 탭이 서비스 사이트를 벗어나면 같은 서비스의 열려 있는 다른 탭으로 옮겨 갑니다. 그 탭에는 다른 대화가 열려 있을 수 있으며, 다음 질문에는 이전 대화 내용도 함께 전송됩니다. 서비스마다 탭을 하나만 열어 두거나, 보내기 전에 어떤 대화가 열려 있는지 확인하세요.

## 권한과 개인정보

| 접근 범위 | 필요한 이유 |
|---|---|
| `sidePanel` | 전체 제어 인터페이스를 표시합니다 |
| `tabs` | Provider 탭을 찾고 포커스하며 로드, 이동, 새로고침, 닫힘 상태를 추적합니다. 다른 탭은 Provider 탭인지 알아보려고 주소만 확인하며, 콘텐츠는 읽지 않습니다 |
| `scripting` | Provider 탭이 확장 프로그램을 다시 로드하기 전에 열려 있었거나 content script가 제거된 경우, 패키지에 포함된 script만 다시 주입합니다. Provider 탭의 현재 페이지를 식별하기만 하는 빈 script도 실행하며, Meta AI를 활성화하면 패키지에 포함된 Meta script를 등록합니다. 원격 코드는 실행하지 않습니다 |
| `storage` | 인터페이스 설정, 최대 30개의 로컬 대화, 선택적 HackMD Token을 기기에 저장합니다 |
| Provider hosts | `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `grok.com`에서 prompt를 입력·전송하고 화면의 응답을 읽어 선택한 workflow를 실행합니다 |
| `meta.ai`, `www.meta.ai` | 실험 기능인 Meta AI를 활성화할 때만 요청하는 선택 권한 |
| `api.hackmd.io` | 사용자가 명시적으로 **게시**를 선택했을 때만 본인 Token으로 guest-readable 노트를 만들기 위해 연결합니다 |

질문은 각 AI 페이지로 직접 전송됩니다. **Multi-AI Chat 서버, 분석, 추적, 광고, 원격 측정 기능이 없으며 모델 API 키도 필요 없습니다**. 선택 사항인 HackMD 토큰은 확장 프로그램의 신뢰할 수 있는 실행 환경에서만 읽을 수 있습니다. 각 AI 서비스와 HackMD의 개인정보 처리방침이 적용됩니다.

추가 질문에는 이전에 작성한 메시지가 포함될 수 있습니다. 전송 대상을 바꾸거나, 새 탭이나 다른 탭을 사용하거나, 대화를 다시 열거나, 어떤 AI가 한 차례를 놓치면 패널은 이전 답변이 필요한 AI를 개별적으로 기록합니다. 한 곳이라도 필요하면 이번 질문을 받는 모든 AI에 다른 AI의 답변이 담긴 같은 발췌문이 전달될 수 있습니다. 이전 대화는 최대 16개 메시지, 메시지당 2,500자, 총 12,000자까지 포함됩니다. 워크플로에서도 한 AI의 답변을 다른 AI에 전달할 수 있습니다. 민감한 주제라면 전송 대상을 바꾸기 전에 ‘새 대화’를 시작하세요.

‘새 대화’를 시작해도 이전 대화는 기록에 남습니다. 지우려면 대화를 선택하고 ‘삭제’를 누르세요. 기기에 최대 30개 대화를 저장합니다. 저장 기준인 7,500,000바이트를 넘으면 오래된 대화부터 자동으로 삭제합니다. 최신 대화 하나만으로 기준을 넘으면 그 대화에서 가장 오래된 메시지부터 줄입니다.

전체 [개인정보 처리방침](./store/PRIVACY.md)을 확인하세요.

## 개발

```sh
npm run typecheck
npm run test
npm run build
npm run verify
npm audit
```

### 주요 모듈

- `src/background/service-worker.ts` 워크플로 제어, 요청 분리, 취소 및 탭 복구
- `src/content/base.ts` 입력 검증, 전송 및 답변 추적
- `src/content/*.ts` AI 사이트별 선택자와 편집기 제어 방식
- `src/sidepanel/` React 측면 패널, 로컬 세션, Markdown, 테마 및 현지화
- `src/shared/` 공통 타입, 상수, 복구 정책, 오류 처리 및 번역

Pull Request를 열기 전에 `npm run verify`를 실행하세요. Provider 페이지가 작동하지 않으면 provider와 브라우저 버전을 적어 [Issue](https://github.com/TED-H-com/multi-ai-chat/issues)를 열 수 있습니다. 스크린샷이나 log에서는 prompt, 응답, 계정 정보, Token을 제거하세요.

## 프로젝트와 기여자

- [공식 웹사이트](https://ted-h-com.github.io/multi-ai-chat/?lang=ko)
- [GitHub Releases](https://github.com/TED-H-com/multi-ai-chat/releases)
- [소스 및 Issue tracker](https://github.com/TED-H-com/multi-ai-chat)
- [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/)
- [MIT License](./LICENSE)

[AI-Sister.com](https://ai-sister.com)의 후원으로 개발되었습니다. 제작자 Ted Huang([TED@TED-H.com](mailto:TED@TED-H.com), [ted-h.com](https://ted-h.com)).

전송 및 응답 안정성, 연결 복구, 다국어 오류 처리, 다크 모드, Side Panel UX, 투명 아이콘, 프로젝트 라이선스 등 v0.2.x에 크게 기여한 [@DaveTseng2019](https://github.com/DaveTseng2019)에게 특별히 감사드립니다.

## AI 서비스 연동 구조

[연동 구조 안내서](./docs/provider-architecture.md)에서 AI 서비스 설정, 테스트용 환경 변수, 오류 발생 시 복구 방법을 확인할 수 있습니다.
