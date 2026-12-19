// Team-Modus: Rollen aus ~/.claude/agents und den Projekt-Überschreibungen, dazu jeder Subagent-Lauf
// aus den Transkripten (subagents/agent-*.jsonl plus meta.json) mit Rolle, Modell und Tokens.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "./pfade.ts";
import { leseFrontmatter } from "./frontmatter.ts";
import { aktualisiere, neuerEintrag, type TokenSumme, type Verlaufseintrag } from "./sitzungen/verlauf.ts";

export type Familie = "fable" | "opus" | "sonnet" | "haiku" | "andere";

export interface Rolle {
  name: string;
  beschreibung: string | null;
  werkzeuge: string | null;
  verboten: string | null;
  modell: string | null;
  farbe: string | null;
  // "global" oder der Projektname
  quelle: string;
  pfad: string;
  // Projektrolle mit demselben Namen wie eine globale: hat in diesem Projekt Vorrang
  ueberschreibt: boolean;
}

export interface Lauf {
  id: string;
  sitzung: string;
  ordner: string;
  rolle: string;
  // tool_use-ID des Agent-Aufrufs im Chat, soweit die meta.json sie führt (ordnet den Lauf der Karte im Verlauf zu)
  toolUseId: string | null;
  eingebaut: boolean;
  beschreibung: string | null;
  familie: Familie;
  modell: string | null;
  // true: Kopf hat ein Modell genannt; false: Standard geerbt; null: Lauf älter als diese Angabe
  modellGenannt: boolean | null;
  fertig: boolean;
  beginn: number | null;
  ende: number | null;
  tokens: TokenSumme;
  werkzeuge: Record<string, number>;
}

export function familie(modell: string | null | undefined): Familie {
  const m = (modell ?? "").toLowerCase();
  for (const f of ["fable", "opus", "sonnet", "haiku"] as const) if (m.includes(f)) return f;
  return "andere";
}

async function leseRollen(ordner: string, quelle: string): Promise<Rolle[]> {
  let namen: string[] = [];
  try { namen = await fs.readdir(ordner); } catch { return []; }
  const rollen = await Promise.all(namen.filter((n) => n.endsWith(".md")).map(async (n) => {
    const pfad = path.join(ordner, n);
    let text = "";
    try { text = await fs.readFile(pfad, "utf8"); } catch { return null; }
    const f = leseFrontmatter(text).felder;
    const rolle: Rolle = {
      name: f.name || n.slice(0, -3),
      beschreibung: f.description || null,
      werkzeuge: f.tools || null,
      verboten: f.disallowedTools || null,
      modell: f.model || null,
      farbe: f.color || null,
      quelle, pfad, ueberschreibt: false,
    };
    return rolle;
  }));
  return rollen.filter((r): r is Rolle => r !== null);
}

export async function rollen(projekte: { name: string; pfad: string }[]): Promise<Rolle[]> {
  const global = await leseRollen(path.join(wurzeln().claude, "agents"), "global");
  const namen = new Set(global.map((r) => r.name));
  const je = await Promise.all(projekte.map((p) => leseRollen(path.join(p.pfad, ".claude", "agents"), p.name)));
  const projekt = je.flat().map((r) => ({ ...r, ueberschreibt: namen.has(r.name) }));
  return [...global, ...projekt];
}

// Zwischenspeicher je Transkript: nur der Zuwachs wird gelesen
const eintraege = new Map<string, Verlaufseintrag>();

async function leseLauf(unter: string, datei: string, sitzung: string, ordner: string): Promise<Lauf | null> {
  const voll = path.join(unter, datei);
  let st;
  try { st = await fs.stat(voll); } catch { return null; }
  let e = eintraege.get(voll);
  if (!e) { e = neuerEintrag(voll, ordner); eintraege.set(voll, e); }
  await aktualisiere(e, st.size);
  let meta: Record<string, unknown> = {};
  try { meta = JSON.parse(await fs.readFile(voll.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
  // Das tatsächlich verwendete Modell steht in den Antworten; meta.model ist mal Alias, mal volle ID
  const meistes = Object.entries(e.modelle).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const modell = meistes ?? (typeof meta.model === "string" ? meta.model : null);
  const genannt = meta.launchedOnNamedModel === true ? true : meta.modelNotNamed === true ? false : null;
  return {
    id: `${sitzung}/${datei.slice(6, -6)}`,
    sitzung, ordner,
    rolle: typeof meta.agentType === "string" ? meta.agentType : "unbekannt",
    toolUseId: typeof meta.toolUseId === "string" ? meta.toolUseId : null,
    eingebaut: meta.isBuiltIn === true,
    beschreibung: typeof meta.description === "string" ? meta.description : null,
    familie: familie(modell), modell,
    modellGenannt: genannt,
    fertig: meta.finished === true,
    beginn: e.beginn, ende: e.ende,
    tokens: e.tokens, werkzeuge: e.werkzeuge,
  };
}

async function laeufeIn(ordner: string, sitzung: string): Promise<Lauf[]> {
  const unter = path.join(wurzeln().transkripte, ordner, sitzung, "subagents");
  let namen: string[] = [];
  try { namen = await fs.readdir(unter); } catch { return []; }
  const l = await Promise.all(namen.filter((n) => n.startsWith("agent-") && n.endsWith(".jsonl")).map((n) => leseLauf(unter, n, sitzung, ordner)));
  return l.filter((x): x is Lauf => x !== null).sort((a, b) => (a.beginn ?? 0) - (b.beginn ?? 0));
}

export async function alleLaeufe(): Promise<Lauf[]> {
  const w = wurzeln();
  let ordnerListe: string[] = [];
  try { ordnerListe = await fs.readdir(w.transkripte); } catch { return []; }
  const alle: Lauf[] = [];
  for (const ordner of ordnerListe) {
    let namen: string[] = [];
    try { namen = await fs.readdir(path.join(w.transkripte, ordner), { withFileTypes: true }).then((d) => d.filter((x) => x.isDirectory()).map((x) => x.name)); } catch { continue; }
    for (const s of namen) alle.push(...await laeufeIn(ordner, s));
  }
  return alle;
}

// Transkript-Ordner, in dem die Sitzung liegt
async function ordnerDerSitzung(sitzung: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(sitzung)) return null;
  const w = wurzeln();
  let ordnerListe: string[] = [];
  try { ordnerListe = await fs.readdir(w.transkripte); } catch { return null; }
  for (const ordner of ordnerListe) {
    // Das Haupttranskript liegt neben dem Sitzungsordner, der Ordner selbst fehlt ohne Subagenten
    for (const name of [sitzung, `${sitzung}.jsonl`]) {
      try { await fs.stat(path.join(w.transkripte, ordner, name)); return ordner; } catch {}
    }
  }
  return null;
}

// Läufe einer einzelnen Sitzung, für die Team-Seitenleiste am Terminal
export async function laeufeDerSitzung(sitzung: string): Promise<Lauf[]> {
  const ordner = await ordnerDerSitzung(sitzung);
  return ordner ? laeufeIn(ordner, sitzung) : [];
}

// familie und modell: das zuletzt antwortende Modell; jeFamilie trennt die Tokens nach Modell, falls mitten in der Sitzung gewechselt wurde
export interface Kopf { familie: Familie; modell: string | null; tokens: TokenSumme; jeFamilie: Partial<Record<Familie, TokenSumme>> }

// Der Kopf der Sitzung aus dem Haupttranskript, null ohne Transkript
export async function kopfDerSitzung(sitzung: string): Promise<Kopf | null> {
  const ordner = await ordnerDerSitzung(sitzung);
  if (!ordner) return null;
  const voll = path.join(wurzeln().transkripte, ordner, `${sitzung}.jsonl`);
  let st;
  try { st = await fs.stat(voll); } catch { return null; }
  let e = eintraege.get(voll);
  if (!e) { e = neuerEintrag(voll, ordner); eintraege.set(voll, e); }
  await aktualisiere(e, st.size);
  const modell = e.letztesModell;
  const jeFamilie: Kopf["jeFamilie"] = {};
  for (const [m, t] of Object.entries(e.jeModell)) plus((jeFamilie[familie(m)] ??= leer()), t);
  return { familie: familie(modell), modell, tokens: { ...e.tokens }, jeFamilie };
}

export const teuerGeerbt = (l: Lauf) => l.modellGenannt === false && (l.familie === "fable" || l.familie === "opus");

const summe = (t: TokenSumme) => t.ein + t.aus + t.cacheLesen + t.cacheSchreiben;
const plus = (a: TokenSumme, b: TokenSumme) => {
  a.ein += b.ein; a.aus += b.aus; a.cacheLesen += b.cacheLesen; a.cacheSchreiben += b.cacheSchreiben;
};
const leer = (): TokenSumme => ({ ein: 0, aus: 0, cacheLesen: 0, cacheSchreiben: 0 });

export interface Teamauswertung {
  rollen: Rolle[];
  laeufe: Lauf[];
  jeRolle: { rolle: string; aufrufe: number; tokens: number; familien: Partial<Record<Familie, number>>; ohneModell: number }[];
  jeFamilie: { familie: Familie; aufrufe: number; tokens: TokenSumme }[];
  ohneModell: number;
  // ohne genanntes Modell auf Fable oder Opus gelandet: das teure Erbe des Kopfes
  teuerGeerbt: number;
  kopfTokens: number;
  teamTokens: number;
}

// kopf: Tokens der Hauptsitzungen je Modellfamilie, für den Anteil Kopf gegenüber Team
export function werteAus(rl: Rolle[], laeufe: Lauf[], kopf: { familie: Familie; tokens: TokenSumme }[]): Teamauswertung {
  const r = new Map<string, Teamauswertung["jeRolle"][number]>();
  const f = new Map<Familie, Teamauswertung["jeFamilie"][number]>();
  const team = leer();
  for (const l of laeufe) {
    const zr = r.get(l.rolle) ?? { rolle: l.rolle, aufrufe: 0, tokens: 0, familien: {}, ohneModell: 0 };
    zr.aufrufe++; zr.tokens += summe(l.tokens);
    zr.familien[l.familie] = (zr.familien[l.familie] ?? 0) + 1;
    if (l.modellGenannt === false) zr.ohneModell++;
    r.set(l.rolle, zr);
    const zf = f.get(l.familie) ?? { familie: l.familie, aufrufe: 0, tokens: leer() };
    zf.aufrufe++; plus(zf.tokens, l.tokens);
    f.set(l.familie, zf);
    plus(team, l.tokens);
  }
  const kopfSumme = leer();
  for (const k of kopf) plus(kopfSumme, k.tokens);
  return {
    rollen: rl,
    laeufe: laeufe.toSorted((a, b) => (b.beginn ?? 0) - (a.beginn ?? 0)),
    jeRolle: [...r.values()].sort((a, b) => b.aufrufe - a.aufrufe),
    jeFamilie: [...f.values()].sort((a, b) => summe(b.tokens) - summe(a.tokens)),
    ohneModell: laeufe.filter((l) => l.modellGenannt === false).length,
    teuerGeerbt: laeufe.filter(teuerGeerbt).length,
    kopfTokens: summe(kopfSumme),
    teamTokens: summe(team),
  };
}
