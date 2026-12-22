// Fasst alle Scanner zu einem Gesamtstand zusammen (für API und Schnappschuss).
import fs from "node:fs/promises";
import { inventar, skillOverrides, type Datei } from "./inventar.ts";
import { projekte } from "./projekte.ts";
import { liveRunde } from "./sitzungen/live.ts";
import { verlauf, tagVon, type TokenSumme } from "./sitzungen/verlauf.ts";
import { leseRegister } from "./sitzungen/register.ts";
import { tabTitelJeSitzung, waehleTitel } from "./sitzungen/titel.ts";
import { alleBefunde, sortiereBefunde } from "./befunde/index.ts";
import { pruefeTeam } from "./befunde/team.ts";
import { alleLaeufe, familie, rollen, werteAus } from "./team.ts";
import { neuerKontext } from "./befunde/typen.ts";
import { kontextringe, skillKosten } from "./befunde/kontext.ts";
import { claudeKandidaten } from "./claude-pfad.ts";
import { wurzeln } from "./pfade.ts";

export interface McpServer { name: string; art: string; ziel: string }

export const GEHEIM = /key|token|secret|passw|auth|bearer|credential/i;

export function maskiereUrl(url: string) {
  try {
    const u = new URL(url);
    if (u.username || u.password) { u.username = "•••"; u.password = ""; }
    for (const k of [...u.searchParams.keys()]) u.searchParams.set(k, "•••");
    return u.toString();
  } catch {
    return "•••";
  }
}

// Ziel einer http-Adresse: ohne Zugangsdaten, Query und Fragment, ID-artige Pfadteile gekürzt
export function zielHttp(url: string): string {
  try {
    const u = new URL(url);
    const teile = u.pathname.split("/").map((s) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) || /^[A-Za-z0-9_-]{20,}$/.test(s) || /^\d{6,}$/.test(s) ? "…" : s));
    return u.protocol + "//" + u.host + teile.join("/");
  } catch {
    return maskiereUrl(url);
  }
}

const KOPFZEILE = /^(--header|--headers|-H)$/i;
const KOPFZEILE_GLEICH = /^(--header|--headers|-H)=/i;
const maskiereKopf = (wert: string) => {
  const i = wert.indexOf(":");
  return i > 0 ? wert.slice(0, i + 1) + " •••" : "•••";
};

// Wert nach einem Header-Schalter und nach geheimen Schaltern, "schalter=wert", Bearer/Basic-Werte, Adressen
// (ohne Zugangsdaten, Query, Fragment) und lange zeichenhafte Werte maskieren.
export function maskiereArgumente(args: string[]) {
  return args.map((a, i) => {
    const davor = args[i - 1] ?? "";
    if (i > 0 && KOPFZEILE.test(davor)) return maskiereKopf(a);
    if (KOPFZEILE_GLEICH.test(a)) { const k = a.indexOf("="); return a.slice(0, k + 1) + maskiereKopf(a.slice(k + 1)); }
    if (i > 0 && GEHEIM.test(davor) && davor.startsWith("-")) return "•••";
    if (/=/.test(a) && GEHEIM.test(a.split("=")[0])) return a.split("=")[0] + "=•••";
    let t = a.replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 •••");
    if (/^https?:\/\//i.test(t)) t = zielHttp(t);
    if (/^[A-Za-z0-9_\-]{32,}$/.test(t)) return "•••";
    return t;
  });
}

// Nur Name, Art und Ziel der MCP-Server; ~/.claude.json enthält auch Kontodaten.
export async function mcpServer(): Promise<McpServer[]> {
  try {
    const j = JSON.parse(await fs.readFile(wurzeln().claudeJson, "utf8"));
    return Object.entries(j.mcpServers ?? {}).map(([name, s]) => {
      const c = s as { type?: string; url?: string; command?: string; args?: string[] };
      return { name, art: c.type ?? (c.url ? "http" : "stdio"), ziel: c.url ? maskiereUrl(c.url) : maskiereArgumente([c.command ?? "", ...(c.args ?? [])]).filter(Boolean).join(" ") };
    });
  } catch {
    return [];
  }
}

const summe = (z: TokenSumme) => z.ein + z.aus + z.cacheLesen + z.cacheSchreiben;

export async function gesamtstand(jetzt = Date.now()) {
  const dateien: Datei[] = await inventar();
  const [proj, live, histRoh, claude, mcp, register] = await Promise.all([projekte(dateien), liveRunde(jetzt), verlauf(), claudeKandidaten(), mcpServer(), leseRegister()]);
  // Gleiche Namen wie in der Live-Liste: HQ-Tab, Register, custom-title, ai-title, erster Prompt
  const tabs = tabTitelJeSitzung();
  const regName = new Map(register.map((r) => [r.sessionId, r.name]));
  const hist = histRoh.map((s) => ({ ...s, titel: waehleTitel({ tab: tabs.get(s.id), register: regName.get(s.id), custom: s.customTitel, ai: s.titel, prompt: s.ersterPrompt ?? s.prompt }) }));
  const k = neuerKontext(dateien, proj, jetzt);
  const [grund, ringe, rl, laeufe] = await Promise.all([alleBefunde(k), kontextringe(k), rollen(proj), alleLaeufe()]);
  // Kopf: jede Hauptsitzung mit dem Modell, das dort die meisten Antworten gab
  const kopf = hist.map((s) => ({ familie: familie(Object.entries(s.modelle).sort((x, y) => y[1] - x[1])[0]?.[0]), tokens: s.tokens }));
  const team = werteAus(rl, laeufe, kopf);
  const befunde = sortiereBefunde([...grund, ...pruefeTeam(team, jetzt)]);

  // Tokens je Tag über alle Sitzungen, letzte 30 Tage
  const tage: { tag: string; tokens: TokenSumme }[] = [];
  for (let i = 29; i >= 0; i--) {
    const tag = tagVon(jetzt - i * 86_400_000);
    const z: TokenSumme = { ein: 0, aus: 0, cacheLesen: 0, cacheSchreiben: 0 };
    for (const s of hist) {
      const t = s.tage[tag];
      if (t) { z.ein += t.ein; z.aus += t.aus; z.cacheLesen += t.cacheLesen; z.cacheSchreiben += t.cacheSchreiben; }
    }
    tage.push({ tag, tokens: z });
  }
  const werkzeuge: Record<string, number> = {};
  for (const s of hist) for (const [n, c] of Object.entries(s.werkzeuge)) werkzeuge[n] = (werkzeuge[n] ?? 0) + c;

  // Skill-Bibliothek: je Skill alles, was die Ansicht braucht; lokalGesperrt heißt, settings.local.json hat einen eigenen Wert
  const lokal = (await skillOverrides(wurzeln().claude)).lokal;
  const skillListe = dateien.filter((d) => d.gruppe === "skills").map((d) => {
    const name = d.projekt ?? d.name;
    const kosten = skillKosten(d);
    return {
      name, pfad: d.pfad, beschreibung: d.beschreibung ?? "", eigene: !d.nurLesen, zustand: d.skillZustand ?? "on",
      tokensVoll: kosten.voll, tokensJetzt: kosten.jetzt, lokalGesperrt: Object.hasOwn(lokal, name),
    };
  });

  const w = wurzeln();
  return {
    erstellt: jetzt,
    // Nur was die Anzeige braucht: Pfade kürzen, Akten verlinken, Archivordner benennen
    pfade: { home: w.home, arbeit: w.arbeit, projektwurzeln: w.projektwurzeln, einzelprojekte: w.einzelprojekte, archivOrdner: w.archivOrdner, outline: w.outline },
    skills: skillListe,
    claude,
    mcp,
    dateien,
    projekte: proj,
    live,
    sitzungen: hist.map(({ tage: _t, pos: _p, letzteNachricht: _l, werkzeuge: w, customTitel: _c, ersterPrompt: _e, ...rest }) => ({
      ...rest,
      tokensGesamt: summe(rest.tokens),
      werkzeugeTop: Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, 5),
    })),
    tage,
    werkzeuge: Object.entries(werkzeuge).sort((a, b) => b[1] - a[1]).slice(0, 12),
    befunde,
    kontext: ringe,
    team,
  };
}

export type Gesamtstand = Awaited<ReturnType<typeof gesamtstand>>;
