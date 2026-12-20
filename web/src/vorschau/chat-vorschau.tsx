// Vorschau der Chat-Tabs ohne HQ-Server: Ein Attrappen-WebSocket spielt feste Beispiele ab und antwortet auf Eingaben.
// Nur über den Vite-Dev-Server erreichbar (/chat-vorschau.html); der Build nimmt nur index.html mit.
// Parameter: ?tabs=a,b  ?geteilt=1  ?richtung=laengs  (Tab s: Subagenten mit Karten und Freigabe aus dem Subagenten)
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { Bereich } from "../terminal/Bereich.tsx";
import { BILD_WERKZEUG, type BildStand, type ChatEintrag, type ChatVomClient, type ChatZustand } from "../terminal/chat-typen.ts";
import type { TerminalInfo } from "../terminal/typen.ts";
import { szenarioS } from "./subagenten.ts";

const BASIS = new Date(2026, 11, 19, 9, 14).getTime();
const min = (m: number, s = 0) => BASIS + m * 60_000 + s * 1000;
const ORDNER = "C:\\Users\\alaet\\OneDrive\\Desktop\\Arbeit\\Claude\\claude-hq";

const INFOS: Record<string, TerminalInfo> = {
  a: { id: "a", art: "chat", ordner: ORDNER, titel: "Chat-Ansicht bauen", sitzung: "s-a", start: min(0), ende: null, code: null, laeuft: true, modell: "opus", modus: "acceptEdits", wartet: "Write" },
  b: { id: "b", art: "chat", ordner: "C:\\Users\\alaet\\OneDrive\\Desktop\\Arbeit\\Claude\\axon-viewer", titel: "Rückfrage", sitzung: "s-b", start: min(0), ende: null, code: null, laeuft: true, modell: "sonnet", modus: "auto", wartet: "AskUserQuestion" },
  c: { id: "c", art: "chat", ordner: "C:\\Users\\alaet\\OneDrive\\Desktop\\Arbeit\\Claude\\pixelbuero", titel: "Neu", sitzung: null, start: min(0), ende: null, code: null, laeuft: true, modell: "fable", modus: "auto" },
  d: { id: "d", art: "chat", ordner: ORDNER, titel: "Beendet", sitzung: "s-d", start: min(0), ende: min(3), code: 0, laeuft: false, modell: "haiku", modus: "default" },
  e: { id: "e", art: "chat", ordner: ORDNER, titel: "Plan", sitzung: "s-e", start: min(0), ende: null, code: null, laeuft: true, modell: "fable", modus: "plan", wartet: "ExitPlanMode" },
  g: { id: "g", art: "chat", ordner: ORDNER, titel: "claude-hq", sitzung: "s-g", start: min(0), ende: null, code: null, laeuft: true, modell: "opus", modus: "default", wartet: "Bash" },
  s: { id: "s", art: "chat", ordner: ORDNER, titel: "Subagenten", sitzung: "s-s", start: min(0), ende: null, code: null, laeuft: true, modell: "fable", modus: "auto" },
  i: { id: "i", art: "chat", ordner: ORDNER, titel: "Bilder", sitzung: "s-i", start: min(0), ende: null, code: null, laeuft: true, modell: "fable", modus: "auto" },
  t: { id: "t", art: "claude", ordner: ORDNER, titel: "Claude im Terminal", sitzung: null, start: min(0), ende: null, code: null, laeuft: true },
  p: { id: "p", art: "powershell", ordner: ORDNER, titel: "PowerShell", sitzung: null, start: min(0), ende: null, code: null, laeuft: true },
};

const DATEI = `import { useState } from "react";

export function Zaehler() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
`;

const ANTWORT = `Hier sind die Bewertung und der Stand der Umsetzung.

## Bewertung

Die Chat-Ansicht trägt sich: **Zeitleiste**, Werkzeugzeilen und Freigaben lesen sich ruhig, auch bei langen Läufen. Offen sind nur Kleinigkeiten in \`Bereich.tsx\` und ein Wunsch an den [Vertrag](https://example.org/vertrag).

- **Rendern:** Einträge sind einzeln memoisiert, Deltas werden je Bild gebündelt.
- **Sicherheit:** Links nur mit \`http\`, \`https\` oder \`mailto\`, [das hier](javascript:alert(1)) bleibt ohne Ziel.
  - verschachtelte Liste, zweite Ebene
- **Tastatur:** Enter sendet, Umschalt+Enter macht eine neue Zeile.

### Messwerte

| Fall | Einträge | Bilder pro Sekunde | Bemerkung |
| --- | ---: | ---: | --- |
| Kurzer Lauf | 24 | 60 | ruhig |
| Langer Lauf mit Subagenten | 1.240 | 58 | Liste bleibt flüssig |
| Riesige Ausgabe | 3 | 60 | auf acht Zeilen begrenzt |

\`\`\`ts
const stand = anwenden(alt, ops); // eine Kopie je Bündel
setStand(stand);
\`\`\`

1. **Token tauschen:** neu anlegen, als Variable setzen, alten löschen.
2. **CI nachrüsten:** Repo für Repo mit deinem Okay.

> Soll ich danach mit dem Skill die CI für AXON Studio nachrüsten, lokal prüfen und committen, ohne zu pushen?`;

const LANGE_AUSGABE = Array.from({ length: 42 }, (_, i) => `web/src/terminal/datei-${String(i + 1).padStart(2, "0")}.tsx:${12 + i}:  const wert = berechne(${i});`).join("\n");

function szenarioA(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(0), text: "du brauchst nicht in outline schauen. Bau die Chat-Ansicht wie in bild1, aber in unseren Farben." },
    { id: "d1", art: "denken", zeit: min(0, 5), text: "Erst die Typen lesen, dann Xterm als Muster für den WebSocket. Danach Bereich und Schnellstart.", fertig: true },
    { id: "t1", art: "text", zeit: min(0, 9), text: "Ich lese zuerst den Vertrag und das bestehende Terminal.", fertig: true },
    { id: "w1", art: "werkzeug", zeit: min(0, 12), name: "Read", eingabe: { file_path: `${ORDNER}\\web\\src\\terminal\\chat-typen.ts` }, ergebnis: "1\t// Protokoll der Chat-Tabs\n2\texport const CHAT_MODELLE = [\"fable\", \"opus\", \"sonnet\", \"haiku\"] as const;\n3\t...", fehler: false, fertig: true },
    { id: "w2", art: "werkzeug", zeit: min(1), name: "Read", eingabe: { file_path: `${ORDNER}\\.env` }, ergebnis: "File is in a directory that is denied by your permission settings.", fehler: true, fertig: true },
    { id: "w3", art: "werkzeug", zeit: min(1, 20), name: "Grep", eingabe: { pattern: "art === \"claude\"", path: `${ORDNER}\\web\\src` }, ergebnis: LANGE_AUSGABE, fehler: false, fertig: true },
    { id: "w4", art: "werkzeug", zeit: min(2), name: "Edit", eingabe: {
      file_path: `${ORDNER}\\CLAUDE.md`,
      old_string: "Die Projektakte liegt in Obsidian unter `01 Projekte/02 Arbeit/01 AAS Editor/Plan.md` und\nist maszgeblich. Dieses Dokument\nbleibt kurz.",
      new_string: "Die Projektakte liegt in Outline bei der Projektakte des AXON Editors und ist maszgeblich.\nDieses Dokument\nbleibt kurz.",
    }, ergebnis: "The file has been updated successfully.", fehler: false, fertig: true },
    { id: "w5", art: "werkzeug", zeit: min(2, 30), name: "Bash", eingabe: { command: "npm run typecheck", description: "Typen prüfen" }, ergebnis: "> claude-hq@0.1.0 typecheck\n> tsc --noEmit", fehler: false, fertig: true },
    { id: "w6", art: "werkzeug", zeit: min(3), name: "Agent", eingabe: { description: "Fundstellen für art claude suchen", prompt: "Suche alle Stellen…", subagent_type: "erkunder" }, ergebnis: "Drei Fundstellen: Terminals.tsx Zeile 143, Bereich.tsx Zeile 60 und 66.", fehler: false, fertig: true },
    { id: "s1", art: "text", zeit: min(3, 5), eltern: "w6", text: "Ich suche in `web/src` nach allen Vergleichen mit der Tab-Art.", fertig: true },
    { id: "s2", art: "werkzeug", zeit: min(3, 8), eltern: "w6", name: "Glob", eingabe: { pattern: "web/src/**/*.tsx" }, ergebnis: "web/src/App.tsx\nweb/src/Schnellstart.tsx\nweb/src/ansichten/Terminals.tsx", fehler: false, fertig: true },
    { id: "s3", art: "werkzeug", zeit: min(3, 12), eltern: "w6", name: "Read", eingabe: { file_path: `${ORDNER}\\web\\src\\terminal\\Bereich.tsx` }, ergebnis: "…", fehler: false, fertig: true },
    { id: "w7", art: "werkzeug", zeit: min(4), name: "Write", eingabe: { file_path: `${ORDNER}\\web\\src\\Zaehler.tsx`, content: DATEI }, ergebnis: "File created successfully", fehler: false, fertig: true },
    { id: "f0", art: "freigabe", zeit: min(4, 2), werkzeug: "Bash", eingabe: { command: "git push origin main" }, titel: null, beschreibung: null, immerMoeglich: false, antwort: "ablehnen", ...OHNE },
    { id: "h1", art: "hinweis", zeit: min(4, 3), text: "Claude wurde neu gestartet, die Sitzung läuft weiter.", stufe: "info" },
    { id: "t2", art: "text", zeit: min(4, 10), text: ANTWORT, fertig: true },
    { id: "a1", art: "abschluss", zeit: min(4, 30), dauerMs: 272_400, ein: 134_212, aus: 8_311, fehler: false },
    { id: "n2", art: "nutzer", zeit: min(6), text: "Leg noch eine Datei hallo.txt an." },
    { id: "w8", art: "werkzeug", zeit: min(6, 4), name: "Write", eingabe: { file_path: `${ORDNER}\\hallo.txt`, content: "hi" }, ergebnis: null, fehler: false, fertig: false },
    { id: "f1", art: "freigabe", zeit: min(6, 5), werkzeug: "Write", eingabe: { file_path: `${ORDNER}\\hallo.txt`, content: LANG_INHALT }, titel: "Claude möchte hallo.txt anlegen", beschreibung: null, immerMoeglich: true, antwort: null, ...OHNE, werkzeugId: "w8" },
  ];
}

const OHNE = { werkzeugId: null, ohneKuerzel: false, pfad: null, antworten: null };
const LANG_INHALT = Array.from({ length: 40 }, (_, i) => `Zeile ${i + 1}: Inhalt der neuen Datei`).join("\n");

// Prüffall: Bilder und alles, was nachladen könnte, plus einzelne Zeilenumbrüche
const NACHLADEN = `Drei Punkte:
1: erster
2: zweiter
3: dritter

![Diagramm](https://example.com/a.png) und ![](https://example.com/leer.png)

<img src="https://example.com/b.png" alt="roh">
<img srcset="https://example.com/c.png 2x">
<picture><source srcset="https://example.com/d.png"><img src="https://example.com/e.png"></picture>
<video src="https://example.com/f.mp4" poster="https://example.com/g.png"></video>
<audio src="https://example.com/h.mp3"></audio>
<iframe src="https://example.com/i.html"></iframe>
<p style="background:url(https://example.com/j.png)">Absatz mit Stil</p>
<svg><image href="https://example.com/k.png"/></svg>
<table background="https://example.com/l.png"><tr><td>x</td></tr></table>
<input type="image" src="https://example.com/m.png">`;

function szenarioG(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(40), text: "Räum den Systemordner auf." },
    { id: "t1", art: "text", zeit: min(40, 2), text: NACHLADEN, fertig: true },
    { id: "wg", art: "werkzeug", zeit: min(40, 3), name: "Bash", eingabe: { command: "rm -r C:/Windows/Temp/alt" }, ergebnis: null, fehler: false, fertig: false },
    { id: "fg", art: "freigabe", zeit: min(40, 4), werkzeug: "Bash", eingabe: { command: "rm -r C:/Windows/Temp/alt" }, titel: null, beschreibung: "Löscht einen Ordner außerhalb des Projekts.", immerMoeglich: false, antwort: null, werkzeugId: "wg", ohneKuerzel: true, pfad: "C:\\Windows\\Temp\\alt", antworten: null },
  ];
}

function szenarioB(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(10), text: "Bau den Viewer auf Vuetify 4 um." },
    { id: "q0w", art: "werkzeug", zeit: min(9), name: "AskUserQuestion", eingabe: { questions: [{ question: "Welche Vuetify-Version?" }] }, ergebnis: "Vuetify 4", fehler: false, fertig: true },
    { id: "q0", art: "freigabe", zeit: min(9), werkzeug: "AskUserQuestion", titel: null, beschreibung: null, immerMoeglich: false, antwort: "erlauben", eingabe: {}, ...OHNE, werkzeugId: "q0w", antworten: { "Welche Vuetify-Version?": "Vuetify 4", "Mit Tests?": "Ja, Playwright" } },
    { id: "t1", art: "text", zeit: min(10, 8), text: "Bevor ich anfange, zwei Fragen zum Umfang.", fertig: true },
    { id: "q1w", art: "werkzeug", zeit: min(10, 9), name: "AskUserQuestion", eingabe: { questions: [] }, ergebnis: null, fehler: false, fertig: false },
    { id: "q1", art: "freigabe", zeit: min(10, 9), werkzeug: "AskUserQuestion", titel: null, beschreibung: null, immerMoeglich: false, antwort: null, ...OHNE, werkzeugId: "q1w", eingabe: {
      questions: [
        { question: "Welche Teile sollen umgebaut werden?", header: "Umfang", multiSelect: true, options: [
          { label: "Kopfzeile", description: "Navigation und Suche" }, { label: "Tabellen", description: "Alle Datentabellen" }, { label: "Dialoge" },
        ] },
        { question: "Wie gehen wir mit dem alten Theme um?", header: "Theme", multiSelect: false, options: [
          { label: "Übernehmen", description: "Farben und Abstände bleiben" }, { label: "Neu aufsetzen", description: "Mit dem HMI-Design" },
        ] },
      ],
    } },
  ];
}

function szenarioE(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(20), text: "Plan für den Export als PDF." },
    { id: "d1", art: "denken", zeit: min(20, 3), text: "", fertig: true },
    { id: "p1w", art: "werkzeug", zeit: min(21), name: "ExitPlanMode", eingabe: { plan: "…" }, ergebnis: null, fehler: false, fertig: false },
    { id: "p1", art: "freigabe", zeit: min(21), werkzeug: "ExitPlanMode", titel: null, beschreibung: null, immerMoeglich: false, antwort: null, ...OHNE, werkzeugId: "p1w", eingabe: {
      plan: "## Plan\n\n1. **Typst-Vorlage** aus dem Handbuch übernehmen\n2. Export-Knopf in der Kopfzeile\n3. Test mit drei Beispieldateien\n\nNicht dabei: Druckvorschau im Browser.",
    } },
  ];
}

function szenarioD(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(30), text: "Starte die Tests." },
    { id: "w1", art: "werkzeug", zeit: min(30, 4), name: "PowerShell", eingabe: { command: "npm test" }, ergebnis: "Prozess beendet", fehler: true, fertig: true },
    { id: "h1", art: "hinweis", zeit: min(30, 6), text: "Claude ist unerwartet beendet worden (Code 1).", stufe: "fehler" },
    { id: "a1", art: "abschluss", zeit: min(30, 6), dauerMs: 6_200, ein: 2_300, aus: 120, fehler: true },
    { id: "n2", art: "nutzer", zeit: min(31), text: "Nochmal, aber stopp gleich wieder." },
    { id: "h2", art: "hinweis", zeit: min(31, 2), text: "Abgebrochen.", stufe: "info" },
  ];
}

// Tab i: Bildkarte in allen Zuständen. Das Bild unter /api/bilder gibt es ohne Server nicht, siehe BILD_ATTRAPPE.
const BILD_ID = "3f2b8c1e-5a6d-4e7f-9b0a-1c2d3e4f5a6b";
const BILD_PROMPT = "Ein futuristisches Kommandozentrum bei Nacht, Glas-Paneele, cyanfarbene Neonlinien, Blick von oben";
function szenarioI(): ChatEintrag[] {
  const bild = (schritt: BildStand["schritt"], extra: Partial<BildStand> = {}): BildStand =>
    ({ schritt, start: Date.now() - 12_000, dauer: null, modell: "gpt-image-2", id: null, name: "kommandozentrum", fehler: null, ...extra });
  const w = (id: string, m: number, b: BildStand | undefined, fertig: boolean, fehler = false): ChatEintrag =>
    ({ id, art: "werkzeug", zeit: min(m), name: BILD_WERKZEUG, eingabe: { prompt: BILD_PROMPT, name: "kommandozentrum" }, ergebnis: null, fehler, fertig, bild: b });
  return [
    { id: "n1", art: "nutzer", zeit: min(0), text: "Mach mir vier Bilder fürs Titelbild, ein Zustand pro Karte." },
    w("b0", 1, undefined, false),
    w("b1", 2, bild("zeichnet"), false),
    w("b2", 3, bild("fertig", { dauer: 29_400, id: BILD_ID }), true),
    w("b3", 4, bild("fehler", { dauer: 4_100, fehler: "ChatGPT ist nicht angemeldet (codex login)" }), true, true),
  ];
}

const START: Record<string, () => ChatEintrag[]> = { i: szenarioI, s: szenarioS, a: szenarioA, b: szenarioB, c: () => [], d: szenarioD, e: szenarioE, g: szenarioG };

// Attrappe für WebSocket: gleiche Oberfläche, wie Chat.tsx sie nutzt
class Attrappe {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  private tab: string;
  private eintraege: ChatEintrag[];
  private zustand: ChatZustand;
  private n = 0;
  private timer: ReturnType<typeof setTimeout>[] = [];

  constructor(url: string) {
    this.tab = /\/api\/terminals\/([^/]+)\/ws/.exec(url)?.[1] ?? "a";
    this.eintraege = (START[this.tab] ?? (() => []))();
    const arbeitet = this.tab === "a" || this.tab === "b" || this.tab === "e" || this.tab === "g" || this.tab === "s";
    this.zustand = { arbeitet, modell: INFOS[this.tab]?.modell ?? "opus", modus: INFOS[this.tab]?.modus ?? "default" };
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
      this.raus({ typ: "verlauf", info: INFOS[this.tab], chat: { eintraege: this.eintraege, zustand: this.zustand } });
    }, 30);
  }
  private raus(n: unknown) { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(n) }); }
  private spaeter(ms: number, f: () => void) { this.timer.push(setTimeout(f, ms)); }
  private zustandSetzen(z: Partial<ChatZustand>) {
    this.zustand = { ...this.zustand, ...z };
    this.raus({ typ: "chat", op: "zustand", zustand: this.zustand });
    // Wie der echte Server: Modell und Modus gehen auch an die Tab-Liste (Marke am Tab)
    const i = INFOS[this.tab];
    if (i) this.raus({ typ: "info", info: { ...i, modell: this.zustand.modell, modus: this.zustand.modus } });
  }
  private neu(e: ChatEintrag) { this.raus({ typ: "chat", op: "neu", eintrag: e }); }
  private aendern(id: string, felder: Partial<ChatEintrag>) { this.raus({ typ: "chat", op: "aendern", id, felder }); }

  /** Streamt einen Text in kleinen Stücken, wie das SDK es tut */
  private streamen(text: string, nach: number, fertig: () => void) {
    const id = `live-${++this.n}`;
    this.spaeter(nach, () => {
      this.neu({ id, art: "text", zeit: Date.now(), text: "", fertig: false });
      const stuecke = text.match(/[\s\S]{1,6}/g) ?? [];
      stuecke.forEach((s, i) => this.spaeter(i * 8, () => this.raus({ typ: "chat", op: "delta", id, text: s })));
      this.spaeter(stuecke.length * 8 + 40, () => { this.aendern(id, { fertig: true }); fertig(); });
    });
  }

  send(roh: string) {
    const n = JSON.parse(roh) as ChatVomClient;
    console.info("[Attrappe] Seite sendet", n);
    if (n.typ === "modell" || n.typ === "modus") { this.spaeter(80, () => this.zustandSetzen(n.typ === "modell" ? { modell: n.modell } : { modus: n.modus })); return; }
    if (n.typ === "abbrechen") {
      this.timer.forEach(clearTimeout); this.timer = [];
      this.zustandSetzen({ arbeitet: false });
      this.neu({ id: `h-${++this.n}`, art: "hinweis", zeit: Date.now(), text: "Abgebrochen.", stufe: "info" });
      return;
    }
    if (n.typ === "freigabe") {
      this.spaeter(60, () => {
        this.aendern(n.id, n.antworten ? { antwort: n.antwort, antworten: n.antworten } : { antwort: n.antwort });
        if (n.id === "f1") this.aendern("w8", n.antwort === "ablehnen" ? { ergebnis: "Abgelehnt.", fehler: true, fertig: true } : { ergebnis: "File created successfully", fertig: true });
        this.streamen(n.antwort === "ablehnen" ? "Gut, ich lasse die Datei weg." : "Erledigt. Die Datei liegt im Projektordner.", 200, () => {
          this.neu({ id: `a-${++this.n}`, art: "abschluss", zeit: Date.now(), dauerMs: 3_400, ein: 1_820, aus: 64, fehler: false });
          this.zustandSetzen({ arbeitet: false });
        });
      });
      return;
    }
    if (n.typ === "nachricht" && n.text.startsWith("freigabe")) {
      // Prüffall: Die Freigabe kommt sofort nach dem Senden, während das Feld leer ist und den Fokus hat
      this.neu({ id: `n-${++this.n}`, art: "nutzer", zeit: Date.now(), text: n.text });
      this.zustandSetzen({ arbeitet: true });
      const wid = `w-${++this.n}`;
      this.spaeter(30, () => {
        this.neu({ id: wid, art: "werkzeug", zeit: Date.now(), name: "Bash", eingabe: { command: "git reset --hard" }, ergebnis: null, fehler: false, fertig: false });
        this.neu({ id: `f-${wid}`, art: "freigabe", zeit: Date.now(), werkzeug: "Bash", eingabe: { command: "git reset --hard" }, titel: null, beschreibung: null, immerMoeglich: false, antwort: null, werkzeugId: wid, ohneKuerzel: false, pfad: null, antworten: null });
      });
      return;
    }
    if (n.typ === "nachricht") {
      this.neu({ id: `n-${++this.n}`, art: "nutzer", zeit: Date.now(), text: n.text });
      this.zustandSetzen({ arbeitet: true });
      const did = `d-${++this.n}`;
      this.spaeter(200, () => this.neu({ id: did, art: "denken", zeit: Date.now(), text: "", fertig: false }));
      this.spaeter(250, () => this.raus({ typ: "chat", op: "delta", id: did, text: "Kurz überlegen, was gemeint ist. " }));
      this.spaeter(700, () => this.aendern(did, { fertig: true }));
      const wid = `w-${++this.n}`;
      this.spaeter(800, () => this.neu({ id: wid, art: "werkzeug", zeit: Date.now(), name: "Bash", eingabe: { command: "git status --short" }, ergebnis: null, fehler: false, fertig: false }));
      this.spaeter(1600, () => this.aendern(wid, { ergebnis: " M web/src/terminal/Bereich.tsx\n?? web/src/terminal/Chat.tsx", fertig: true }));
      this.streamen(ANTWORT, 1700, () => {
        this.neu({ id: `a-${++this.n}`, art: "abschluss", zeit: Date.now(), dauerMs: 12_840, ein: 52_311, aus: 1_204, fehler: false });
        this.zustandSetzen({ arbeitet: false });
      });
    }
  }
  close() { this.timer.forEach(clearTimeout); this.readyState = 3; }
}
(window as unknown as { WebSocket: unknown }).WebSocket = Attrappe;

// Ohne HQ-Server liefert /api/bilder/<id> nichts: Schlägt das Laden fehl, tritt ein Beispielbild an die Stelle.
const BILD_ATTRAPPE = "data:image/svg+xml;utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="1024" viewBox="0 0 1536 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a0f1e"/><stop offset="1" stop-color="#2a1a5e"/></linearGradient></defs><rect width="1536" height="1024" fill="url(#g)"/><g fill="none" stroke="#5ee6ff" stroke-width="3" opacity=".8"><circle cx="768" cy="512" r="260"/><circle cx="768" cy="512" r="170"/><path d="M200 800 L768 512 L1340 800 M768 512 V120"/></g><circle cx="768" cy="512" r="16" fill="#9b7bff"/></svg>`);
window.addEventListener("error", (ev) => {
  const t = ev.target;
  if (t instanceof HTMLImageElement && t.src.includes("/api/bilder/") && t.src !== BILD_ATTRAPPE) t.src = BILD_ATTRAPPE;
}, true);

function Vorschau() {
  const q = new URLSearchParams(location.search);
  const tabs = (q.get("tabs") ?? "a,b,c,d,e,t,p").split(",").filter((t) => INFOS[t]);
  const geteilt = q.get("geteilt") === "1";
  const laengs = q.get("richtung") === "laengs";
  const [liste, setListe] = useState(() => tabs.map((t) => INFOS[t]!));
  const [aktiv, setAktiv] = useState<[string | null, string | null]>([liste[0]?.id ?? null, liste[1]?.id ?? null]);
  const [seite, setSeite] = useState(0);
  const [fokus, setFokus] = useState(0);
  const seiten = geteilt ? [0, 1] : [0];
  const von = (s: number) => (geteilt ? liste.filter((_, i) => i % 2 === s) : liste);

  return (
    <div className="p-6">
      <section className={`glas flex h-[calc(100vh-3rem)] overflow-hidden ${laengs ? "flex-col" : "flex-row"}`} aria-label="Terminal">
        {seiten.map((s) => (
          <div key={s} className={`flex min-h-0 min-w-0 flex-1 ${s === 1 ? (laengs ? "border-t-[6px]" : "border-l-[6px]") + " border-linie" : ""}`}>
            <Bereich tabs={von(s)} aktivId={aktiv[s] ?? von(s)[0]?.id ?? null} istAktiv={seite === s} geteilt={geteilt} fokus={fokus}
              onWaehlen={(id) => { setAktiv((a) => (s === 0 ? [id, a[1]] : [a[0], id])); setFokus((f) => f + 1); }}
              onSchliessen={(id) => setListe((l) => l.filter((t) => t.id !== id))} onUmbenennen={() => {}} onVerschieben={() => {}}
              onFortsetzen={async (id) => {
                // wie der echte Aufruf: dauert einen Moment
                console.info("[Attrappe] Fortsetzen", id);
                await new Promise((r) => setTimeout(r, 600));
                setListe((l) => l.map((t) => (t.id === id ? { ...t, laeuft: true } : t)));
              }}
              onInfo={(i) => setListe((l) => l.map((t) => (t.id === i.id ? i : t)))} onEnde={() => {}} onWeg={() => {}}
              onBereichAktiv={() => setSeite(s)} onAblegen={() => {}} onNeu={() => {}} onMehr={() => {}} />
          </div>
        ))}
      </section>
    </div>
  );
}

createRoot(document.getElementById("app")!).render(<StrictMode><Vorschau /></StrictMode>);
