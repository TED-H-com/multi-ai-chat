# Multi-AI Chat: Chrome Side Panel

[English](./README.md) · [繁體中文](./README.zh-TW.md) · [日本語](./README.ja.md) · **Deutsch** · [한국어](./README.ko.md)

[Im Chrome Web Store installieren](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah) · [Offizielle Website](https://ted-h-com.github.io/multi-ai-chat/?lang=de) · [Release v0.5.4](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) · [Desktop-Version](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=de)

Einmal fragen, vier KIs gemeinsam einsetzen. Multi-AI Chat ist ein leichtes Chrome Side Panel, das deine angemeldeten **ChatGPT-, Claude-, Gemini- und Grok-Tabs** koordiniert. Es verwendet die Provider-Seiten, auf die du bereits Zugriff hast, ohne Modell-API-Schlüssel und ohne separaten Chat-Server.

**Aktuelle Version: v0.5.4** · Chrome 114+ · Manifest V3 · Fünf Oberflächensprachen · MIT

> Multi-AI Chat automatisiert Weboberflächen Dritter. Eine Änderung beim Provider kann Seiten-Selektoren vorübergehend unbrauchbar machen. Automatisierte Nutzung kann außerdem den jeweiligen Nutzungsbedingungen unterliegen. Verwende nur Konten und Inhalte, zu deren Nutzung du berechtigt bist.

![Multi-AI Chat führt in Chrome einen Workflow mit mehreren Providern aus](./store/screenshot-1280x800.png)

**v0.5.4 enthält Meta AI als experimentellen Standby-Anbieter, standardmäßig aus.** Standardmäßig bleiben die bisherigen vier Anbieter aktiv. Unter **Einstellungen → Inaktiver Anbieter** lässt sich einer davon durch Meta AI ersetzen; immer bleiben genau vier aktiv. Beim Aktivieren von Meta wird der Zugriff auf meta.ai angefragt; lehnst du ab, bleibt Meta inaktiv. Ziele und Rollen werden angepasst, die Auswahl bleibt nach Neustarts erhalten und vorhandene Tabs sowie Anmeldungen bleiben bestehen. Metas Gastzugang hängt von Website und Region ab. Deaktivierte Eingabefelder gelten nicht als bereit.

## So nutzt du v0.5.4

### Neu verbinden und den Entwurf behalten

Wenn ein Tab nicht reagiert, warte das Ende des Durchlaufs ab oder stoppe ihn vor dem Wechsel.

1. **KI-Verbindungen** Wähle den Dienst, um seinen Tab anzuzeigen. Melde dich bei Bedarf an.
2. **Neuer Tab** Hängt die Seite, öffne einen neuen Chat. Der Entwurf bleibt im alten Tab. Der gespeicherte Link bleibt erhalten, bis die Erweiterung die neue Chat-URL erfasst.
3. **Modell prüfen** Wähle auf der Seite ein verfügbares Modell und warte auf „Bereit“.
4. **Weiterfragen** Prüfe vor erneutem Senden auf der Seite, ob die letzte Nachricht angekommen ist.

- Sichere zuerst deine Entwürfe. „Chat erneut öffnen“ ruft die gespeicherten Links in den verknüpften Tabs auf. Der Dienst kann dich zur Anmeldung, zur Startseite oder zu einer anderen URL weiterleiten. „Bereit“ bezieht sich nur auf die Seite. Prüfe, welcher Chat geöffnet ist.
- Schlägt der Chatwechsel oder das Speichern des Wechsels fehl, bleibt „Senden“ bis zum erfolgreichen Neuversuch gesperrt. Ein als offen gespeicherter Wechsel sperrt „Senden“ auch nach erneutem Öffnen des Panels.
- Schlägt das Speichern fehl, versuche es erneut oder exportiere den Chat vor dem Schließen. Die Auswahl eines alten Chats verdrängt bei Platzmangel keine neueren Gespräche.
- Nach „Stopp“, einem Fehler oder einer Unterbrechung des Workers bleibt die Teilantwort sichtbar. Sie wird bei Rückfragen ausgelassen. Eine wiederhergestellte vollständige Antwort kann sie einmal ersetzen. Bei der Wiederherstellung eines fehlgeschlagenen Schritts entfernt das Panel dessen Teilantwort.
- Meta AI benötigt Websitezugriff. Beim Veröffentlichen auf HackMD gilt ein Zeitlimit von 20 Sekunden. Die Erweiterung lehnt Weiterleitungen ab und prüft den Link zur Notiz.

### Chromium lokal testen

Verwende Node.js ab 22.18. Die Veröffentlichungstests benötigen eine POSIX-Shell mit Bash, unzip und jq, das Packen des Archivs Python 3. `npm run verify` prüft die Typen, baut die Erweiterung, führt die Tests aus und gleicht die Versionen ab. Installiere unter Linux OpenSSL und führe die Befehle im Projektverzeichnis aus. Chromium prüft den Entwurf und auf vier lokalen Testseiten beide Fragen und die gestreamten Antworten. Danach lädt es alle zehn vollständigen Nachrichten neu.

```sh
npm ci
npm run verify
npx playwright install --with-deps chromium
npm run test:browser
npm run benchmark
```

Lokale Laufzeiten vor und nach der Änderung mit Node.js 24.22.1. Nach vier Aufwärmrunden liefen beide Versionen je neunmal im Wechsel. Die Werte zeigen den Median bei gleicher Ausgabe.

| | 8a3da45 | 2c4cfd2 |
|---|---:|---:|
| 30 Chats einpassen | 91,77 ms | 20,54 ms |
| Kontext bilden × 1.000 | 92,41 ms | 4,57 ms |
| Letzte Antwort ändern × 5.000 | 50,77 ms | 5,24 ms |
| Verlauf vergleichen × 100 | 215,23 ms | 2,55 ms |

Der Worker prüft die Herkunft der Tabs und führt Verbindungswechsel nacheinander aus. Alte ChatGPT-Links wechseln ohne veraltete Modellangabe zu chatgpt.com. Claude startet unter /new und Gemini unter /app. React lässt sich separat zwischenspeichern. Die Größe des Verlaufs wird beim Speichern berechnet.

[UPSTREAMS.md](./UPSTREAMS.md) · [Chromium](./test/browser-smoke.mjs) · [OPEN_LOGIN](./docs/api-specification.md#open_login)

## Änderungen in v0.5.4

- Multi-AI Chat v0.5.4 behebt einen Fehler bei der wöchentlichen Prüfung der ChatGPT-Beschriftungen. Die Erweiterung erkennt die Stopp-Schaltfläche auch in älteren Tabs. Der Download ist kleiner, die Berechtigungen bleiben gleich. [Versionshinweise](./store/RELEASE-v0.5.4.md)

## Änderungen in v0.5.3

- Multi-AI Chat v0.5.3 erkennt weitere Stopp-Schaltflächen in Gemini und Claude, unter anderem auf Deutsch, Japanisch und Koreanisch. Wenn die Stopp-Schaltfläche in ChatGPT verschwindet, prüft die Erweiterung auch, ob die letzte Antwort noch eintrifft. Getestet auf lokalen Beispielseiten ohne Anmeldung. [Versionshinweise](./store/RELEASE-v0.5.3.md)

## Änderungen in v0.5.2

- **ChatGPT in jeder Sprache.** ChatGPT funktioniert in jeder Oberflächensprache: Die Erweiterung erkennt das angemeldete Konto und findet die Schaltflächen zum Senden und Stoppen von ChatGPT in jeder Sprache. Bisher blieb ChatGPT auf „Prüfung“ stehen und konnte keine Prompts empfangen, wenn die Oberfläche nicht auf Englisch war ([#124](https://github.com/TED-H-com/multi-ai-chat/issues/124)). [Versionshinweise](./store/RELEASE-v0.5.2.md)

## Änderungen in v0.5.1

- **Antworten.** Nummerierte Listen, die etwa ein Codeblock unterbricht, behalten ihre Nummern, Text nach einer verschachtelten Liste bleibt an seiner Stelle, und Code in einem Schritt bleibt beim Export in diesem Schritt. Inhalte, die die Seite vor Screenreadern verbirgt, gelangen nicht in Antworten.
- **Senden und Stoppen.** ChatGPT und Grok überschreiben keinen Entwurf mehr, den die Seite beim Fokussieren des Editors wiederherstellt. Claude bricht einen Prompt, dessen Text in Anführungszeichen über mehrere Zeilen geht, nicht mehr als vorhandenen Entwurf ab. Vollständig transparente Bedienelemente und ausgeblendete Stopp-Schaltflächen von Claude werden ignoriert. Grok bestätigt Prompts, deren nummerierte Liste nicht bei 1 beginnt.
- **Tests.** Die CI testet das Release-ZIP in Chromium mit lokalen Anbieterseiten und führt bei jeder Änderung die Prüfung des Seitenpanels sowie die Seitenprüfungen für Gemini, ChatGPT und Grok aus. [Versionshinweise](./store/RELEASE-v0.5.1.md)

## Änderungen in v0.5.0

- **Verbindungen.** Nach bestätigtem Versand wird der Link auch bei einem Antwortfehler auf die neue Chat-URL aktualisiert. Eine Teilantwort oder ein Fehler allein reicht dafür nicht aus.
- **Versand.** Grok und Gemini prüfen die Eingabe im nativen Editor. Die Erweiterung schützt Entwürfe und sendet bei unklarem Ergebnis nicht automatisch erneut.
- **Verlauf.** Ein inaktives Panel lädt den geänderten Verlauf neu, sobald es wieder sichtbar ist oder den Fokus erhält. Beim Schließen startet es ausstehende Speichervorgänge sofort. Nutze immer nur ein Panel. Bei gleichzeitigen Änderungen gilt der zuletzt gespeicherte Stand.
- **Tests.** Chromium prüft zwei Runden mit lokalen Testseiten. Live-Tests mit angemeldeten Konten stehen aus. Meta AI bleibt experimentell und standardmäßig deaktiviert. [Versionshinweise](./store/RELEASE-v0.5.0.md)

## Die passende Version wählen

| Version | Geeignet für |
|---|---|
| **Browser-Erweiterung (dieses Repository)** | Ein kleines Chrome Side Panel für die Provider-Tabs, die du ohnehin verwendest |
| [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=de) | Getrennte Provider-Profile, fokussierte Live-WebViews, Snapshots, Replay, Checkpoints und Workflows mit lokalen Dateien |

Beide Versionen verwenden die Web-Sitzungen der Provider und benötigen keine Modell-API-Schlüssel.

## Highlights

- Eine Frage an ChatGPT, Claude, Gemini und Grok; der Bereitschaftsstatus jedes Providers ist vor dem Start sichtbar.
- Request-IDs isolieren verspätete Antworten. Stop bricht aktive Wartevorgänge ab und fordert die Provider-Seiten auf, die Generierung zu beenden.
- Bis zu 30 Gespräche werden lokal gespeichert, mit sicherer Markdown-Darstellung, Anschlussfragen und „Neuer Chat“.
- Oberfläche auf Englisch, traditionellem Chinesisch, Japanisch, Deutsch und Koreanisch.
- Helle, dunkle oder systemabhängige Darstellung mit WCAG-geprüftem Kontrast.
- Optionale Veröffentlichung auf HackMD mit dem eigenen Token, nur nach ausdrücklicher Auswahl.

## Modi und Wiederherstellung

| Modus | Ablauf |
|---|---|
| **Frei** | Parallel an alle ausgewählten und bereiten Provider senden |
| **Debatte** | Pro → Contra → Urteil → Synthese |
| **Beratung** | Zwei unabhängige Antworten → Prüfung → Endergebnis |
| **Coding** | Acht Schritte für Spezifikation, Review, Umsetzung, Tests, Überarbeitung und Abnahme |
| **Rundtisch** | Fünf Runden × vier KIs = zwanzig Beiträge |

Am Rundtisch kannst du einen Beitrag überspringen oder abbrechen. Jeder neue Versuch erhält eine eigene Anfrage-ID. Bei erfolgreichem oder unklarem Versand ist „Erneut versuchen“ deaktiviert. Bei manueller Wiederherstellung hast du vier Minuten Zeit für die Entscheidung.

Die automatische Wiederherstellung erlaubt pro Beitrag höchstens zwei Versuche einschließlich des ersten. Der Zähler bleibt bei einem Neustart des Service Workers erhalten. Scheitert das Speichern beim Start oder Fortsetzen oder das Löschen am Ende, endet der Lauf und du kannst die Verbindungen wieder ändern.

Alle fünf Dienste brauchen eine aktive Sendetaste. Die Erweiterung überspringt Tasten, die eindeutig zu einem anderen Eingabefeld gehören. Ein gemeinsamer Bereich ist kein Hindernis. Sie klickt einmal und prüft die Bestätigung. Nur bei Claude drückt sie stattdessen einmal Enter, wenn sie die Sendetaste nicht erkennt. Doppelt gesendet wird nie.

Die Sprache der Oberfläche bestimmt die Antwortsprache nicht. Vorrang haben ausdrückliche Sprach- oder Übersetzungswünsche, dann noch gültige Vorgaben aus diesem Chat und zuletzt die Sprache deiner Aufgabe. Zitate und frühere KI-Antworten dienen als Quellen. Im Auszug können ältere Nachrichten fehlen und lange Texte gekürzt sein.

Bei Grok bestätigt erst eine neue, zum Prompt passende Nutzernachricht den Versand. Auch ohne Bestätigung kann die Nachricht angekommen sein. Prüfe vor einer erneuten Frage den Chat bei Grok. Die Erweiterung wiederholt Anfragen mit unklarem Sendestatus nicht automatisch, überschreibt keine anderen Entwürfe und umgeht keine Nutzungslimits.

Bei Gemini fügt die Erweiterung den Text mit der Editorfunktion ein. Sie prüft den gesamten Prompt samt Zeilenumbrüchen und Leerzeichen und klickt einmal auf „Senden“. Ein anderer Entwurf, eine zurückgesetzte Eingabe, eine deaktivierte Schaltfläche oder ein unklarer Versand stoppen den Versuch. Die Erweiterung ändert das Editor-DOM nicht direkt und sendet bei Ungewissheit nicht erneut.

## Installation

### Chrome Web Store (empfohlen)

[Installiere Multi-AI Chat aus dem Chrome Web Store](https://chromewebstore.google.com/detail/multi-ai-chat/nomhpmmhkmolkmpkjfeainjoifkipdah). Chrome installiert freigegebene Updates automatisch; für die normale Nutzung ist dies die beste Option.

Der Chrome Web Store wird unabhängig von GitHub aktualisiert. Bis der Store-Workflow das Paket hochgeladen und Google es freigegeben hat, kann dort eine ältere Version stehen (bei Redaktionsschluss v0.3.0). [Anleitung zur Veröffentlichung](./store/PUBLISHING-RECOVERY.md)

### Manuelle oder Entwickler-Installation

Die ZIP-Datei aus GitHub Releases dient als manuelle Alternative und kann direkt als entpackte Erweiterung geladen werden; ein Build aus dem Quellcode ist nicht erforderlich.

> Lade v0.5.4 für die manuelle Installation von der [GitHub-Release-Seite](https://github.com/TED-H-com/multi-ai-chat/releases/tag/v0.5.4) herunter.

1. Lade [`multi-ai-chat-store-v0.5.4.zip`](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip) und die zugehörige [Prüfsummendatei](https://github.com/TED-H-com/multi-ai-chat/releases/download/v0.5.4/multi-ai-chat-store-v0.5.4.zip.sha256) herunter.
2. Prüfe das Archiv. Die erwartete SHA-256-Prüfsumme lautet `108a095b675bbfd0280ffccee7596e4579dc13b2e976bf73e0dc416e27457637`.

   ```powershell
   (Get-FileHash .\multi-ai-chat-store-v0.5.4.zip -Algorithm SHA256).Hash.ToLower()
   ```

   ```sh
   shasum -a 256 multi-ai-chat-store-v0.5.4.zip
   ```

3. Entpacke die ZIP-Datei in einen dauerhaften Ordner. Direkt darin befindet sich `manifest.json`.
4. Öffne `chrome://extensions`, aktiviere den **Entwicklermodus**, wähle **Entpackte Erweiterung laden** und gib den entpackten Ordner an.
5. Hefte **Multi-AI Chat** an. Öffne den Seitenbereich und die Seiten der Anbieter. Melde dich bei Bedarf an. „Bereit“ hängt von der Seite ab. Bei Grok können schon Bedienelemente für die laufende Antwort genügen, bei Meta AI ein aktives Eingabefeld für Gäste. Beim Senden kann eine Anmeldung nötig sein.

Exportiere vor dem Update wichtige Gespräche. Ersetze den Inhalt desselben Ordners und klicke unter `chrome://extensions` beim bestehenden Eintrag auf „Neu laden“. Das Manifest enthält keinen festen Schlüssel. Lädst du die Erweiterung aus einem anderen Ordner, erhält sie eine andere ID. Verlauf, Einstellungen und HackMD-Token werden dann nicht übernommen. Entfernst du den alten Eintrag, gehen seine lokalen Daten verloren.

### Aus dem Quellcode bauen

Du brauchst Chrome ab 114, Node.js ab 22.18, npm und Git. Die Veröffentlichungstests benötigen eine POSIX-Shell mit Bash, unzip und jq, das Packen des Archivs Python 3. Der Store-Client benötigt Bash ab 3.2, curl und jq.

```sh
git clone https://github.com/TED-H-com/multi-ai-chat.git
cd multi-ai-chat
npm ci
npm run verify
```

Lade anschließend den erzeugten Ordner `dist/` über `chrome://extensions`. Während der Entwicklung startest du `npm run dev`, lädst die Erweiterung dort neu und öffnest das Side Panel erneut.

## Verwendung

1. Wähle eine Workflow-Karte.
2. Im freien Modus bleiben alle vier Provider ausgewählt; nicht benötigte Provider kannst du abwählen.
3. Klappe **KI-Verbindungen** auf und öffne fehlende Provider oder melde dich an.
4. Gib die Frage im Seitenbereich ein und drücke Enter oder klicke auf **Senden**.
5. Verfolge den Workflow-Status; mit **Stopp** kannst du jederzeit abbrechen.
6. Stelle nach Abschluss weitere Fragen oder starte über das Menü einen **Neuen Chat**.

Lass das Side Panel geöffnet, solange ein serieller Workflow läuft.

## Bekannte Einschränkung

- **Microsoft Edge + Claude:** Edge kann die Ausführung der Erweiterung auf `claude.ai` blockieren. Die Claude-Karte bleibt dann bei „Öffnen“, das Symbol zeigt „Diese Erweiterung ist auf dieser Website nicht zulässig“, und der Websitezugriff lässt sich nicht freigeben. ChatGPT, Gemini und Grok sind nicht betroffen. Derselbe Build funktioniert in Google Chrome; Chrome ist daher die aktuelle Problemumgehung für Claude.
- **Ein Tab pro KI-Dienst:** Die Erweiterung arbeitet mit einem Tab pro Dienst. Wird dieser Tab geschlossen oder verlässt er die Website des Dienstes, wechselt die Erweiterung zu einem anderen geöffneten Tab desselben Dienstes. Dort kann ein anderer Chat geöffnet sein, und deine nächste Frage enthält dann auch den bisherigen Verlauf. Halte pro Dienst nur einen Tab offen oder prüfe vor dem Senden, welcher Chat geöffnet ist.

## Berechtigungen und Datenschutz

| Zugriff | Warum er benötigt wird |
|---|---|
| `sidePanel` | Zeigt die gesamte Bedienoberfläche an |
| `tabs` | Findet und fokussiert Provider-Tabs und verfolgt Laden, Navigation, Neuladen und Schließen; bei anderen Tabs wird nur die Adresse geprüft, um Provider-Tabs zu erkennen, ihr Inhalt wird nie gelesen |
| `scripting` | Injiziert ausschließlich die mitgelieferten Content Scripts erneut, wenn ein Provider-Tab schon vor dem Neuladen der Erweiterung geöffnet war oder sein Script entfernt wurde, führt ein leeres Script aus, das nur die aktuelle Seite eines Provider-Tabs erkennt, und registriert beim Aktivieren von Meta AI das mitgelieferte Meta-Script; Remote-Code wird nie ausgeführt |
| `storage` | Speichert Oberflächeneinstellungen, bis zu 30 lokale Gespräche und einen optionalen HackMD-Token auf deinem Gerät |
| Provider-Hosts | Gibt auf `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com` und `grok.com` Prompts ein, sendet sie und liest die sichtbaren Antworten für den gewählten Workflow |
| `meta.ai`, `www.meta.ai` | Optionaler Zugriff beim Aktivieren der experimentellen Meta AI |
| `api.hackmd.io` | Wird nur kontaktiert, nachdem du ausdrücklich **Veröffentlichen** gewählt hast, um mit deinem Token eine für Gäste lesbare Notiz anzulegen |

Prompts gehen direkt an die Seiten der Anbieter. Es gibt **keinen Multi-AI-Chat-Server, keine Analyse, kein Tracking, keine Werbung, keine Telemetrie und keine Modell-API-Schlüssel**. Nur vertrauenswürdige Teile der Erweiterung können das optionale HackMD-Token lesen. Es gelten die Datenschutzrichtlinien der Anbieter und von HackMD.

Bei Rückfragen können frühere Nachrichten von dir mitgesendet werden. Wenn du Empfänger änderst, einen neuen oder anderen Tab verwendest, einen Chat erneut öffnest oder ein Anbieter eine Runde verpasst hat, merkt sich das Panel für jeden Anbieter, ob er frühere Antworten braucht. Ist das bei einem Anbieter der Fall, können alle Empfänger dieser Frage denselben Auszug mit Antworten anderer KIs erhalten. Der Auszug umfasst höchstens 16 Nachrichten mit je bis zu 2.500 Zeichen und insgesamt bis zu 12.000 Zeichen. Workflows können Antworten eines Anbieters an einen anderen weitergeben. Wähle bei sensiblen Themen vor dem Empfängerwechsel „Neuer Chat“.

„Neuer Chat“ lässt das bisherige Gespräch im Verlauf. Zum Entfernen wähle es aus und klicke auf „Löschen“. Lokal bleiben bis zu 30 Chats gespeichert. Bei mehr als 7.500.000 Byte entfernt die Erweiterung automatisch ältere Chats. Ist der neueste Chat allein zu groß, kürzt sie ihn um die ältesten Nachrichten.

Lies die vollständige [Datenschutzrichtlinie](./store/PRIVACY.md).

## Entwicklung

```sh
npm run typecheck
npm run test
npm run build
npm run verify
npm audit
```

### Wichtige Module

- `src/background/service-worker.ts` Workflow-Steuerung, Trennung von Anfragen, Abbruch und Wiederherstellung von Tabs
- `src/content/base.ts` Prüfen der Eingabe, Versand und Zuordnung von Antworten
- `src/content/*.ts` Selektoren und Editorfunktionen der einzelnen Anbieter
- `src/sidepanel/` React-Oberfläche, lokale Sitzungen, Markdown, Designs und Lokalisierung
- `src/shared/` Gemeinsame Typen, Konstanten, Regeln für die Wiederherstellung, Fehler und Übersetzungen

Führe vor einem Pull Request `npm run verify` aus. Wenn eine Provider-Seite nicht mehr funktioniert, erstelle ein [Issue](https://github.com/TED-H-com/multi-ai-chat/issues) mit Provider und Browser-Version. Entferne zuvor Prompts, Antworten, Kontodaten und Tokens aus Screenshots oder Logs.

## Projekt und Danksagung

- [Offizielle Website](https://ted-h-com.github.io/multi-ai-chat/?lang=de)
- [GitHub Releases](https://github.com/TED-H-com/multi-ai-chat/releases)
- [Quellcode und Issue-Tracker](https://github.com/TED-H-com/multi-ai-chat)
- [Multi-AI Chat Desktop](https://ted-h-com.github.io/multi-ai-chat-desktop/?lang=de)
- [MIT-Lizenz](./LICENSE)

Gesponsert von [AI-Sister.com](https://ai-sister.com). Erstellt von Ted Huang ([TED@TED-H.com](mailto:TED@TED-H.com), [ted-h.com](https://ted-h.com)).

Besonderer Dank gilt [@DaveTseng2019](https://github.com/DaveTseng2019) für umfangreiche Beiträge zu v0.2.x: Zuverlässigkeit beim Senden und Empfangen, Verbindungswiederherstellung, lokalisierte Fehlerbehandlung, Dark Mode, Side-Panel-UX, das transparente Symbol und die Projektlizenz.

## Architektur der Anbieteranbindung

Der [Architekturleitfaden](./docs/provider-architecture.md) erklärt die Einrichtung der Anbieter, die Umgebungsvariablen für Tests und die Wiederherstellung nach Fehlern.
