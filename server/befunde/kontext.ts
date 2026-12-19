// Was Claude bei jedem Start liest und wie teuer das ist.
// Quelle: code.claude.com/docs/en/memory und /skills (geprüft 18.12.2026):
// MEMORY.md lädt nur die ersten 200 Zeilen oder 25 KB, je nachdem was zuerst greift;
// CLAUDE.md und CLAUDE.local.md des Arbeitsordners und aller Ordner darüber werden geladen;
// Skill-Beschreibungen stehen im Kontext, je Skill auf 1.536 Zeichen gekürzt; skillOverrides kann sie ausblenden.
import fs from "node:fs/promises";
import path from "node:path";
import { tokens, wurzeln } from "../pfade.ts";
import type { Befund, Kontext, Pruefung } from "./typen.ts";
import type { Datei } from "../inventar.ts";
import type { Startkontext, StartkontextAbschnitt } from "../../web/src/archiv-typen.ts";

export const INDEX_ZEILEN = 200;
export const INDEX_BYTES = 25_000;
export const WARNUNG_AB = 0.85;
export const GLOBAL_GRENZE = 2500;
export const SKILL_ZEICHEN = 1536;

export interface Kontextring {
  name: string; tokens: number; dateien: number; pfad?: string;
  // Nur beim Memory-Index: Stand gegen die Ladegrenze
  auslastung?: { zeilen: number; maxZeilen: number; bytes: number; maxBytes: number };
}

// CLAUDE.md und CLAUDE.local.md im Startordner und allen Ordnern darüber (ohne Laufwerkswurzel).
export async function projektRegeln(startordner: string) {
  const gefunden: { pfad: string; zeichen: number }[] = [];
  let ordner = path.resolve(startordner);
  while (path.dirname(ordner) !== ordner) {
    for (const n of ["CLAUDE.md", "CLAUDE.local.md"]) {
      try { gefunden.push({ pfad: path.join(ordner, n), zeichen: (await fs.readFile(path.join(ordner, n), "utf8")).length }); } catch {}
    }
    ordner = path.dirname(ordner);
  }
  return gefunden;
}

// Der Teil von MEMORY.md, den Claude beim Start wirklich lädt
export function geladenerIndex(text: string) {
  let geladen = text.split("\n").slice(0, INDEX_ZEILEN).join("\n");
  if (Buffer.byteLength(geladen) > INDEX_BYTES) geladen = Buffer.from(geladen).subarray(0, INDEX_BYTES).toString("utf8");
  return geladen;
}
export const indexTokens = (text: string) => tokens(geladenerIndex(text).length);
// Zeilen einer Datei: ein abschließendes Zeilenende (LF oder CRLF) beginnt keine weitere Zeile
export const zeilenzahl = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
// Wird MEMORY.md beim Start abgeschnitten?
export const indexAbgeschnitten = (text: string) => zeilenzahl(text) > INDEX_ZEILEN || Buffer.byteLength(text) > INDEX_BYTES;

// Was ein Skill im Startkontext kostet: Name plus gekürzte Beschreibung bei "on", nur der Name bei "name-only",
// nichts bei "user-invocable-only" und "off" (code.claude.com/docs/en/skills, skillOverrides).
export function skillKosten(d: Datei) {
  const name = (d.projekt ?? "").length;
  const voll = tokens(Math.min(SKILL_ZEICHEN, (d.beschreibung ?? "").length) + name + 2);
  const z = d.skillZustand ?? "on";
  return { voll, jetzt: z === "on" ? voll : z === "name-only" ? tokens(name + 2) : 0 };
}

const UEBERSCHRIFT = /^#{1,6}\s/;
export const istUeberschrift = (zeile: string) => UEBERSCHRIFT.test(zeile);
export const istEintrag = (zeile: string) => /^\s*[-*]\s/.test(zeile);
// Erste verlinkte Memory-Datei der Zeile (nur Dateien direkt im Memory-Ordner)
export function verlinkteDatei(zeile: string) {
  const m = /\]\(([^)\s\\/]+\.md)\)/.exec(zeile);
  return m ? m[1] : null;
}

// Startkontext je Ring mit Einzelposten. Die Posten eines Rings summieren sich genau auf den Ringwert:
// bei MEMORY.md bekommt jede Zeile den Zuwachs der Tokens über die bis dahin geladenen Zeichen.
export async function startkontext(k: Kontext, startordner = path.join(wurzeln().arbeit, "Codex")): Promise<Startkontext> {
  const global = k.inventar.find((d) => d.gruppe === "global" && d.name === "CLAUDE.md");
  const index = k.inventar.find((d) => d.gruppe === "memory" && d.name === "MEMORY.md");
  const skills = k.inventar.filter((d) => d.gruppe === "skills");
  const projekt = (await projektRegeln(startordner)).filter((p) => path.resolve(p.pfad) !== path.resolve(global?.pfad ?? ""));

  const abschnitte: StartkontextAbschnitt[] = [];
  let auslastung: Startkontext["memory"]["auslastung"] = null;
  let memoryTokens = 0;
  if (index) {
    const text = await k.text(index.pfad);
    const L = geladenerIndex(text).length;
    memoryTokens = tokens(L);
    auslastung = { zeilen: zeilenzahl(text), maxZeilen: INDEX_ZEILEN, bytes: Buffer.byteLength(text), maxBytes: INDEX_BYTES };
    const zeilen = text.split("\n");
    let pos = 0;
    let akt: StartkontextAbschnitt | null = null;
    zeilen.forEach((roh, i) => {
      const zeile = roh.replace(/\r$/, "");
      const laenge = roh.length + (i < zeilen.length - 1 ? 1 : 0);
      const t = tokens(Math.min(pos + laenge, L)) - tokens(Math.min(pos, L));
      const geladen = pos < L;
      pos += laenge;
      if (istUeberschrift(zeile) || !akt) {
        akt = { abschnitt: istUeberschrift(zeile) ? zeile : null, tokens: 0, zeilen: [] };
        abschnitte.push(akt);
      }
      akt.tokens += t;
      if (istEintrag(zeile)) {
        const datei = verlinkteDatei(zeile);
        const p = datei ? k.projekte.find((x) => x.memory?.datei === datei && !x.archiviert) ?? k.projekte.find((x) => x.memory?.datei === datei) : undefined;
        akt.zeilen.push({ nr: i + 1, zeile, tokens: t, geladen, datei, projekt: p?.name ?? null });
      }
    });
  }
  const skillPosten = skills.map((d) => {
    const kosten = skillKosten(d);
    return { name: d.projekt ?? d.name, pfad: d.pfad, tokens: kosten.jetzt, tokensVoll: kosten.voll, zustand: d.skillZustand ?? "on", synchronisiert: d.nurLesen };
  });
  const projektPosten = projekt.map((p) => ({ name: path.basename(p.pfad), pfad: p.pfad, tokens: tokens(p.zeichen) }));
  const s: Startkontext = {
    gesamt: 0,
    global: { name: "Globale Regeln", tokens: global?.tokens ?? 0, posten: global ? [{ name: global.name, pfad: global.pfad, tokens: global.tokens }] : [] },
    memory: { name: "Memory-Index", tokens: memoryTokens, pfad: index?.pfad ?? null, auslastung, abschnitte },
    projekt: { name: "Projektregeln", tokens: projektPosten.reduce((x, p) => x + p.tokens, 0), startordner, posten: projektPosten },
    skills: { name: "Skill-Beschreibungen", tokens: skillPosten.reduce((x, p) => x + p.tokens, 0), posten: skillPosten },
  };
  s.gesamt = s.global.tokens + s.memory.tokens + s.projekt.tokens + s.skills.tokens;
  return s;
}

export async function kontextringe(k: Kontext, startordner = path.join(wurzeln().arbeit, "Codex")): Promise<Kontextring[]> {
  const s = await startkontext(k, startordner);
  return [
    { name: s.global.name, tokens: s.global.tokens, dateien: s.global.posten.length, pfad: s.global.posten[0]?.pfad },
    { name: s.memory.name, tokens: s.memory.tokens, dateien: s.memory.pfad ? 1 : 0, pfad: s.memory.pfad ?? undefined, auslastung: s.memory.auslastung ?? undefined },
    { name: s.projekt.name, tokens: s.projekt.tokens, dateien: s.projekt.posten.length },
    { name: s.skills.name, tokens: s.skills.tokens, dateien: s.skills.posten.length },
  ];
}

export const pruefeKontext: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const index = k.inventar.find((d) => d.gruppe === "memory" && d.name === "MEMORY.md");
  if (index) {
    const text = await k.text(index.pfad);
    const zeilen = zeilenzahl(text);
    const bytes = Buffer.byteLength(text);
    const ordner = path.dirname(index.pfad);
    const anteil = Math.max(zeilen / INDEX_ZEILEN, bytes / INDEX_BYTES);
    const stand = `${zeilen} von ${INDEX_ZEILEN} Zeilen, ${(bytes / 1000).toFixed(1)} von ${INDEX_BYTES / 1000} KB`;
    if (anteil > 1) {
      befunde.push({
        id: "kontext-index-abgeschnitten", pruefung: "Kontext", schwere: "hoch", datei: index.pfad,
        titel: "Memory-Index wird abgeschnitten, der Rest bleibt unsichtbar",
        detail: `${stand}. Claude Code lädt nur die ersten ${INDEX_ZEILEN} Zeilen oder ${INDEX_BYTES / 1000} KB; Einträge dahinter werden nie erinnert.`,
        auftrag: `Der Memory-Index ${index.pfad} ist zu groß (${stand}) und wird beim Start abgeschnitten. Fasse verwandte Einträge zu Merklisten zusammen, bis er unter ${Math.round(WARNUNG_AB * 100)} % beider Grenzen liegt. Zeig mir den Vorschlag, bevor du schreibst.`,
        ordner,
      });
    } else if (anteil > WARNUNG_AB) {
      befunde.push({
        id: "kontext-index-voll", pruefung: "Kontext", schwere: "mittel", datei: index.pfad,
        titel: `Memory-Index ist zu ${Math.round(anteil * 100)} % voll`,
        detail: `${stand}. Über der Grenze schneidet Claude Code den Index ab.`,
        auftrag: `Der Memory-Index ${index.pfad} nähert sich der Ladegrenze (${stand}). Schlag vor, welche Einträge sich zu Merklisten bündeln lassen. Erst zeigen, dann schreiben.`,
        ordner,
      });
    }
  }
  const global = k.inventar.find((d) => d.gruppe === "global" && d.name === "CLAUDE.md");
  if (global && global.tokens > GLOBAL_GRENZE) {
    befunde.push({
      id: "kontext-global-gross", pruefung: "Kontext", schwere: "mittel", datei: global.pfad,
      titel: `Globale CLAUDE.md kostet rund ${global.tokens} Tokens bei jedem Start`,
      detail: `Mehr als ${GLOBAL_GRENZE} Tokens. Jede Zeile sollte Verhalten ändern.`,
      auftrag: `Prüfe ${global.pfad}: Welche Zeilen ändern kein Verhalten, sind doppelt oder gehören eher in Outline? Mach einen Kürzungsvorschlag mit Begründung je Zeile, schreib aber nichts ohne meine Freigabe.`,
      ordner: path.dirname(global.pfad),
    });
  }
  return befunde;
};
