interface ClosestCapableElement {
  id: string;
  closest(selectors: string): unknown;
  getAttribute(name: string): string | null;
  matches?(selectors: string): boolean;
  ownerDocument?: Document;
}

interface QueryCapableContainer {
  querySelector(selectors: string): unknown;
  querySelectorAll?(selectors: string): NodeListOf<Element>;
}

interface ChatGptComposerElement extends ClosestCapableElement {
  tagName: string;
  isContentEditable?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
}

interface ChatGptTurnElement {
  matches(selectors: string): boolean;
  querySelector(selectors: string): unknown;
}

export const CHATGPT_INPUT_SELECTORS = [
  '#prompt-textarea',
  '.ProseMirror[contenteditable="true"]',
  'div[contenteditable="true"][data-placeholder]',
];

export const CHATGPT_LOGGED_OUT_SELECTORS = [
  '[data-testid="login-button"]',
  '[data-testid="signup-button"]',
  'a[href^="/auth/login"]',
  'a[href^="/auth/signup"]',
];

// ChatGPT labels the account button in its sidebar with the message
// codex.profileFooter.openProfileMenu when the button opens a profile menu, which a
// signed-in account provides. Otherwise the same button opens settings and is labeled
// with codex.profileFooter.openSettings ("Open settings" in English). The button has
// no test ID, so its label in each interface language identifies the account. English
// is the source text. The translations come from the message catalogs of ChatGPT web
// build d9464da6 (all 65 translated locales, December 2026); locales that share a
// label are listed together.
export const CHATGPT_PROFILE_MENU_LABELS: readonly string[] = [
  'Open profile menu',
  'የመገለጫ ምናሌን ክፈት', // am
  'فتح قائمة الملف الشخصي', // ar
  'Отваряне на менюто на профила', // bg-BG
  'প্রোফাইল মেনু খুলুন', // bn-BD
  'Otvori meni profila', // bs-BA
  'Obre el menú del perfil', // ca-ES
  'Otevřít nabídku profilu', // cs-CZ
  'Åbn profilmenu', // da-DK
  'Profilmenü öffnen', // de-DE
  'Άνοιγμα μενού προφίλ', // el-GR
  'Abrir menú del perfil', // es-419
  'Abrir menú de perfil', // es-ES
  'Ava profiilimenüü', // et-EE
  'باز کردن منوی نمایه', // fa
  'Avaa profiilivalikko', // fi-FI
  'Ouvrir le menu du profil', // fr-CA, fr-FR
  'પ્રોફાઇલ મેનૂ ખોલો', // gu-IN
  'प्रोफ़ाइल मेनू खोलें', // hi-IN
  'Profile menu kholein', // hi-Latn
  'Otvori izbornik profila', // hr-HR
  'Profilmenü megnyitása', // hu-HU
  'Բացել պրոֆիլի ընտրացանկը', // hy-AM
  'Buka menu profil', // id-ID, ms-MY
  'Opna prófílvalmynd', // is-IS
  'Apri menu del profilo', // it-IT
  'プロフィールメニューを開く', // ja-JP
  'პროფილის მენიუს გახსნა', // ka-GE
  'Профиль мәзірін ашу', // kk
  'ಪ್ರೊಫೈಲ್ ಮೆನು ತೆರೆಯಿರಿ', // kn-IN
  '프로필 메뉴 열기', // ko-KR
  'Atidaryti profilio meniu', // lt
  'Atvērt profila izvēlni', // lv-LV
  'Отвори го менито на профилот', // mk-MK
  'പ്രൊഫൈൽ മെനു തുറക്കുക', // ml
  'Профайлын цэсийг нээх', // mn
  'प्रोफाइल मेनू उघडा', // mr-IN
  'ပရိုဖိုင် မီနူးကို ဖွင့်ပါ', // my-MM
  'Åpne profilmenyen', // nb-NO
  'Profielmenu openen', // nl-NL
  'ਪ੍ਰੋਫਾਈਲ ਮੀਨੂ ਖੋਲ੍ਹੋ', // pa
  'Otwórz menu profilu', // pl-PL
  'Abrir menu do perfil', // pt-BR, pt-PT
  'Deschide meniul Profil', // ro-RO
  'Открыть меню профиля', // ru-RU
  'Otvoriť ponuku profilu', // sk-SK
  'Odpri meni profila', // sl-SI
  'Fur tusmada bogga aqoonsiga', // so-SO
  'Hap menynë e profilit', // sq-AL
  'Отвори мени профила', // sr-RS
  'Öppna profilmenyn', // sv-SE
  'Fungua menyu ya wasifu', // sw-TZ
  'சுயவிவர மெனுவைத் திறந்திடுக', // ta-IN
  'ప్రొఫైల్ మెనూని తెరవండి', // te-IN
  'เปิดเมนูโปรไฟล์', // th-TH
  'Buksan ang menu ng profile', // tl
  'Profil menüsünü aç', // tr-TR
  'Відкрити меню профілю', // uk-UA
  'پروفائل مینو کھولیں', // ur
  'Mở menu hồ sơ', // vi-VN
  '打开个人资料菜单', // zh-CN
  '開啟個人檔案選單', // zh-HK, zh-TW
];

const PROFILE_MENU_LABELS = new Set(CHATGPT_PROFILE_MENU_LABELS);

// Candidates only: isChatGptAccountControl decides which of them are account controls.
export const CHATGPT_ACCOUNT_SELECTOR = 'button[data-testid="accounts-profile-button"], button[aria-label]';

export function isChatGptAccountControl(element: { getAttribute(name: string): string | null }): boolean {
  if (element.getAttribute('data-testid') === 'accounts-profile-button') return true;
  const label = element.getAttribute('aria-label');
  return label !== null && PROFILE_MENU_LABELS.has(label.trim());
}

// The composer's primary action button has no test ID either; ChatGPT marks it
// data-composer-primary-action. It is a submit button only while it would submit the
// composer's text, so its type identifies Send in every interface language. While a
// reply streams it is a plain button labeled Stop, and its voice and dictation states
// are plain buttons too, so only the label identifies Stop. Some conversations let text
// typed during a reply queue up or steer the reply: there the submit button stays, under
// a Queue or Steer label where queueing is on (isThinking then reports the reply in
// progress, so it is never clicked as Send) and under the Send label where only
// steering is.
export const CHATGPT_SEND_SELECTORS = [
  '[data-testid="send-button"]',
  '#composer-submit-button',
  'button[data-testid*="composer-send"]',
  // Current builds: the only selector here that works in every interface language.
  'button[data-composer-primary-action][type="submit"]',
  'button[aria-label="Send prompt"]',
  'button[aria-label="Send"]',
];

// The primary action's Stop labels: chatgptConversations.composer.stop.ariaLabel, and
// composer.submitButtonTooltip.stop on the placeholder composer shown while a chat
// starts. English is the source text; the translations come from the same catalogs.
// None of them equals any other label the primary action shows (Send, queue, steer,
// retry, upload, dictation and voice) in any of those locales. The send buttons of the
// dictation and audio recording bars are primary actions labeled like the composer's,
// so they read Stop as well while a reply streams; see isChatGptStopClickTarget.
export const CHATGPT_STOP_LABELS: readonly string[] = [
  'Stop', // also da-DK, hi-Latn
  'ለማቆም', // am
  'አቁም', // am
  'إيقاف', // ar
  'Спиране', // bg-BG
  'বন্ধ করুন', // bn-BD
  'Zaustavi', // bs-BA, hr-HR
  'Atura', // ca-ES
  'Zastavit', // cs-CZ
  'Stoppen', // de-DE, nl-NL
  'Διακοπή', // el-GR
  'Detener', // es-419, es-ES
  'Peata', // et-EE
  'توقف', // fa
  'Pysäytä', // fi-FI
  'Arrêter', // fr-CA, fr-FR
  'બંધ કરો', // gu-IN
  'रोकें', // hi-IN
  'Leállítás', // hu-HU
  'Դադարեցնել', // hy-AM
  'Hentikan', // id-ID
  'Stöðva', // is-IS
  'Interrompi', // it-IT
  '停止', // ja-JP, zh-CN, zh-HK, zh-TW
  'გაჩერება', // ka-GE
  'Тоқтату', // kk
  'ನಿಲ್ಲಿಸಿ', // kn-IN
  '중지', // ko-KR
  'Sustabdyti', // lt
  'Apturēt', // lv-LV
  'Запри', // mk-MK
  'നിർത്തുക', // ml
  'Зогсоох', // mn
  'थांबवा', // mr-IN
  'Berhenti', // ms-MY
  'ရပ်ရန်', // my-MM
  'Stopp', // nb-NO
  'ਰੋਕੋ', // pa
  'Zatrzymaj', // pl-PL
  'Parar', // pt-BR, pt-PT
  'Oprește', // ro-RO
  'Остановить', // ru-RU
  'Zastaviť', // sk-SK
  'Ustavi', // sl-SI
  'Jooji', // so-SO
  'Ndalo', // sq-AL
  'Заустави', // sr-RS
  'Stoppa', // sv-SE
  'Sitisha', // sw-TZ
  'Simamisha', // sw-TZ
  'நிறுத்தும்', // ta-IN
  'நிறுத்து', // ta-IN
  'నిలిపివేయి', // te-IN
  'หยุด', // th-TH
  'Itigil', // tl
  'Durdur', // tr-TR
  'Зупинити', // uk-UA
  'روکیں', // ur
  'Ngừng', // vi-VN
];

const STOP_LABELS = new Set(CHATGPT_STOP_LABELS);

export const CHATGPT_PRIMARY_ACTION_SELECTOR = 'button[data-composer-primary-action]';

export const CHATGPT_STOP_SELECTORS = [
  '[data-testid="stop-button"]',
  '[data-testid="composer-stop-button"]',
  'button[aria-label="Stop generating"]',
  'button[aria-label="Stop streaming"]',
  'button[aria-label="Stop"]',
  // Candidates only: isChatGptStopControl accepts the primary action under a Stop label.
  CHATGPT_PRIMARY_ACTION_SELECTOR,
];

// In conversations that queue follow-ups, text in the composer turns Stop into a submit
// button that queues the text or steers the reply with it, labeled with
// composer.submitButtonTooltip.queue or composer.submitButtonTooltip.steer. ChatGPT
// offers it only while a reply streams, so either label means the reply is still in
// progress. English is the source text; the translations come from the same catalogs.
// None of them equals a Stop label or a label the primary action shows while no reply
// streams (Send, voice, dictation and upload) in any of those locales.
export const CHATGPT_FOLLOW_UP_LABELS: readonly string[] = [
  'Queue', // also hi-Latn, nl-NL
  'Steer', // also hi-Latn, nl-NL
  'ወረፋ አስይዝ', // am
  'አቅጣጫ ስጥ', // am
  'إضافة إلى قائمة الانتظار', // ar
  'توجيه', // ar
  'На опашка', // bg-BG
  'Насочване', // bg-BG
  'অপেক্ষায় রাখুন', // bn-BD
  'পুনরায় চালু করুন', // bn-BD
  'Stavi u red', // bs-BA
  'Usmjeri', // bs-BA, hr-HR
  'Posa a la cua', // ca-ES
  'Redirigeix', // ca-ES
  'Do fronty', // cs-CZ
  'Usměrnit', // cs-CZ
  'Sæt i kø', // da-DK
  'Styr', // da-DK, nb-NO, sv-SE
  'In Warteschlange einreihen', // de-DE
  'Steuern', // de-DE
  'Σε ουρά', // el-GR
  'Ανακατεύθυνση', // el-GR
  'Poner en cola', // es-419, es-ES
  'Redirigir', // es-419, es-ES
  'Järjekorda', // et-EE
  'Suuna', // et-EE
  'در صف قرار دادن', // fa
  'تغییر مسیر پاسخ', // fa
  'Aseta jonoon', // fi-FI
  'Aloita keskustelu uudelleen', // fi-FI
  'Mettre en file d’attente', // fr-CA, fr-FR
  'Orienter', // fr-CA
  'Réorienter', // fr-FR
  'કતારમાં મૂકો', // gu-IN
  'દિશા આપો', // gu-IN
  'क्यू में रखें', // hi-IN
  'दिशा बदलें', // hi-IN
  'Stavi u red čekanja', // hr-HR
  'Sorba állítás', // hu-HU
  'Átirányít', // hu-HU
  'Հերթագրել', // hy-AM
  'Ուղղորդել', // hy-AM
  'Antrekan', // id-ID
  'Arahkan', // id-ID
  'Setja í biðröð', // is-IS
  'Stýra', // is-IS
  'Metti in coda', // it-IT
  'Reindirizza', // it-IT
  'キューに追加', // ja-JP
  '今すぐ反映', // ja-JP
  'რიგში ჩაყენება', // ka-GE
  'კორექტირება', // ka-GE
  'Кезекке қою', // kk
  'Бағыттау', // kk
  'ಸರದಿಗೆ ಸೇರಿಸಿ', // kn-IN
  'ಮರುನಿರ್ದೇಶಿಸಿ', // kn-IN
  '대기열에 추가', // ko-KR
  '현재 작업 조정', // ko-KR
  'Įtraukti į eilę', // lt
  'Nukreipti', // lt
  'Pievienot rindai', // lv-LV
  'Virzīt', // lv-LV
  'Стави во редица', // mk-MK
  'Насочи', // mk-MK
  'ക്യൂവിൽ ചേർക്കുക', // ml
  'ദിശ മാറ്റുക', // ml
  'Дараалалд оруулах', // mn
  'Шууд чиглүүлэх', // mn
  'रांगेत ठेवा', // mr-IN
  'मार्गदर्शन करा', // mr-IN
  'Baris gilir', // ms-MY
  'Halakan', // ms-MY
  'တန်းစီထားရန်', // my-MM
  'လမ်းညွှန်', // my-MM
  'Sett i kø', // nb-NO
  'ਕਤਾਰ', // pa
  'ਤੱਤਕਾਲ', // pa
  'Kolejkuj', // pl-PL
  'Wykonaj', // pl-PL
  'Enfileirar', // pt-BR
  'Redirecionar', // pt-BR
  'Colocar na fila', // pt-PT
  'Orientar', // pt-PT
  'Coadă', // ro-RO
  'Redirecționează', // ro-RO
  'Поставить в очередь', // ru-RU
  'Скорректировать', // ru-RU
  'Pridať do poradia', // sk-SK
  'Usmerniť', // sk-SK
  'Dodaj v čakalno vrsto', // sl-SI
  'Usmeri', // sl-SI
  'Saf sugitaan', // so-SO
  'Jihee', // so-SO
  'Shto në radhë', // sq-AL
  'Ridrejto', // sq-AL
  'Стави у ред', // sr-RS
  'Усмери', // sr-RS
  'Köa', // sv-SE
  'Weka kwenye foleni', // sw-TZ
  'Elekeza upya', // sw-TZ
  'வரிசையில் சேர்', // ta-IN
  'வழிநடத்துக', // ta-IN
  'క్యూ', // te-IN
  'మార్గనిర్దేశం చేయండి', // te-IN
  'เข้าคิว', // th-TH
  'เปลี่ยนคำสั่ง', // th-TH
  'I-queue', // tl
  'I-steer', // tl
  'Sıraya al', // tr-TR
  'Yönlendir', // tr-TR
  'Поставити в чергу', // uk-UA
  'Скерувати', // uk-UA
  'قطار میں لگائیں', // ur
  'فوراً شروع کریں', // ur
  'Chờ lượt', // vi-VN
  'Chuyển hướng', // vi-VN
  '排队', // zh-CN
  '引导', // zh-CN
  '加入佇列', // zh-HK, zh-TW
  '引導', // zh-HK, zh-TW
];

// Older tabs keep the sr-RS Queue label from build 47fe67c7 until reload.
const FOLLOW_UP_LABELS = new Set([...CHATGPT_FOLLOW_UP_LABELS, 'Стани у ред']);

export const CHATGPT_USER_MESSAGE_SELECTORS = [
  '[data-message-author-role="user"]',
  '[data-user-message-bubble] [data-search-result-target]',
];

export const CHATGPT_RESPONSE_SELECTORS = [
  '[data-message-author-role="assistant"]',
  '[data-testid="assistant-message"]',
  '[data-message-author-role="assistant"] .markdown',
  '[data-message-author-role="assistant"] .prose',
  '[data-testid="assistant-message"] .markdown',
  '[data-testid^="conversation-turn-"]',
  // Observed in the current signed-in web layout, which has no legacy
  // message-role or conversation-turn test IDs.
  '[data-markdown-text-style="assistant-message"]',
];

const EXPLICIT_COMPOSER_SELECTOR = '[data-testid*="composer"], form[data-type="unified-composer"], form[data-chatgpt-composer]';
const NON_COMPOSER_SELECTOR = [
  '[data-message-author-role]', '[data-testid^="conversation-turn-"]', 'article',
  'dialog', '[role="dialog"]', '[role="search"]', 'nav', 'aside',
  '[inert]', '[disabled]', '[readonly]', '[aria-disabled="true"]',
  '[aria-readonly="true"]', '[aria-hidden="true"]',
].join(', ');
const COMPOSER_ACTION_SELECTOR = [
  '[data-testid="send-button"]',
  '#composer-submit-button',
  'button[data-testid*="composer-send"]',
  '[data-testid="stop-button"]',
  '[data-testid="composer-stop-button"]',
].join(', ');

function isWithinChatGptComposer(element: ClosestCapableElement): boolean {
  if (element.closest(EXPLICIT_COMPOSER_SELECTOR)) return true;
  const form = element.closest('form') as QueryCapableContainer | null;
  return Boolean(form?.querySelector(COMPOSER_ACTION_SELECTOR))
    || Array.from(form?.querySelectorAll?.('.ProseMirror[contenteditable="true"]') ?? [])
      .some(isUnmarkedChatGptComposer);
}

function isUnmarkedChatGptComposer(element: ClosestCapableElement): boolean {
  const doc = element.ownerDocument;
  if (!doc?.defaultView
    || !element.matches?.('.ProseMirror[contenteditable="true"]')
    || !element.closest('form') || element.closest(NON_COMPOSER_SELECTOR)) return false;

  // Empty composers can omit both the old markers and the Send button. Accept
  // only the sole visible editor outside message edits, dialogs and navigation.
  // A second candidate (including a marked composer) makes this fallback unsafe.
  const candidates = Array.from(doc.querySelectorAll(CHATGPT_INPUT_SELECTORS.join(', '))).filter(candidate => {
    if (candidate.closest(NON_COMPOSER_SELECTOR)) return false;
    const style = doc.defaultView!.getComputedStyle(candidate);
    return style.display !== 'none' && style.visibility !== 'hidden' && candidate.getClientRects().length > 0;
  });
  return candidates.length === 1 && candidates[0] === element;
}

export function isChatGptComposerInput(element: ClosestCapableElement): boolean {
  return element.id === 'prompt-textarea' || isWithinChatGptComposer(element);
}

export function isUsableChatGptComposerInput(element: ChatGptComposerElement): boolean {
  const editable = element.isContentEditable || element.tagName === 'TEXTAREA' || element.tagName === 'INPUT';
  return isChatGptComposerInput(element) && editable && !element.disabled && !element.readOnly
    && !element.closest('[inert], [disabled], [readonly], [data-disabled="true"], [aria-disabled="true"], [aria-readonly="true"], [aria-hidden="true"]');
}

export function isChatGptSendControl(element: ClosestCapableElement): boolean {
  // Whatever selector found it, a primary action that is not a submit button never
  // submits the composer's text: it is Stop, voice, the placeholder composer's button, or
  // the send button of a dictation or recording bar, even where it is labeled Send.
  if (element.getAttribute('data-composer-primary-action') !== null
    && element.getAttribute('type') !== 'submit') return false;
  const testId = element.getAttribute('data-testid');
  return element.id === 'composer-submit-button'
    || testId === 'send-button'
    || Boolean(testId?.includes('composer-send'))
    || isWithinChatGptComposer(element);
}

export function isChatGptStopControl(element: ClosestCapableElement): boolean {
  const testId = element.getAttribute('data-testid');
  if (testId === 'stop-button' || testId === 'composer-stop-button') return true;
  if (element.getAttribute('data-composer-primary-action') !== null) {
    const label = element.getAttribute('aria-label');
    if (label === null || !STOP_LABELS.has(label.trim())) return false;
  }
  return isWithinChatGptComposer(element);
}

// ChatGPT's dictation and audio recording bars render their send buttons as primary
// actions labeled like the composer's action, so they read Stop while a reply streams.
// They still show the reply in progress, but clicking one would send the dictation or
// the recording, so the extension never clicks a Stop control inside either bar.
const CHATGPT_RECORDING_BAR_SELECTOR = '[data-dictation-recording-controls], [data-testid="audio-attachment-recording"]';

export function isChatGptStopClickTarget(element: ClosestCapableElement): boolean {
  return isChatGptStopControl(element) && !element.closest(CHATGPT_RECORDING_BAR_SELECTOR);
}

// The primary action while a reply streams and the composer holds text: a submit button
// under a queue or steer label. It shows that ChatGPT is still generating, but clicking it
// would send the text, so it is never Stop.
export function isChatGptFollowUpControl(element: ClosestCapableElement): boolean {
  if (element.getAttribute('data-composer-primary-action') === null
    || element.getAttribute('type') !== 'submit') return false;
  const label = element.getAttribute('aria-label');
  return label !== null && FOLLOW_UP_LABELS.has(label.trim()) && isWithinChatGptComposer(element);
}

// ChatGPT sometimes places the assistant reply inside a conversation-turn wrapper,
// while older builds expose data-message-author-role directly. The outer wrapper
// is a safe fallback only when it demonstrably belongs to an assistant turn:
// a generic conversation-turn wrapper may contain a user prompt instead.
export function isChatGptAssistantResponseTurn(turn: ChatGptTurnElement): boolean {
  return turn.matches('[data-message-author-role="assistant"], [data-testid="assistant-message"], [data-turn="assistant"], [data-role="assistant"]')
    || Boolean(turn.querySelector('[data-message-author-role="assistant"]'))
    || Boolean(turn.querySelector('[data-testid="assistant-message"], [data-turn="assistant"], [data-role="assistant"]'));
}

export function chatGptResponseContentRoot(response: Element): Element {
  if (response.matches('[data-testid^="conversation-turn-"]')) {
    // Do not serialize the surrounding turn's status/actions as answer text.
    return response.querySelector('[data-message-author-role="assistant"], [data-testid="assistant-message"], [data-turn="assistant"], [data-role="assistant"]') ?? response;
  }
  return response;
}

export function isIncompleteChatGptAssistantTurn(turn: ChatGptTurnElement): boolean {
  const assistant = isChatGptAssistantResponseTurn(turn);
  return assistant && !turn.querySelector('[data-testid="copy-turn-action-button"]');
}
