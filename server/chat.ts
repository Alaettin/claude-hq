// Chat-Tabs: Claude läuft ohne Terminal über das Agent SDK, die Seite bekommt normalisierte Ereignisse (Vertrag: web/src/terminal/chat-typen.ts).
// Dieses Modul kennt weder Fastify noch WebSocket: Rückrufe nach außen, Abfragefunktion austauschbar (Tests).
import { createSdkMcpServer, query, getSessionMessages, tool } from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";
import { BILD_MODELL, bildPfad, erzeugeBild } from "./bild.ts";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { BILDER_MAX, BILD_BYTES_MAX, BILD_WERKZEUG, CHAT_BILDTYPEN, CHAT_MODELLE, CHAT_MODI, typAusBytes } from "../web/src/terminal/chat-typen.ts";
import type {
  BildSchritt, BildStand, ChatBild, ChatEintrag, ChatModell, ChatModus, ChatVomServer, ChatZustand, FreigabeAntwort, FreigabeEintrag, WerkzeugEintrag,
} from "../web/src/terminal/chat-typen.ts";

export type ChatOp = Extract<ChatVomServer, { typ: "chat" }>;
// Rohe SDK-Nachrichten: bewusst lose typisiert, das SDK hat viele Nachrichtenarten und wir lesen nur wenige Felder
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Roh = { [k: string]: any };

export const PUFFER_EINTRAEGE = 3000;
export const ERGEBNIS_MAX = 20_000;
export const NACHRICHT_MAX = 100_000;
/** Bilder eines geladenen Verlaufs, die zusammen höchstens an den Browser gehen (neueste zuerst, in base64-Zeichen), der Rest wird Platzhalter */
export const VERLAUF_BILDER_MAX = 30 * 1024 * 1024;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const bildTyp = (t: unknown): t is ChatBild["typ"] => (CHAT_BILDTYPEN as readonly unknown[]).includes(t);
/** Buffer.from schneidet ungültiges base64 still ab, darum Zeichensatz und Länge vorher prüfen */
const base64Gueltig = (d: unknown): d is string => typeof d === "string" && d.length > 0 && d.length % 4 === 0 && BASE64.test(d);
const base64Bytes = (d: string) => (d.length / 4) * 3 - (d.endsWith("==") ? 2 : d.endsWith("=") ? 1 : 0);

/**
 * Hält die Bilder der Einträge unter einer Gesamtgröße: von neu nach alt gezählt, was nicht mehr passt, wird Platzhalter
 * (leere daten). Ändert die Einträge an Ort und Stelle. Gilt für den lebenden Puffer wie für einen geladenen Verlauf.
 */
export function bilderBegrenzen(eintraege: ChatEintrag[], max = VERLAUF_BILDER_MAX) {
  let rest = max;
  for (let i = eintraege.length - 1; i >= 0; i--) {
    const e = eintraege[i]!;
    if (e.art !== "nutzer" || !e.bilder) continue;
    e.bilder = e.bilder.map((b) => {
      if (!b.daten) return b;
      if (b.daten.length > rest) return { typ: b.typ, daten: "" };
      rest -= b.daten.length;
      return b;
    });
  }
}

/** Prüft die Bilder einer Nachricht; Ergebnis ist die bereinigte Liste oder ein Hinweistext */
export function pruefeBilder(bilder: unknown): { bilder: ChatBild[] } | { fehler: string } {
  if (bilder == null) return { bilder: [] };
  if (!Array.isArray(bilder)) return { fehler: "Nachricht abgelehnt: Bilder in ungültigem Format" };
  if (bilder.length > BILDER_MAX) return { fehler: `Nachricht abgelehnt: höchstens ${BILDER_MAX} Bilder je Nachricht` };
  const aus: ChatBild[] = [];
  for (const [i, b] of bilder.entries()) {
    const n = i + 1;
    if (!b || typeof b !== "object" || !bildTyp((b as ChatBild).typ)) return { fehler: `Nachricht abgelehnt: Bild ${n} hat kein erlaubtes Format (PNG, JPEG, GIF oder WebP)` };
    const daten = (b as ChatBild).daten;
    if (!base64Gueltig(daten)) return { fehler: `Nachricht abgelehnt: Bild ${n} ist beschädigt` };
    if (base64Bytes(daten) > BILD_BYTES_MAX) return { fehler: `Nachricht abgelehnt: Bild ${n} ist größer als ${BILD_BYTES_MAX / 1024 / 1024} MB` };
    // Der Inhalt muss zum angegebenen Typ passen (Magic Bytes der ersten 12 Bytes), sonst lehnt die API die ganze Anfrage ab
    if (typAusBytes(Buffer.from(daten.slice(0, 16), "base64")) !== (b as ChatBild).typ) return { fehler: `Nachricht abgelehnt: Bild ${n} passt nicht zu seinem Format (${(b as ChatBild).typ})` };
    aus.push({ typ: (b as ChatBild).typ, daten });
  }
  return { bilder: aus };
}

/** Dateiname für den Download: nur harmlose Zeichen, höchstens 60, sonst "bild" */
export const bildName = (n: unknown) => {
  const s = (typeof n === "string" ? n : "").replace(/[^A-Za-z0-9äöüÄÖÜß _-]/g, "").trim().slice(0, 60).trim();
  return s || "bild";
};

const zuText = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((b: Roh) => (typeof b === "string" ? b : typeof b?.text === "string" ? b.text : "")).filter(Boolean).join("\n");
  return v == null ? "" : JSON.stringify(v);
};
// Farb- und Steuersequenzen (CSI, OSC) gehören nicht in den Chat
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const ohneAnsi = (s: string) => s.replace(ANSI, "");
const kuerzen = (s: string) => (s.length > ERGEBNIS_MAX ? `${s.slice(0, ERGEBNIS_MAX)}\n… (gekürzt, ${s.length - ERGEBNIS_MAX} Zeichen mehr)` : s);

// ---------------------------------------------------------------------------------------------------------------------
// Normalisierung: SDK-Nachrichten → Einträge und Operationen. Hält den Puffer der Einträge.
// ---------------------------------------------------------------------------------------------------------------------
const HUELLE = /<(command-name|command-message|command-args|local-command-stdout|local-command-caveat|system-reminder)>[\s\S]*?<\/\1>/g;

const HINTERGRUND_FAEHIG = new Set(["Bash", "PowerShell", "Agent", "Task"]);

export class ChatLog {
  eintraege: ChatEintrag[];
  zustand: ChatZustand;
  private index = new Map<string, ChatEintrag>();
  private zaehler = 0;
  private aktuell = new Map<string, string>(); // Eltern-Schlüssel → message.id der laufenden Nachricht
  private bloecke = new Map<string, string>(); // `${msgId}#${index}` → Eintrags-ID
  private gestreamt = new Map<string, { id: string; art: "text" | "denken"; final: boolean }[]>();
  /** Gesetzt nach eigenem Abbruch: das folgende result (meist is_error) soll keinen Fehler zeigen */
  eigenerAbbruch = false;
  /**
   * Rückfall, wenn die CLI keine Zustandsereignisse liefert: Zahl der Nachrichten ohne result, arbeitet endet bei 0.
   * Maßgeblich ist session_state_changed (idle setzt alles zurück): ein Zwischenruf wird zwischen Werkzeugschritten
   * in den laufenden Zug eingebaut (zwei Nachrichten, ein result), dann bliebe der Zähler hängen.
   */
  offen = 0;
  /** Zwischen init und result: Claude hat die Nachricht des Zuges schon übernommen */
  zugLaeuft = false;
  /** Sobald die CLI Zustandsereignisse liefert, beendet nur noch idle (nicht das result) den Lauf: Hintergrund-Agenten laufen danach weiter */
  private zustandGesehen = false;
  /** Modi, die Claude gemeldet hat und die HQ nicht kennt: je Wert nur ein Hinweis */
  private fremdeModi = new Set<string>();

  constructor(zustand: ChatZustand, eintraege: ChatEintrag[] = []) {
    this.zustand = { ...zustand };
    this.eintraege = [...eintraege];
    for (const e of this.eintraege) this.index.set(e.id, e);
    bilderBegrenzen(this.eintraege);
  }

  nextId(praefix: string) { return `${praefix}${++this.zaehler}-${Date.now().toString(36)}`; }
  hole(id: string) { return this.index.get(id); }

  neu(e: ChatEintrag): ChatOp {
    this.eintraege.push(e);
    this.index.set(e.id, e);
    while (this.eintraege.length > PUFFER_EINTRAEGE) this.index.delete(this.eintraege.shift()!.id);
    // Speicher: der Puffer hält Bilder nur bis zur Gesamtgrenze, die ältesten werden Platzhalter.
    // Die Seite bekommt den Eintrag noch vollständig (Kopie vor dem Begrenzen), erst ein neuer Verlauf zeigt die Platzhalter.
    if (e.art === "nutzer" && e.bilder?.length) {
      const voll = { ...e };
      bilderBegrenzen(this.eintraege);
      return { typ: "chat", op: "neu", eintrag: voll };
    }
    return { typ: "chat", op: "neu", eintrag: e };
  }
  delta(id: string, text: string): ChatOp | null {
    const e = this.index.get(id);
    if (!e || !text || (e.art !== "text" && e.art !== "denken")) return null;
    e.text += text;
    return { typ: "chat", op: "delta", id, text };
  }
  aendern(id: string, felder: Partial<ChatEintrag>): ChatOp | null {
    const e = this.index.get(id);
    if (!e) return null;
    Object.assign(e, felder);
    return { typ: "chat", op: "aendern", id, felder };
  }
  zustandSetzen(teil: Partial<ChatZustand>): ChatOp {
    Object.assign(this.zustand, teil);
    return { typ: "chat", op: "zustand", zustand: { ...this.zustand } };
  }

  private basis(msg: Roh) { return { zeit: Date.now(), eltern: (msg.parent_tool_use_id as string | null | undefined) ?? null }; }

  /** Eine SDK-Nachricht (live) oder Transkript-Nachricht (verlauf) in Operationen übersetzen */
  verarbeite(msg: Roh, verlauf = false): ChatOp[] {
    const ops: ChatOp[] = [];
    const add = (o: ChatOp | null) => { if (o) ops.push(o); };
    switch (msg?.type) {
      case "stream_event": this.stream(msg, add); break;
      case "assistant": this.assistant(msg, add); break;
      case "user": this.nutzer(msg, add, verlauf); break;
      case "result": this.ergebnis(msg, add); break;
      case "system": this.system(msg, add); break;
      default: break;
    }
    return ops;
  }

  // Claude kann den Modus selbst wechseln (etwa nach angenommenem Plan): status und init tragen den aktuellen Wert
  private system(msg: Roh, add: (o: ChatOp | null) => void) {
    if (msg.subtype === "session_state_changed") {
      this.zustandGesehen = true;
      if (msg.state === "running" && !this.zustand.arbeitet) add(this.zustandSetzen({ arbeitet: true }));
      else if (msg.state === "idle") {
        this.offen = 0;
        this.zugLaeuft = false;
        for (const op of this.offeneSchliessen()) add(op);
        for (const op of this.eingereihtLoesen()) add(op);
        if (this.zustand.arbeitet) add(this.zustandSetzen({ arbeitet: false }));
      }
      return;
    }
    if (msg.subtype === "init") this.zugLaeuft = true;
    // Jeder Zug beginnt mit init: eine nach Abbruch eingereihte Nachricht läuft damit als eigener Zug an
    if (msg.subtype === "init" && this.offen > 0 && !this.zustand.arbeitet) add(this.zustandSetzen({ arbeitet: true }));
    if (msg.subtype !== "status" && msg.subtype !== "init") return;
    const m = msg.permissionMode;
    if (typeof m !== "string" || m === this.zustand.modus) return;
    if (!(CHAT_MODI as readonly string[]).includes(m)) {
      if (this.fremdeModi.has(m)) return;
      this.fremdeModi.add(m);
      add(this.hinweis(`Claude meldet den Modus „${m}“, den HQ nicht kennt. Die Anzeige unten stimmt dann nicht.`, "fehler"));
      return;
    }
    // Beim Start gilt der gemeldete Modus (etwa wenn auto nicht verfügbar ist), und das soll man sehen
    if (msg.subtype === "init") add(this.hinweis(`Claude ist im Modus „${m}“ gestartet, angefordert war „${this.zustand.modus}“.`));
    add(this.zustandSetzen({ modus: m as ChatModus }));
  }

  private stream(msg: Roh, add: (o: ChatOp | null) => void) {
    const ev = msg.event as Roh | undefined;
    if (!ev) return;
    const eltern = (msg.parent_tool_use_id as string | null | undefined) ?? "";
    if (ev.type === "message_start") {
      // Eine neue Antwort der Hauptebene kennt alle bis dahin geschickten Zwischenrufe
      if (!eltern) for (const op of this.eingereihtLoesen()) add(op);
      const mid = ev.message?.id as string | undefined;
      if (mid) {
        // Die vorige Nachricht dieser Ebene ist durch; ihre Merker werden nicht mehr gebraucht
        const alt = this.aktuell.get(eltern);
        if (alt && alt !== mid) this.vergiss(alt);
        this.aktuell.set(eltern, mid); this.gestreamt.set(mid, []);
      }
      return;
    }
    const mid = (msg.api_message_id as string | undefined) ?? this.aktuell.get(eltern);
    if (!mid) return;
    if (ev.type === "content_block_start") {
      const b = ev.content_block as Roh | undefined;
      const i = ev.index as number;
      if (!b) return;
      if (b.type === "text" || b.type === "thinking") {
        const art = b.type === "text" ? "text" : "denken";
        const id = `${mid}:${i}`;
        if (this.index.has(id)) return;
        const text = typeof (b.type === "text" ? b.text : b.thinking) === "string" ? (b.type === "text" ? b.text : b.thinking) : "";
        this.bloecke.set(`${mid}#${i}`, id);
        const liste = this.gestreamt.get(mid) ?? [];
        liste.push({ id, art, final: false });
        this.gestreamt.set(mid, liste);
        add(this.neu({ id, art, text, fertig: false, ...this.basis(msg) } as ChatEintrag));
      } else if (b.type === "tool_use" && typeof b.id === "string" && !this.index.has(b.id)) {
        add(this.neu({ id: b.id, art: "werkzeug", name: String(b.name ?? ""), eingabe: null, ergebnis: null, fehler: false, fertig: false, ...this.basis(msg) }));
      }
    } else if (ev.type === "content_block_delta") {
      const id = this.bloecke.get(`${mid}#${ev.index}`);
      if (!id) return;
      const d = ev.delta as Roh | undefined;
      if (d?.type === "text_delta") add(this.delta(id, String(d.text ?? "")));
      else if (d?.type === "thinking_delta") add(this.delta(id, String(d.thinking ?? "")));
    } else if (ev.type === "content_block_stop") {
      const id = this.bloecke.get(`${mid}#${ev.index}`);
      if (id) { add(this.aendern(id, { fertig: true } as Partial<ChatEintrag>)); this.bloecke.delete(`${mid}#${ev.index}`); }
    }
  }

  private vergiss(mid: string) {
    this.gestreamt.delete(mid);
    for (const k of this.bloecke.keys()) if (k.startsWith(`${mid}#`)) this.bloecke.delete(k);
  }

  private assistant(msg: Roh, add: (o: ChatOp | null) => void) {
    const mid = (msg.message?.id as string | undefined) ?? this.nextId("m");
    const inhalt: Roh[] = Array.isArray(msg.message?.content) ? msg.message.content : [];
    for (const b of inhalt) {
      if (b?.type === "text" || b?.type === "thinking") {
        const art = b.type === "text" ? "text" : "denken";
        const text = String(b.type === "text" ? b.text ?? "" : b.thinking ?? "");
        const vorhanden = this.gestreamt.get(mid)?.find((g) => g.art === art && !g.final);
        if (vorhanden) {
          vorhanden.final = true;
          add(this.aendern(vorhanden.id, (text ? { text, fertig: true } : { fertig: true }) as Partial<ChatEintrag>));
        } else {
          add(this.neu({ id: `${mid}:${this.nextId("a")}`, art, text, fertig: true, ...this.basis(msg) } as ChatEintrag));
        }
      } else if (b?.type === "tool_use" && typeof b.id === "string") {
        const eingabe = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
        if (this.index.has(b.id)) add(this.aendern(b.id, { eingabe } as Partial<WerkzeugEintrag>));
        else add(this.neu({ id: b.id, art: "werkzeug", name: String(b.name ?? ""), eingabe, ergebnis: null, fehler: false, fertig: false, ...this.basis(msg) }));
      }
    }
  }

  private nutzer(msg: Roh, add: (o: ChatOp | null) => void, verlauf: boolean) {
    const c = msg.message?.content;
    const bloecke: Roh[] = Array.isArray(c) ? c : [];
    for (const b of bloecke) {
      if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
      add(this.aendern(b.tool_use_id, { ergebnis: kuerzen(ohneAnsi(zuText(b.content))), fehler: !!b.is_error, fertig: true } as Partial<WerkzeugEintrag>));
      if (verlauf && !b.is_error) add(this.bildAusErgebnis(b.tool_use_id));
    }
    // Live legt `nachricht()` den Nutzer-Eintrag selbst an; nur aus dem Transkript kommt er hier
    if (!verlauf || msg.isMeta) return;
    const roh = (typeof c === "string" ? c : bloecke.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n")).trim();
    if (/^\[Request interrupted by user/.test(roh)) { add(this.hinweis("Abgebrochen")); return; }
    // Hüllen von Befehlen und Systemhinweisen sind kein Nutzertext
    const text = roh.replace(HUELLE, "").trim();
    // Bildblöcke mit base64-Quelle übernehmen, jede andere Quelle (url, file) und Beschädigtes als Platzhalter
    const bilder: ChatBild[] = bloecke.filter((b) => b?.type === "image").map((b) => {
      const q = b.source;
      return q?.type === "base64" && bildTyp(q.media_type) && base64Gueltig(q.data) ? { typ: q.media_type, daten: q.data } : { typ: "image/png" as const, daten: "" };
    });
    if (text || bilder.length) add(this.neu({ id: this.nextId("n"), art: "nutzer", text, ...(bilder.length ? { bilder } : {}), ...this.basis(msg) }));
  }

  /** Aus dem Transkript: UUID aus dem Ergebnistext des Bildwerkzeugs lesen, das Bild zeigen, wenn die Datei noch da ist */
  private bildAusErgebnis(id: string): ChatOp | null {
    const e = this.index.get(id);
    if (e?.art !== "werkzeug" || e.name !== BILD_WERKZEUG || e.bild) return null;
    const uuid = e.ergebnis?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0];
    if (!uuid || !existsSync(bildPfad(uuid))) return null;
    const name = typeof e.eingabe?.name === "string" ? bildName(e.eingabe.name) : "bild";
    return this.aendern(id, { bild: { schritt: "fertig", start: e.zeit, dauer: null, modell: BILD_MODELL, id: uuid, name, fehler: null } } as Partial<WerkzeugEintrag>);
  }

  private ergebnis(msg: Roh, add: (o: ChatOp | null) => void) {
    const eigen = this.eigenerAbbruch;
    this.eigenerAbbruch = false;
    this.zugLaeuft = false;
    // Ein Zwischenruf hat den Zug beendet: Claude macht im nächsten Zug weiter, das ist weder Abschluss noch Fehler
    const durchZwischenruf = typeof msg.terminal_reason === "string" && msg.terminal_reason.startsWith("aborted")
      && this.eintraege.some((e) => e.art === "nutzer" && e.eingereiht);
    if (!eigen && !durchZwischenruf) {
      const fehler = !!msg.is_error || (typeof msg.subtype === "string" && msg.subtype.startsWith("error"));
      const u = msg.usage ?? {};
      add(this.neu({
        id: this.nextId("r"), art: "abschluss", dauerMs: Number(msg.duration_ms) || 0,
        ein: (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0),
        aus: Number(u.output_tokens) || 0, fehler, ...this.basis(msg),
      }));
      if (fehler) {
        const text = typeof msg.result === "string" && msg.result ? msg.result : Array.isArray(msg.errors) && msg.errors.length ? msg.errors.join("\n") : `Lauf mit Fehler beendet (${msg.subtype ?? "unbekannt"})`;
        add(this.neu({ id: this.nextId("h"), art: "hinweis", text, stufe: "fehler", zeit: Date.now() }));
      }
    }
    for (const op of this.offeneSchliessen()) add(op);
    if (!eigen) this.offen = Math.max(0, this.offen - 1); // bei eigenem Abbruch hat abbrechen() den Zähler schon gesetzt
    // Der Zug des ältesten eingereihten Zwischenrufs beginnt jetzt
    for (const op of this.eingereihtLoesen(1)) add(op);
    // Mit Zustandsereignissen beendet erst idle den Lauf, das result schließt nur offene Einträge
    if (this.offen === 0 && !this.zustandGesehen) add(this.zustandSetzen({ arbeitet: false }));
    // Lauf zu Ende: kein Merker der Streams wird mehr gebraucht
    this.aktuell.clear(); this.bloecke.clear(); this.gestreamt.clear();
  }

  /** Offene Text-, Denk- und Werkzeug-Einträge der Hauptebene schließen, sonst pulsiert die Anzeige bis zum Sitzungsende */
  offeneSchliessen(): ChatOp[] {
    const ops: ChatOp[] = [];
    for (const e of this.eintraege) {
      if ((e.art === "text" || e.art === "denken" || e.art === "werkzeug") && !e.fertig && !e.eltern) {
        e.fertig = true;
        ops.push({ typ: "chat", op: "aendern", id: e.id, felder: { fertig: true } as Partial<ChatEintrag> });
      }
    }
    return ops;
  }

  /** Laufende Befehle und Agenten der Hauptebene, die sich in den Hintergrund legen lassen */
  laufendeAufgaben(): string[] {
    return this.eintraege.flatMap((e) => e.art === "werkzeug" && !e.fertig && !e.eltern && e.eingabe && HINTERGRUND_FAEHIG.has(e.name) ? [e.id] : []);
  }

  /** Marke „eingereiht“ an den ältesten n Nutzer-Einträgen löschen (n = 0: an allen) */
  eingereihtLoesen(n = 0): ChatOp[] {
    const ids = this.eintraege.filter((e) => e.art === "nutzer" && e.eingereiht).map((e) => e.id);
    return (n ? ids.slice(0, n) : ids).flatMap((id) => this.aendern(id, { eingereiht: false } as Partial<ChatEintrag>) ?? []);
  }

  hinweis(text: string, stufe: "info" | "fehler" = "info"): ChatOp {
    return this.neu({ id: this.nextId("h"), art: "hinweis", text, stufe, zeit: Date.now() });
  }

  /** Alles Offene schließen (Sitzung beendet oder Verlauf geladen): Spinner stoppen, wartende Freigaben als abgebrochen */
  abschliessen(): ChatOp[] {
    const ops: ChatOp[] = [];
    for (const e of this.eintraege) {
      if ((e.art === "text" || e.art === "denken" || e.art === "werkzeug") && !e.fertig) { Object.assign(e, { fertig: true }); ops.push({ typ: "chat", op: "aendern", id: e.id, felder: { fertig: true } as Partial<ChatEintrag> }); }
      if (e.art === "freigabe" && e.antwort === null) { e.antwort = "abgebrochen"; ops.push({ typ: "chat", op: "aendern", id: e.id, felder: { antwort: "abgebrochen" } as Partial<ChatEintrag> }); }
    }
    ops.push(...this.eingereihtLoesen());
    this.offen = 0;
    if (this.zustand.arbeitet) ops.push(this.zustandSetzen({ arbeitet: false }));
    return ops;
  }
}

/** Verlauf einer früheren Sitzung aus dem Transkript. Fehler werden als Hinweis angezeigt, nie geworfen. */
export type VerlaufFn = (sitzung: string, opt: { dir: string }) => Promise<Roh[]>;
export async function ladeVerlauf(
  sitzung: string, ordner: string, zustand: ChatZustand, holen: VerlaufFn = getSessionMessages as unknown as VerlaufFn,
): Promise<ChatEintrag[]> {
  const log = new ChatLog(zustand);
  try {
    for (const m of await holen(sitzung, { dir: ordner })) log.verarbeite(m, true);
    log.abschliessen();
    bilderBegrenzen(log.eintraege);
  } catch (e) {
    log.hinweis(`Verlauf konnte nicht geladen werden: ${(e as Error).message}`, "fehler");
  }
  return log.eintraege;
}

// ---------------------------------------------------------------------------------------------------------------------
// Sitzung
// ---------------------------------------------------------------------------------------------------------------------
export interface AbfrageStrom extends AsyncIterable<Roh> {
  interrupt?(): Promise<unknown>;
  backgroundTasks?(werkzeugId?: string): Promise<boolean>;
  setPermissionMode?(modus: string): Promise<unknown>;
  setModel?(modell?: string): Promise<unknown>;
  close?(): void;
}
export type AbfrageFn = (p: { prompt: AsyncIterable<Roh>; options: Roh }) => AbfrageStrom;
export const sdkAbfrage: AbfrageFn = (p) => query(p as unknown as Parameters<typeof query>[0]) as unknown as AbfrageStrom;

class Eingabestrom implements AsyncIterable<Roh> {
  private puffer: Roh[] = [];
  private warte: ((r: IteratorResult<Roh>) => void) | null = null;
  private zu = false;
  schiebe(m: Roh) {
    if (this.zu) return;
    if (this.warte) { const w = this.warte; this.warte = null; w({ value: m, done: false }); } else this.puffer.push(m);
  }
  schliesse() {
    this.zu = true;
    if (this.warte) { const w = this.warte; this.warte = null; w({ value: undefined, done: true }); }
  }
  [Symbol.asyncIterator]() {
    return {
      next: (): Promise<IteratorResult<Roh>> => {
        if (this.puffer.length) return Promise.resolve({ value: this.puffer.shift()!, done: false });
        if (this.zu) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => { this.warte = r; });
      },
    };
  }
}

export interface ChatOptionen {
  ordner: string;
  env: Record<string, string>;
  modell: ChatModell;
  modus: ChatModus;
  resume?: string | null;
  claudePfad?: string | null;
  /** Bereits bekannte Einträge (Fortsetzen nach Beenden oder Verlauf aus dem Transkript) */
  eintraege?: ChatEintrag[];
  abfrage?: AbfrageFn;
  senden: (op: ChatOp) => void;
  onSitzung?: (id: string) => void;
  onEnde?: (code: number) => void;
  /** Modell oder Modus hat sich geändert, egal von wem */
  onZustand?: (zustand: ChatZustand) => void;
  /** Claude wartet auf den Nutzer (Werkzeug der ältesten offenen Freigabe) oder nicht mehr (null) */
  onWartet?: (werkzeug: string | null) => void;
  /** Ersatz für den Codex-Aufruf (Tests) */
  bildBefehl?: string[];
}

interface Wartend {
  eintragId: string; werkzeug: string; input: Record<string, unknown>; suggestions: Roh[] | undefined;
  loese: (r: PermissionResult) => void;
}

export const BILD_BESCHREIBUNG = "Erzeugt ein Bild über das ChatGPT-Abo (gpt-image-2) und zeigt es dem Nutzer direkt im Chat. "
  + "`prompt`: ausführliche Beschreibung auf Deutsch oder Englisch mit Motiv und Stil. `name`: kurzer Dateiname ohne Endung. "
  + "Nach dem Aufruf keine Textantwort schreiben, das Bild steht schon im Chat.";

/**
 * Das HQ-Bildwerkzeug. Das SDK reicht dem Handler keine tool_use-ID, darum gehört der Aufruf zum jüngsten noch offenen
 * Werkzeug-Eintrag mit dem Namen mcp__hq__bild ohne Bildstand (ein Aufruf besetzt seinen Eintrag sofort mit dem Stand "start").
 */
export function bildWerkzeug(log: ChatLog, aus: (ops: (ChatOp | null)[]) => void, laufend: Set<AbortController>, befehl?: string[]) {
  const finde = (extra: unknown): string | null => {
    const meta = (extra as { _meta?: Record<string, unknown> } | undefined)?._meta;
    const direkt = meta?.["claudecode/toolUseId"];
    if (typeof direkt === "string" && log.hole(direkt)) return direkt;
    for (let i = log.eintraege.length - 1; i >= 0; i--) {
      const e = log.eintraege[i]!;
      if (e.art === "werkzeug" && e.name === BILD_WERKZEUG && !e.fertig && !e.bild) return e.id;
    }
    return null;
  };
  return tool("bild", BILD_BESCHREIBUNG, { prompt: z.string().min(1).max(4000), name: z.string().optional() }, async (args, extra) => {
    // Der Eintrag entsteht beim Streamen des tool_use und damit vor dem Aufruf; kurz warten, falls der Handler schneller ist
    let id = finde(extra);
    for (let i = 0; !id && i < 20; i++) { await new Promise((r) => setTimeout(r, 100)); id = finde(extra); }
    const uuid = randomUUID();
    const start = Date.now();
    const stand = (schritt: BildSchritt, fehler: string | null = null, fertigId: string | null = null): BildStand =>
      ({ schritt, start, dauer: schritt === "fertig" || schritt === "fehler" ? Date.now() - start : null, modell: BILD_MODELL, id: fertigId, name: bildName(args.name), fehler });
    const setze = (b: BildStand) => { if (id) aus([log.aendern(id, { bild: b } as Partial<ChatEintrag>)]); };
    setze(stand("start"));
    const ab = new AbortController();
    laufend.add(ab);
    const signal = (extra as { signal?: AbortSignal } | undefined)?.signal;
    const beiAbbruch = () => ab.abort();
    if (signal?.aborted) ab.abort(); else signal?.addEventListener("abort", beiAbbruch, { once: true });
    try {
      const r = await erzeugeBild({
        prompt: args.prompt, ziel: bildPfad(uuid), signal: ab.signal, codexBefehl: befehl,
        onSchritt: (s, fehler) => s !== "start" && setze(stand(s, s === "fehler" ? fehler ?? "Fehler" : null, s === "fertig" ? uuid : null)),
      });
      if (r.ok) return { content: [{ type: "text" as const, text: `Bild ${uuid} erstellt und dem Nutzer angezeigt. Keine weitere Antwort nötig.` }] };
      return { content: [{ type: "text" as const, text: `Bild konnte nicht erstellt werden: ${r.fehler}` }], isError: true };
    } finally {
      laufend.delete(ab);
      signal?.removeEventListener("abort", beiAbbruch);
    }
  });
}

export function chatSitzung(o: ChatOptionen) {
  const log = new ChatLog({ arbeitet: false, modell: o.modell, modus: o.modus }, o.eintraege ?? []);
  const strom = new Eingabestrom();
  const abbruch = new AbortController();
  const wartend = new Map<string, Wartend>();
  let beendet = false;
  let stderrEnde = "";
  const bildLaeufe = new Set<AbortController>();
  // Laufende Nummer je Aufruf: nur der jüngste darf bei Scheitern zurücksetzen
  let modusNr = 0;
  let modellNr = 0;
  let gemeldet = `${o.modell}|${o.modus}`;
  let wartetGemeldet: string | null = null;
  const aus = (ops: (ChatOp | null)[]) => {
    for (const op of ops) if (op) o.senden(op);
    // Modell oder Modus geändert (Auswahl, "Immer erlauben", Claude selbst): sofort nach außen melden
    const jetzt = `${log.zustand.modell}|${log.zustand.modus}`;
    if (jetzt !== gemeldet) { gemeldet = jetzt; o.onZustand?.({ ...log.zustand }); }
    // Offene Freigaben ändern sich nur zusammen mit einer Op (anlegen, beantworten, abbrechen, Ende): hier melden
    const wartet = wartend.values().next().value?.werkzeug ?? null;
    if (wartet !== wartetGemeldet) { wartetGemeldet = wartet; o.onWartet?.(wartet); }
  };

  // Offenes aus einer früheren Sitzung schließen, bevor wir weiterschreiben (nur im Puffer, die Seite bekommt es beim Verbinden)
  log.abschliessen();

  const optionen: Roh = {
    cwd: o.ordner, env: o.env, model: o.modell, includePartialMessages: true, permissionMode: o.modus,
    abortController: abbruch,
    stderr: (t: string) => { stderrEnde = (stderrEnde + t).slice(-2000); },
    canUseTool: (name: string, input: Record<string, unknown>, opt: { signal: AbortSignal; suggestions?: Roh[]; toolUseID?: string; title?: string; description?: string; defaultToNo?: boolean; blockedPath?: string; suppressAlwaysAllowRule?: boolean }) =>
      new Promise<PermissionResult>((ok) => {
        const eintragId = `f:${opt.toolUseID ?? log.nextId("f")}`;
        if (log.hole(eintragId)) { ok({ behavior: "deny", message: "Doppelte Anfrage" }); return; }
        const e: FreigabeEintrag = {
          id: eintragId, zeit: Date.now(), art: "freigabe", werkzeug: name, eingabe: input,
          titel: opt.title ?? null, beschreibung: opt.description ?? null,
          immerMoeglich: !!opt.suggestions?.length && !opt.suppressAlwaysAllowRule, antwort: null,
          werkzeugId: opt.toolUseID ?? null, eltern: (opt.toolUseID ? log.hole(opt.toolUseID)?.eltern : null) ?? null, ohneKuerzel: !!opt.defaultToNo, pfad: opt.blockedPath ?? null, antworten: null,
        };
        let erledigt = false;
        const loese = (r: PermissionResult) => { if (erledigt) return; erledigt = true; opt.signal.removeEventListener("abort", beiAbbruch); ok(r); };
        const beiAbbruch = () => {
          if (!wartend.delete(eintragId)) return;
          aus([log.aendern(eintragId, { antwort: "abgebrochen" } as Partial<ChatEintrag>)]);
          loese({ behavior: "deny", message: "Abgebrochen" });
        };
        wartend.set(eintragId, { eintragId, werkzeug: name, input, suggestions: e.immerMoeglich ? opt.suggestions : undefined, loese });
        if (opt.signal.aborted) { beiAbbruch(); return; }
        opt.signal.addEventListener("abort", beiAbbruch, { once: true });
        aus([log.neu(e)]);
      }),
  };
  optionen.mcpServers = { hq: createSdkMcpServer({ name: "hq", tools: [bildWerkzeug(log, (ops) => aus(ops), bildLaeufe, o.bildBefehl)] }) };
  // Erlaubte Werkzeuge fragen canUseTool nicht: nur das Bildwerkzeug läuft ohne Rückfrage, alles andere bleibt wie es war
  optionen.allowedTools = [BILD_WERKZEUG];
  if (o.claudePfad) optionen.pathToClaudeCodeExecutable = o.claudePfad;
  if (o.resume) optionen.resume = o.resume;

  const q = (o.abfrage ?? sdkAbfrage)({ prompt: strom, options: optionen });

  // Wie Strg+B im Terminal: der Aufruf kehrt sofort zurück, der Befehl läuft weiter und meldet sich später.
  // Scheitert es, wartet der Zwischenruf wie bisher auf das Ende des Werkzeugs, die Marke bleibt solange stehen.
  const inHintergrund = (id: string) => { void Promise.resolve(q.backgroundTasks?.(id)).catch(() => {}); };

  void (async () => {
    let code = 0;
    try {
      for await (const msg of q) {
        if (msg?.type === "system" && msg.subtype === "init" && typeof msg.session_id === "string") o.onSitzung?.(msg.session_id);
        aus(log.verarbeite(msg));
        // Ein Befehl lässt sich erst ab task_started verlegen (gemessen rund 3 s nach dem Aufruf): für einen früheren Zwischenruf nachholen
        if (msg?.type === "system" && msg.subtype === "task_started" && log.laufendeAufgaben().includes(msg.tool_use_id)
          && log.eintraege.some((e) => e.art === "nutzer" && e.eingereiht)) inHintergrund(msg.tool_use_id);
      }
    } catch (e) {
      code = 1;
      if (!beendet) aus([log.hinweis(`Claude wurde unerwartet beendet: ${(e as Error).message}${stderrEnde.trim() ? `\n${stderrEnde.trim()}` : ""}`, "fehler")]);
    }
    if (beendet) return;
    beendet = true;
    strom.schliesse();
    for (const w of wartend.values()) w.loese({ behavior: "deny", message: "Sitzung beendet" });
    wartend.clear();
    aus(log.abschliessen());
    o.onEnde?.(code);
  })();

  const sitzung = {
    nachricht(text: unknown, bilder?: unknown): boolean { return sitzung.annehmen(text, bilder).ok; },
    /** Wie nachricht, nennt aber den Grund der Ablehnung (für die Quittung an die Seite) */
    annehmen(text: unknown, bilder?: unknown): { ok: true } | { ok: false; grund: string } {
      if (beendet) return { ok: false, grund: "Die Sitzung ist beendet" };
      if (text != null && typeof text !== "string") return { ok: false, grund: "Ungültige Nachricht" };
      const t = (text ?? "").slice(0, NACHRICHT_MAX);
      const geprueft = pruefeBilder(bilder);
      if ("fehler" in geprueft) { aus([log.hinweis(geprueft.fehler, "fehler")]); return { ok: false, grund: geprueft.fehler.replace(/^Nachricht abgelehnt: /, "") }; }
      const bs = geprueft.bilder;
      if (!t.trim() && !bs.length) return { ok: false, grund: "Die Nachricht ist leer" };
      // Zwischenruf: wirkt sofort, die Marke steht, bis Claudes nächste Antwort beginnt.
      // Laufende Befehle und Agenten gehen in den Hintergrund, "next" kommt dann direkt danach an ("now" würde Agenten abbrechen).
      // Sonst bricht "now" Text, Denken oder eine offene Freigabe ab. Vor init nie "now": es würde die erste Nachricht überholen.
      const zwischen = log.zustand.arbeitet;
      const aufgaben = zwischen ? log.laufendeAufgaben() : [];
      const freigabeOffen = [...wartend.keys()].some((id) => { const e = log.hole(id); return e?.art === "freigabe" && !e.eltern; });
      const vorrang = log.zugLaeuft && (freigabeOffen || !aufgaben.length) ? "now" : "next";
      log.offen++;
      aus([log.neu({ id: log.nextId("n"), art: "nutzer", text: t, zeit: Date.now(), ...(bs.length ? { bilder: bs } : {}), ...(zwischen ? { eingereiht: true } : {}) }), log.zustandSetzen({ arbeitet: true })]);
      const content = bs.length
        ? [...(t.trim() ? [{ type: "text", text: t }] : []), ...bs.map((b) => ({ type: "image", source: { type: "base64", media_type: b.typ, data: b.daten } }))]
        : t;
      for (const id of aufgaben) inHintergrund(id);
      strom.schiebe({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...(zwischen ? { priority: vorrang } : {}) });
      return { ok: true };
    },
    async abbrechen() {
      if (beendet) return;
      // Eingereihte Nachrichten laufen nach dem Abbruch als eigener Zug an (gemessen), dann arbeitet Claude weiter
      const eingereiht = log.eintraege.filter((e) => e.art === "nutzer" && e.eingereiht).length;
      if (log.zustand.arbeitet) { log.eigenerAbbruch = true; log.offen = eingereiht; }
      for (const w of [...wartend.values()]) {
        wartend.delete(w.eintragId);
        aus([log.aendern(w.eintragId, { antwort: "abgebrochen" } as Partial<ChatEintrag>)]);
        w.loese({ behavior: "deny", message: "Abgebrochen" });
      }
      for (const b of [...bildLaeufe]) b.abort();
      try { await q.interrupt?.(); } catch {}
      if (log.zustand.arbeitet) aus([log.hinweis("Abgebrochen"), ...log.offeneSchliessen(), ...(eingereiht ? [] : [...log.eingereihtLoesen(), log.zustandSetzen({ arbeitet: false })])]);
    },
    freigabe(id: unknown, antwort: unknown, antworten?: unknown) {
      if (typeof id !== "string") return;
      const w = wartend.get(id);
      if (!w) return;
      if (antwort !== "erlauben" && antwort !== "immer" && antwort !== "ablehnen") return;
      wartend.delete(id);
      // "Immer" nur, wenn es möglich war (w.suggestions ist sonst leer); setMode nur auf Werte aus CHAT_MODI
      const vorschlaege = (w.suggestions ?? []).filter((v) => v.type !== "setMode" || (CHAT_MODI as readonly string[]).includes(v.mode));
      // "Immer" ohne verwertbare Vorschläge gilt wie "Erlauben"
      const wirkt: FreigabeAntwort = antwort === "immer" && !vorschlaege.length ? "erlauben" : antwort;
      aus([log.aendern(id, { antwort: wirkt } as Partial<ChatEintrag>)]);
      if (antwort === "ablehnen") { w.loese({ behavior: "deny", message: "Vom Nutzer abgelehnt" }); return; }
      const gueltig = antworten && typeof antworten === "object" && !Array.isArray(antworten)
        && Object.values(antworten).every((v) => typeof v === "string");
      const ask = w.werkzeug === "AskUserQuestion" && gueltig;
      if (ask) aus([log.aendern(id, { antworten: antworten as Record<string, string> } as Partial<ChatEintrag>)]);
      const updatedInput = ask ? { ...w.input, answers: antworten as Record<string, string> } : w.input;
      const r: PermissionResult = { behavior: "allow", updatedInput };
      if (wirkt === "immer" && vorschlaege.length) {
        (r as { updatedPermissions?: unknown }).updatedPermissions = vorschlaege;
        const m = vorschlaege.find((v) => v.type === "setMode");
        if (m) aus([log.zustandSetzen({ modus: m.mode as ChatModus })]);
      }
      w.loese(r);
    },
    modus(m: unknown) {
      if (beendet || typeof m !== "string" || !(CHAT_MODI as readonly string[]).includes(m)) return;
      const alt = log.zustand.modus;
      const nr = ++modusNr;
      aus([log.zustandSetzen({ modus: m as ChatModus })]);
      // Nur zurücksetzen, wenn der gescheiterte Wert noch gilt: ein späterer Wechsel darf nicht überschrieben werden
      void Promise.resolve(q.setPermissionMode?.(m)).catch((e: unknown) => {
        if (beendet) return;
        aus([...(nr === modusNr && log.zustand.modus === m ? [log.zustandSetzen({ modus: alt })] : []), log.hinweis(`Modus „${m}“ ließ sich nicht setzen: ${(e as Error)?.message ?? e}`, "fehler")]);
      });
    },
    modell(m: unknown) {
      if (beendet || typeof m !== "string" || !(CHAT_MODELLE as readonly string[]).includes(m)) return;
      const alt = log.zustand.modell;
      const nr = ++modellNr;
      aus([log.zustandSetzen({ modell: m as ChatModell })]);
      void Promise.resolve(q.setModel?.(m)).catch((e: unknown) => {
        if (beendet) return;
        aus([...(nr === modellNr && log.zustand.modell === m ? [log.zustandSetzen({ modell: alt })] : []), log.hinweis(`Modell „${m}“ ließ sich nicht setzen: ${(e as Error)?.message ?? e}`, "fehler")]);
      });
    },
    stand() { return { eintraege: [...log.eintraege], zustand: { ...log.zustand } }; },
    beenden() {
      if (beendet) return;
      beendet = true;
      strom.schliesse();
      abbruch.abort();
      for (const b of [...bildLaeufe]) b.abort();
      for (const w of wartend.values()) w.loese({ behavior: "deny", message: "Sitzung beendet" });
      wartend.clear();
      try { q.close?.(); } catch {}
    },
  };
  return sitzung;
}
export type ChatSitzung = ReturnType<typeof chatSitzung>;
