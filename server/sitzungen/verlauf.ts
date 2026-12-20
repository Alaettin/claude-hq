// Verlauf aller Transkripte mit Tokenverbrauch je Tag. Liest jede Datei einmal vollständig als Strom
// und danach nur den Zuwachs; der Stand liegt in ~/.claude-hq/index.json.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { wurzeln } from "../pfade.ts";
import { nutzerPrompt } from "./zustand.ts";

export interface TokenSumme { ein: number; aus: number; cacheLesen: number; cacheSchreiben: number }

export interface Verlaufseintrag {
  id: string;
  datei: string;
  ordner: string;
  // Arbeitsordner der Sitzung, für Fortsetzen im richtigen Ordner
  cwd: string | null;
  titel: string | null;
  // custom-title aus dem Transkript
  customTitel: string | null;
  prompt: string | null;
  // Erster Prompt der Sitzung (prompt ist der letzte)
  ersterPrompt: string | null;
  beginn: number | null;
  ende: number | null;
  groesse: number;
  nachrichten: number;
  tokens: TokenSumme;
  tage: Record<string, TokenSumme>;
  werkzeuge: Record<string, number>;
  modelle: Record<string, number>;
  // Tokens je Modell und das zuletzt antwortende Modell: Wechsel mitten in der Sitzung (/model, Auswahl im Chat)
  jeModell: Record<string, TokenSumme>;
  letztesModell: string | null;
  // interner Lesestand
  pos: number;
  letzteNachricht: string | null;
}

const leer = (): TokenSumme => ({ ein: 0, aus: 0, cacheLesen: 0, cacheSchreiben: 0 });

export function tagVon(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addiere(z: TokenSumme, u: Record<string, number | undefined>) {
  z.ein += u.input_tokens ?? 0;
  z.aus += u.output_tokens ?? 0;
  z.cacheLesen += u.cache_read_input_tokens ?? 0;
  z.cacheSchreiben += u.cache_creation_input_tokens ?? 0;
}

// Verarbeitet eine Zeile. Exportiert, damit die Regeln ohne Dateien testbar sind.
export function verarbeiteVerlaufszeile(e: Verlaufseintrag, zeile: string) {
  if (zeile.startsWith('{"type":"ai-title"')) {
    try { e.titel = JSON.parse(zeile).aiTitle ?? e.titel; } catch {}
    return;
  }
  if (zeile.startsWith('{"type":"custom-title"')) {
    try { e.customTitel = JSON.parse(zeile).customTitle ?? e.customTitel; } catch {}
    return;
  }
  if (zeile.startsWith('{"type":"last-prompt"')) {
    try { e.prompt = JSON.parse(zeile).lastPrompt ?? e.prompt; } catch {}
    return;
  }
  const istAssistent = zeile.includes('"type":"assistant"');
  const istNutzer = zeile.includes('"type":"user"');
  if (!istAssistent && !istNutzer) return;
  let o;
  try { o = JSON.parse(zeile); } catch { return; }
  if (o.type !== "assistant" && o.type !== "user") return;
  if (!e.cwd && typeof o.cwd === "string") e.cwd = o.cwd;
  const t = Date.parse(o.timestamp);
  if (Number.isFinite(t)) {
    e.beginn = e.beginn === null ? t : Math.min(e.beginn, t);
    e.ende = e.ende === null ? t : Math.max(e.ende, t);
  }
  if (o.type === "user") {
    // Aus VS Code kommt der Text als Blockliste, aus dem Terminal als Zeichenkette; Werkzeugergebnisse zählen nicht.
    const inhalt = o.message?.content;
    const istText = typeof inhalt === "string"
      || (Array.isArray(inhalt) && inhalt.some((c: { type?: string }) => c.type === "text"));
    if (istText && !o.isMeta && !o.isCompactSummary) e.nachrichten++;
    if (!e.ersterPrompt) e.ersterPrompt = nutzerPrompt(o);
    return;
  }
  for (const c of o.message?.content ?? []) {
    if (c.type === "tool_use") e.werkzeuge[c.name] = (e.werkzeuge[c.name] ?? 0) + 1;
  }
  // Jeder Inhaltsblock einer Antwort steht in einer eigenen Zeile mit derselben usage: nur einmal zählen.
  const id = o.message?.id;
  if (!o.message?.usage || !id || id === e.letzteNachricht) return;
  e.letzteNachricht = id;
  addiere(e.tokens, o.message.usage);
  if (Number.isFinite(t)) addiere((e.tage[tagVon(t)] ??= leer()), o.message.usage);
  const m = o.message.model;
  if (m) e.modelle[m] = (e.modelle[m] ?? 0) + 1;
  // "<synthetic>" sind Meldungen von Claude Code selbst, kein Modell
  if (m && m !== "<synthetic>") {
    addiere((e.jeModell[m] ??= leer()), o.message.usage);
    e.letztesModell = m;
  }
}

export function neuerEintrag(datei: string, ordner: string): Verlaufseintrag {
  return {
    id: path.basename(datei, ".jsonl"), datei, ordner, cwd: null, titel: null, customTitel: null, prompt: null, ersterPrompt: null, beginn: null, ende: null,
    groesse: 0, nachrichten: 0, tokens: leer(), tage: {}, werkzeuge: {}, modelle: {}, jeModell: {}, letztesModell: null, pos: 0, letzteNachricht: null,
  };
}

export async function aktualisiere(e: Verlaufseintrag, groesse: number) {
  if (groesse < e.pos) Object.assign(e, neuerEintrag(e.datei, e.ordner), { pos: 0 });
  if (groesse === e.pos) return;
  const strom = fs.createReadStream(e.datei, { start: e.pos, end: groesse - 1 });
  const zeilen = readline.createInterface({ input: strom, crlfDelay: Infinity });
  let gelesen = 0;
  let letzteVollstaendig = 0;
  for await (const z of zeilen) {
    gelesen += Buffer.byteLength(z) + 1;
    // Nur bis zur letzten vollständigen Zeile übernehmen; eine halbe letzte Zeile kommt beim nächsten Mal.
    if (e.pos + gelesen > groesse) break;
    verarbeiteVerlaufszeile(e, z);
    letzteVollstaendig = gelesen;
  }
  e.pos += letzteVollstaendig;
  e.groesse = groesse;
}

export async function verlauf(cachePfad = path.join(wurzeln().hq, "index.json")): Promise<Verlaufseintrag[]> {
  const w = wurzeln();
  let cache: Record<string, Verlaufseintrag> = {};
  try { cache = JSON.parse(await fsp.readFile(cachePfad, "utf8")); } catch {}
  const ergebnis: Verlaufseintrag[] = [];
  let ordnerListe: string[] = [];
  try { ordnerListe = await fsp.readdir(w.transkripte); } catch {}
  for (const ordner of ordnerListe) {
    let namen: string[] = [];
    try { namen = await fsp.readdir(path.join(w.transkripte, ordner)); } catch { continue; }
    for (const n of namen) {
      if (!n.endsWith(".jsonl")) continue;
      const datei = path.join(w.transkripte, ordner, n);
      let st;
      try { st = await fsp.stat(datei); } catch { continue; }
      // Einträge aus einer älteren Fassung ohne cwd, Tokens je Modell oder ersten Prompt einmal neu lesen
      const e = cache[datei] && "cwd" in cache[datei] && "jeModell" in cache[datei] && "ersterPrompt" in cache[datei] ? cache[datei] : neuerEintrag(datei, ordner);
      await aktualisiere(e, st.size);
      ergebnis.push(e);
    }
  }
  await fsp.mkdir(path.dirname(cachePfad), { recursive: true });
  await fsp.writeFile(cachePfad, JSON.stringify(Object.fromEntries(ergebnis.map((e) => [e.datei, e]))));
  return ergebnis.sort((a, b) => (b.ende ?? 0) - (a.ende ?? 0));
}
