// Terminals: Shells laufen im Server, die Seite hängt sich per WebSocket an und bekommt beim Verbinden den Puffer.
// Claude-Tabs merken sich ihre Sitzungs-ID, damit sie nach einem HQ-Neustart per --resume weiterlaufen können.
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import * as pty from "@lydell/node-pty";
import { claudeKandidaten } from "./claude-pfad.ts";
import type { wurzeln as W } from "./pfade.ts";
import { freigegebeneOrdner } from "./sicherheit.ts";
import { chatSitzung, ladeVerlauf } from "./chat.ts";
import type { AbfrageFn, ChatSitzung, VerlaufFn } from "./chat.ts";
import { AUFTRAG_MAX, CHAT_MODELLE, CHAT_MODI } from "../web/src/terminal/chat-typen.ts";
import { EINSTELLUNG_SCHLUESSEL, leseEinstellungen } from "./einstellungen.ts";
import type { Einstellungen } from "./einstellungen.ts";
import { tabQuelle } from "./sitzungen/titel.ts";
import type { ChatEintrag, ChatModell, ChatModus, ChatVomClient, ChatVomServer } from "../web/src/terminal/chat-typen.ts";

export type Art = "claude" | "powershell" | "chat";
export interface TerminalInfo {
  id: string; art: Art; ordner: string; titel: string; sitzung: string | null;
  start: number; ende: number | null; code: number | null; laeuft: boolean;
  /** Tab im freien Ordner (Chat ohne Projekt), aus dem Ordner abgeleitet */
  frei?: boolean;
  /** Chat-Tabs und Claude-Tabs im Terminal (bei letzteren ohne Modus) */
  modell?: ChatModell; modus?: ChatModus;
  /** Nur bei Chat-Tabs: Titel ist noch der Platzhalter und wird aus der ersten Nachricht gesetzt */
  titelAuto?: boolean;
  /** Nur bei laufenden Chat-Tabs: Claude wartet auf den Nutzer, Wert ist das Werkzeug (AskUserQuestion, ExitPlanMode, Bash …) */
  wartet?: string;
}
interface Terminal extends TerminalInfo {
  prozess: pty.IPty | null; puffer: string; hoerer: Set<WebSocket>;
  // Nur Chat: lebende Sitzung, Einträge nach deren Ende, ob der Verlauf aus dem Transkript schon geholt wurde
  chat: ChatSitzung | null; eintraege: ChatEintrag[]; verlauf: Promise<void> | null;
}

// Claude soll immer über das Abo laufen: alles, was auf API-Abrechnung umschalten würde, fliegt raus
const API_SCHALTER = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY))$/i;
export function shellUmgebung(env: NodeJS.ProcessEnv): Record<string, string> {
  const aus: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !API_SCHALTER.test(k)) aus[k] = v;
  return { ...aus, FORCE_COLOR: "1", COLORTERM: "truecolor" };
}

// Chat läuft ohne Terminal: keine Farbvorgaben für Werkzeuge. Die CLI meldet running/idle nur mit der Variable;
// daran hängt "arbeitet" (ein Zwischenruf kann in den laufenden Zug eingebaut werden: zwei Nachrichten, ein result).
export function chatUmgebung(env: NodeJS.ProcessEnv): Record<string, string> {
  const { FORCE_COLOR: _f, COLORTERM: _c, ...rest } = shellUmgebung(env);
  return { ...rest, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1" };
}

const NEUER_CHAT = "Neuer Chat";
const TITEL_MAX = 40;

// Titel eines neuen Chats aus der ersten Nachricht: erste nicht leere Zeile, Leerraum zusammengefasst,
// an einer Wortgrenze gekürzt. Nie leer.
export function titelAus(text: string): string {
  const zeile = String(text ?? "").split(/\r?\n/).map((z) => z.replace(/\s+/g, " ").trim()).find((z) => z) ?? "";
  if (!zeile) return NEUER_CHAT;
  if (zeile.length <= TITEL_MAX) return zeile;
  const kopf = zeile.slice(0, TITEL_MAX);
  const grenze = zeile[TITEL_MAX] === " " ? TITEL_MAX : kopf.lastIndexOf(" ");
  const kurz = (grenze > 0 ? zeile.slice(0, grenze) : kopf).trimEnd();
  return `${kurz}…`;
}

export const PUFFER_MAX = 2 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function puffern(puffer: string, neu: string, max = PUFFER_MAX) {
  const p = puffer + neu;
  if (p.length <= max) return p;
  // Am nächsten Zeilenanfang schneiden, damit keine halbe Steuersequenz vorne steht
  const schnitt = p.indexOf("\n", p.length - max);
  return schnitt === -1 ? p.slice(p.length - max) : p.slice(schnitt + 1);
}

// Modell eines neuen Chats: ausdrücklich mitgegebenes gültiges Modell, sonst die Einstellung zum Zweck, sonst die Einstellung "chat".
// Nur Schlüssel der Einstellungen zählen als Zweck, alles andere wird ignoriert.
export function chatModellWahl(modell: unknown, zweck: unknown, einst: Einstellungen): ChatModell {
  if ((CHAT_MODELLE as readonly string[]).includes(modell as string)) return modell as ChatModell;
  if ((EINSTELLUNG_SCHLUESSEL as readonly unknown[]).includes(zweck)) return einst.modelle[zweck as keyof Einstellungen["modelle"]];
  return einst.modelle.chat;
}

// Modell eines Claude-Tabs im Terminal: das am Tab gespeicherte, wenn gültig, sonst die Einstellung "terminal".
export function terminalModellWahl(gespeichert: unknown, einst: Einstellungen): ChatModell {
  return (CHAT_MODELLE as readonly string[]).includes(gespeichert as string) ? gespeichert as ChatModell : einst.modelle.terminal;
}

// Startbefehl je Art. Claude mit dem gewählten Modell (Einstellung „terminal“), ohne Angabe Fable.
export function befehl(art: Art, claudePfad: string | null, o: { fortsetzen?: string | null; auftrag?: string | null; modell?: ChatModell }) {
  if (art === "powershell") return { datei: "powershell.exe", args: ["-NoLogo"] };
  if (!claudePfad) throw new Error("claude.exe wurde nicht gefunden");
  const args = ["--model", o.modell && CHAT_MODELLE.includes(o.modell) ? o.modell : "fable"];
  if (o.fortsetzen) {
    if (!UUID.test(o.fortsetzen)) throw new Error("Ungültige Sitzungs-ID");
    args.push("--resume", o.fortsetzen);
  }
  if (o.auftrag) args.push(o.auftrag);
  return { datei: claudePfad, args };
}

// Sucht das Transkript, das nach dem Start in diesem Ordner neu entstanden ist (erste Zeilen enthalten "cwd").
export async function findeSitzung(transkripte: string, ordner: string, seit: number, vergeben: Set<string>) {
  let projekte: string[] = [];
  try { projekte = await fs.readdir(transkripte); } catch { return null; }
  const kandidaten: { id: string; datei: string; zeit: number }[] = [];
  for (const p of projekte) {
    let namen: string[] = [];
    try { namen = await fs.readdir(path.join(transkripte, p)); } catch { continue; }
    for (const n of namen) {
      if (!n.endsWith(".jsonl")) continue;
      const id = n.slice(0, -6);
      if (!UUID.test(id) || vergeben.has(id)) continue;
      const datei = path.join(transkripte, p, n);
      try {
        const st = await fs.stat(datei);
        if (st.birthtimeMs >= seit - 2000) kandidaten.push({ id, datei, zeit: st.birthtimeMs });
      } catch {}
    }
  }
  kandidaten.sort((a, b) => a.zeit - b.zeit);
  const ziel = path.resolve(ordner).toLowerCase();
  for (const k of kandidaten) {
    const rl = readline.createInterface({ input: createReadStream(k.datei, { encoding: "utf8", end: 256 * 1024 }) });
    let gefunden = false;
    let zeilen = 0;
    for await (const z of rl) {
      if (++zeilen > 30) break;
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(z);
      if (m) { gefunden = path.resolve(JSON.parse(`"${m[1]}"`)).toLowerCase() === ziel; break; }
    }
    rl.close();
    if (gefunden) return k.id;
  }
  return null;
}

/** Ersatz für Tests: Chat-Abfrage und Verlauf, Terminal-Start (statt pty.spawn) und Pfad von claude.exe */
export interface ChatErsatz { abfrage?: AbfrageFn; verlauf?: VerlaufFn; spawn?: typeof pty.spawn; claudePfad?: string }

export async function terminalRouten(app: FastifyInstance, o: { wurzeln: () => ReturnType<typeof W>; chat?: ChatErsatz }) {
  // Der HQ-Ordner steht fest; alles andere wird bei jedem Zugriff frisch gelesen, weil die Einstellungen Pfade ändern können
  const w = { hq: o.wurzeln().hq };
  const liste = new Map<string, Terminal>();
  const startet = new Map<string, Promise<Terminal>>();
  // Die Titel der Tabs gelten auch in der Sitzungsliste (stand.ts), ohne dass es dieses Modul importiert
  tabQuelle(() => liste.values());
  const ablage = path.join(w.hq, "terminals.json");
  let claudePfad: string | null = null;
  const claudeHolen = async () => (claudePfad ??= o.chat?.claudePfad ?? (await claudeKandidaten())[0]?.pfad ?? null);

  // Echter Pfad des freien Ordners, sobald er existiert (Vergleich ohne Groß-/Kleinschreibung)
  let freiEcht: string | null = null;
  const istFrei = (ordner: string) => !!freiEcht && ordner.toLowerCase() === freiEcht.toLowerCase();
  const info = (t: Terminal): TerminalInfo => ({
    id: t.id, art: t.art, ordner: t.ordner, titel: t.titel, sitzung: t.sitzung, start: t.start, ende: t.ende, code: t.code, laeuft: !!(t.prozess || t.chat),
    ...(istFrei(t.ordner) ? { frei: true } : {}),
    ...(t.art === "chat" ? { modell: t.modell, modus: t.modus, titelAuto: !!t.titelAuto } : t.art === "claude" ? { modell: t.modell } : {}),
    // Nur solange die Sitzung lebt; nach einem Neustart ist nichts mehr offen
    ...(t.chat && t.wartet ? { wartet: t.wartet } : {}),
  });
  let speichernLaeuft: Promise<void> = Promise.resolve();
  const speichern = () => {
    speichernLaeuft = speichernLaeuft.then(async () => {
      await fs.mkdir(w.hq, { recursive: true });
      await fs.writeFile(ablage, JSON.stringify([...liste.values()].map(info), null, 1));
    }).catch(() => {});
    return speichernLaeuft;
  };
  // Beobachter der Tab-Liste (SSE): bekommen jede info-Meldung, auch für Tabs ohne offene Verbindung
  const beobachter = new Set<(text: string) => void>();
  const senden = (t: Terminal, nachricht: object) => {
    const text = JSON.stringify(nachricht);
    for (const ws of t.hoerer) if (ws.readyState === 1) ws.send(text);
    if ((nachricht as { typ?: string }).typ === "info") for (const b of beobachter) b(JSON.stringify((nachricht as { info: unknown }).info));
  };

  // Nach einem HQ-Neustart: Tabs wieder anzeigen, als beendet; Claude-Tabs lassen sich fortsetzen
  try {
    const alt = JSON.parse(await fs.readFile(ablage, "utf8")) as TerminalInfo[];
    freiEcht = await fs.realpath(o.wurzeln().frei).catch(() => null);
    const einst = await leseEinstellungen();
    for (const t of alt) {
      delete t.frei; // wird aus dem Ordner abgeleitet, nicht aus der Datei geglaubt
      // Die Datei ist nicht vertrauenswürdig: nur bekannte Arten, nur gültige Sitzungs-IDs, Modus und Modell aus den erlaubten Listen
      if (t.art !== "claude" && t.art !== "powershell" && t.art !== "chat") continue;
      if (t.sitzung && !UUID.test(t.sitzung)) t.sitzung = null;
      if (t.art === "chat") {
        t.modell = (CHAT_MODELLE as readonly string[]).includes(t.modell as string) ? t.modell : einst.modelle.chat;
        t.modus = (CHAT_MODI as readonly string[]).includes(t.modus as string) ? t.modus : "default";
        t.titelAuto = t.titelAuto === true;
      } else if (t.art === "claude") {
        t.modell = terminalModellWahl(t.modell, einst);
        delete t.modus; delete t.titelAuto;
      } else { delete t.modell; delete t.modus; delete t.titelAuto; }
      liste.set(t.id, { ...t, laeuft: false, ende: t.ende ?? Date.now(), prozess: null, hoerer: new Set(),
        chat: null, eintraege: [], verlauf: null,
        puffer: `\x1b[38;2;138;150;184mClaude HQ wurde neu gestartet. Diese Shell lief bis dahin.${t.sitzung ? " Mit „Fortsetzen“ geht die Claude-Sitzung weiter." : ""}\x1b[0m\r\n` });
    }
  } catch {}

  async function pruefeOrdner(roh: string) {
    if (typeof roh !== "string" || !path.isAbsolute(roh)) throw Object.assign(new Error("Ordner muss absolut sein"), { status: 400 });
    let echt: string;
    try { echt = await fs.realpath(roh); } catch { throw Object.assign(new Error("Ordner nicht gefunden"), { status: 404 }); }
    const erlaubt = await freigegebeneOrdner(o.wurzeln());
    const drin = erlaubt.some((r) => { const rel = path.relative(r, echt); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); });
    if (!drin) throw Object.assign(new Error("Ordner liegt außerhalb der erlaubten Ordner (siehe Einstellungen)"), { status: 403 });
    if (/keykanban/i.test(echt)) throw Object.assign(new Error("Dieser Ordner ist gesperrt"), { status: 403 });
    return echt;
  }

  async function starte(art: Art, ordnerRoh: string, extra: { fortsetzen?: string | null; auftrag?: string | null; titel?: string; id?: string }) {
    const ordner = await pruefeOrdner(ordnerRoh);
    const id = extra.id ?? crypto.randomUUID();
    const vorher = liste.get(id);
    // Claude-Tab: das Modell des Tabs bleibt beim Fortsetzen, ein neuer Tab nimmt die Einstellung
    const modell = art === "claude" ? terminalModellWahl(vorher?.modell, await leseEinstellungen()) : undefined;
    const b = befehl(art, art === "claude" ? await claudeHolen() : null, { ...extra, modell });
    const prozess = (o.chat?.spawn ?? pty.spawn)(b.datei, b.args, {
      name: "xterm-256color", cols: 120, rows: 32, cwd: ordner,
      env: shellUmgebung(process.env),
    });
    const jetzt = Date.now();
    const t: Terminal = {
      id, art, ordner, titel: extra.titel ?? path.basename(ordner), sitzung: extra.fortsetzen ?? null,
      start: jetzt, ende: null, code: null, laeuft: true, prozess, ...(modell ? { modell } : {}),
      puffer: vorher ? vorher.puffer + "\r\n" : "", hoerer: vorher?.hoerer ?? new Set(),
      chat: null, eintraege: [], verlauf: null,
    };
    liste.set(id, t);
    prozess.onData((d) => { t.puffer = puffern(t.puffer, d); senden(t, { typ: "ausgabe", daten: d }); });
    prozess.onExit(({ exitCode }) => {
      t.prozess = null; t.ende = Date.now(); t.code = exitCode;
      senden(t, { typ: "ende", code: exitCode });
      void speichern();
    });
    if (art === "claude" && !t.sitzung) void sitzungSuchen(t);
    await speichern();
    return t;
  }

  // Verlauf einer früheren Sitzung aus dem Transkript, nur einmal und nur solange noch keine Einträge da sind
  function verlaufLaden(t: Terminal) {
    if (t.art !== "chat" || t.chat || t.eintraege.length || !t.sitzung) return Promise.resolve();
    const sitzung = t.sitzung;
    return (t.verlauf ??= ladeVerlauf(sitzung, t.ordner, { arbeitet: false, modell: t.modell ?? "fable", modus: t.modus ?? "default" }, o.chat?.verlauf)
      .then((e) => { if (!t.eintraege.length) t.eintraege = e; }));
  }

  async function starteChat(ordnerRoh: string, extra: { fortsetzen?: string | null; auftrag?: string | null; titel?: string; titelAuto?: boolean; id?: string; modell?: ChatModell; modus?: ChatModus }) {
    const ordner = await pruefeOrdner(ordnerRoh);
    if (extra.fortsetzen && !UUID.test(extra.fortsetzen)) throw Object.assign(new Error("Ungültige Sitzungs-ID"), { status: 400 });
    const id = extra.id ?? crypto.randomUUID();
    const vorher = liste.get(id);
    if (vorher) await verlaufLaden(vorher);
    const waehle = <T extends string>(liste: readonly T[], wert: unknown, vorgabe: T): T => (liste.includes(wert as T) ? wert as T : vorgabe);
    const modell = waehle(CHAT_MODELLE, extra.modell ?? vorher?.modell, (await leseEinstellungen()).modelle.chat);
    const modus = waehle(CHAT_MODI, extra.modus ?? vorher?.modus, "auto");
    // Neuer Tab mit fortsetzen: Verlauf der angegebenen Sitzung aus dem Transkript
    const alt = vorher ? vorher.eintraege : extra.fortsetzen ? await ladeVerlauf(extra.fortsetzen, ordner, { arbeitet: false, modell, modus }, o.chat?.verlauf) : [];
    const t: Terminal = {
      id, art: "chat", ordner, titel: extra.titel ?? (extra.titelAuto ? NEUER_CHAT : path.basename(ordner)), sitzung: extra.fortsetzen ?? null,
      start: Date.now(), ende: null, code: null, laeuft: true, prozess: null, puffer: "", hoerer: vorher?.hoerer ?? new Set(),
      chat: null, eintraege: alt, verlauf: null, modell, modus, titelAuto: extra.titelAuto === true,
    };
    t.chat = chatSitzung({
      ordner, env: chatUmgebung(process.env), modell, modus, resume: t.sitzung, claudePfad: await claudeHolen(),
      eintraege: t.eintraege, abfrage: o.chat?.abfrage,
      senden: (op) => senden(t, op),
      onSitzung: (s) => { if (t.sitzung !== s) { t.sitzung = s; senden(t, { typ: "info", info: info(t) }); void speichern(); } },
      onZustand: (z) => { t.modell = z.modell; t.modus = z.modus; senden(t, { typ: "info", info: info(t) }); void speichern(); },
      onWartet: (werkzeug) => { if (werkzeug) t.wartet = werkzeug; else delete t.wartet; senden(t, { typ: "info", info: info(t) }); },
      onEnde: (code) => {
        const stand = t.chat?.stand();
        if (stand) { t.eintraege = stand.eintraege; t.modell = stand.zustand.modell; t.modus = stand.zustand.modus; }
        t.chat = null; t.ende = Date.now(); t.code = code; delete t.wartet;
        senden(t, { typ: "ende", code });
        // Auch Tabs ohne offene Verbindung sollen das Ende sehen
        senden(t, { typ: "info", info: info(t) });
        void speichern();
      },
    });
    liste.set(id, t);
    if (extra.auftrag && t.chat.nachricht(extra.auftrag)) titelAusNachricht(t, extra.auftrag);
    await speichern();
    return t;
  }

  // Erste angenommene Nachricht eines neuen Chats benennt den Tab; von Hand vergebene Titel bleiben (titelAuto false)
  function titelAusNachricht(t: Terminal, text: string) {
    if (!t.titelAuto) return;
    t.titelAuto = false;
    t.titel = titelAus(text);
    senden(t, { typ: "info", info: info(t) });
    void speichern();
  }

  async function sitzungSuchen(t: Terminal) {
    for (let i = 0; i < 90 && liste.get(t.id) === t && !t.sitzung; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const vergeben = new Set([...liste.values()].map((x) => x.sitzung).filter((x): x is string => !!x));
      const id = await findeSitzung(o.wurzeln().transkripte, t.ordner, t.start, vergeben);
      if (id) { t.sitzung = id; senden(t, { typ: "info", info: info(t) }); await speichern(); }
    }
  }

  const fehler = (reply: { code: (n: number) => { send: (x: unknown) => unknown } }, e: unknown) =>
    reply.code((e as { status?: number }).status ?? 400).send({ fehler: (e as Error).message });

  app.get("/api/terminals", async () => [...liste.values()].map(info));

  // Änderungen an Tabs (wartet, Titel, Modell, Ende) für die ganze Tab-Leiste; Puls hält den Vite-Proxy offen
  app.get("/api/terminals/ereignisse", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    // Kopf sofort schicken: sonst gilt die Verbindung erst mit der ersten Meldung als offen
    res.flushHeaders();
    const b = (text: string) => { res.write(`event: info\ndata: ${text}\n\n`); };
    beobachter.add(b);
    const puls = setInterval(() => res.write(": puls\n\n"), 15_000);
    res.on("close", () => { beobachter.delete(b); clearInterval(puls); });
  });

  app.post("/api/terminals", async (req, reply) => {
    const b = (req.body ?? {}) as { art?: Art; ordner?: string; frei?: boolean; fortsetzen?: string; auftrag?: string; titel?: string; modell?: string; zweck?: string; modus?: string };
    try {
      if (b.art !== "claude" && b.art !== "powershell" && b.art !== "chat") throw Object.assign(new Error("Art muss claude, powershell oder chat sein"), { status: 400 });
      // frei: Der Server bestimmt den Pfad allein, ein mitgeschickter ordner zählt dann nicht
      let titel = b.titel;
      let ordnerRoh = String(b.ordner ?? "");
      if (b.frei === true) {
        const frei = o.wurzeln().frei;
        await fs.mkdir(frei, { recursive: true });
        ordnerRoh = frei;
        // Neuer freier Chat heißt nach seinem Thema; nur ein fortgesetzter behält den Namen
        titel ??= b.art === "chat" ? (b.fortsetzen ? "Freier Chat" : undefined) : "Frei";
      }
      const ordner = await pruefeOrdner(ordnerRoh);
      if (b.frei === true) freiEcht = ordner;
      // Im Terminal-Tab wird der Auftrag zum Befehlsargument: Windows erlaubt höchstens 32767 Zeichen je Befehlszeile
      const grenze = b.art === "chat" ? AUFTRAG_MAX : 8000;
      const auftrag = typeof b.auftrag === "string" && b.auftrag.trim() ? b.auftrag.slice(0, grenze) : null;
      if (b.art === "chat") {
        const modell = chatModellWahl(b.modell, b.zweck, await leseEinstellungen());
        const modus = (CHAT_MODI as readonly string[]).includes(b.modus as string) ? b.modus as ChatModus : undefined;
        return info(await starteChat(ordner, { fortsetzen: b.fortsetzen ?? null, auftrag, titel, titelAuto: !titel && !b.fortsetzen, modell, modus }));
      }
      return info(await starte(b.art, ordner, { fortsetzen: b.fortsetzen ?? null, auftrag, titel }));
    } catch (e) { return fehler(reply, e); }
  });

  // Beendeten Claude-Tab im selben Tab fortsetzen
  app.post("/api/terminals/:id/fortsetzen", async (req, reply) => {
    const t = liste.get((req.params as { id: string }).id);
    if (!t) return reply.code(404).send({ fehler: "Terminal nicht gefunden" });
    if (t.prozess || t.chat) return info(t);
    // Zwei gleichzeitige Aufrufe teilen sich einen Start, sonst läuft ein Prozess verwaist
    let p = startet.get(t.id);
    if (!p) {
      p = (t.art === "chat"
        ? starteChat(t.ordner, { fortsetzen: t.sitzung, titel: t.titel, titelAuto: t.titelAuto, id: t.id })
        : starte(t.art, t.ordner, { fortsetzen: t.art === "claude" ? t.sitzung : null, titel: t.titel, id: t.id }));
      startet.set(t.id, p);
      const id = t.id;
      void p.then(() => startet.delete(id), () => startet.delete(id));
    }
    try { return info(await p); } catch (e) { return fehler(reply, e); }
  });

  app.patch("/api/terminals/:id", async (req, reply) => {
    const t = liste.get((req.params as { id: string }).id);
    if (!t) return reply.code(404).send({ fehler: "Terminal nicht gefunden" });
    const titel = String((req.body as { titel?: string })?.titel ?? "").trim().slice(0, 80);
    if (titel) { t.titel = titel; t.titelAuto = false; await speichern(); senden(t, { typ: "info", info: info(t) }); }
    return info(t);
  });

  app.delete("/api/terminals/:id", async (req, reply) => {
    const t = liste.get((req.params as { id: string }).id);
    if (!t) return reply.code(404).send({ fehler: "Terminal nicht gefunden" });
    liste.delete(t.id);
    try { t.prozess?.kill(); } catch {}
    t.chat?.beenden();
    for (const ws of t.hoerer) ws.close();
    await speichern();
    return { ok: true };
  });

  app.get("/api/terminals/:id/ws", { websocket: true }, (socket, req) => {
    const id = (req.params as { id: string }).id;
    const t = liste.get(id);
    if (!t) { socket.close(4404, "Terminal nicht gefunden"); return; }
    if (t.art === "chat") {
      // Verlauf ggf. erst aus dem Transkript holen, dann anmelden: so geht zwischen Stand und Hören nichts verloren
      void verlaufLaden(t).then(() => {
        const aktuell = liste.get(id);
        if (!aktuell || socket.readyState !== 1) return;
        const stand = aktuell.chat?.stand() ?? { eintraege: aktuell.eintraege, zustand: { arbeitet: false, modell: aktuell.modell ?? "fable", modus: aktuell.modus ?? "default" } };
        aktuell.hoerer.add(socket);
        socket.send(JSON.stringify({ typ: "verlauf", info: info(aktuell), chat: stand }));
      });
    } else {
      t.hoerer.add(socket);
      socket.send(JSON.stringify({ typ: "verlauf", daten: t.puffer, info: info(t) }));
    }
    socket.on("message", (roh: Buffer) => {
      let n: { typ?: string; daten?: string; cols?: number; rows?: number };
      try { n = JSON.parse(roh.toString()); } catch { return; }
      const chat = liste.get(id)?.chat;
      if (liste.get(id)?.art === "chat") {
        if (!n || typeof n !== "object") return;
        const c = n as unknown as ChatVomClient;
        // Jede Nachricht mit id wird quittiert, auch die abgelehnte: erst dann leert die Seite ihren Entwurf
        const quittung = (m: ChatVomServer) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
        const nid = c.typ === "nachricht" && typeof c.id === "string" && c.id.length > 0 && c.id.length <= 64 ? c.id : null;
        if (!chat) { if (nid) quittung({ typ: "abgelehnt", id: nid, grund: "Die Sitzung ist beendet" }); return; }
        if (c.typ === "nachricht") {
          const t = liste.get(id);
          const r = chat.annehmen(c.text, c.bilder);
          if (r.ok && t) titelAusNachricht(t, typeof c.text === "string" && c.text.trim() ? c.text : "Bild");
          if (nid) quittung(r.ok ? { typ: "angenommen", id: nid } : { typ: "abgelehnt", id: nid, grund: r.grund });
        }
        else if (c.typ === "abbrechen") void chat.abbrechen();
        else if (c.typ === "freigabe") chat.freigabe(c.id, c.antwort, c.antworten);
        else if (c.typ === "modus") chat.modus(c.modus);
        else if (c.typ === "modell") chat.modell(c.modell);
        return;
      }
      // Nach Fortsetzen steht unter derselben ID ein neues Objekt: immer das aktuelle nehmen
      const prozess = liste.get(id)?.prozess;
      if (!prozess) return;
      if (n.typ === "eingabe" && typeof n.daten === "string") prozess.write(n.daten);
      if (n.typ === "groesse" && Number.isInteger(n.cols) && Number.isInteger(n.rows) && n.cols! > 1 && n.rows! > 1 && n.cols! < 1000 && n.rows! < 500) {
        try { prozess.resize(n.cols!, n.rows!); } catch {}
      }
    });
    socket.on("close", () => liste.get(id)?.hoerer.delete(socket));
  });

  // Beim Beenden alle Shells mitnehmen, sonst bleiben verwaiste Prozesse
  app.addHook("onClose", async () => {
    await speichern();
    for (const t of liste.values()) { try { t.prozess?.kill(); } catch {} t.chat?.beenden(); }
  });
}
