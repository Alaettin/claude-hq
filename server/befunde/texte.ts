// Regeldateien: Gedankenstriche, Verweise ins Leere, doppelte Regeln zwischen global und Projekt.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "../pfade.ts";
import { CLAUDE_MD_ERKENNUNG } from "../archiv-liste.ts";
import type { Befund, Pruefung } from "./typen.ts";
import { zeileVon } from "./typen.ts";

const STRICHE = /[\u2013\u2014]/g;

// Codeblöcke und Inline-Code ausblenden, Länge bleibt gleich (für Zeilennummern).
export function ohneCode(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

// Dateien im Archivordner (Vorgabe _Archiv) sind abgelegt und werden nicht geprüft
export const imArchivOrdner = (pfad: string) => pfad.split(/[\\/]/).includes(wurzeln().archivOrdner);

export function zaehleStriche(text: string) {
  // Zeilen, die das Wort selbst nennen (die Regelzeile), zählen nicht
  const sauber = ohneCode(text).split("\n").map((z) => (/gedankenstrich/i.test(z) ? " ".repeat(z.length) : z)).join("\n");
  const treffer = [...sauber.matchAll(STRICHE)];
  return { anzahl: treffer.length, erste: treffer[0]?.index };
}

export const pruefeGedankenstriche: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const ziele = k.inventar.filter((d) => d.pfad.endsWith(".md") && (d.gruppe === "global" || d.gruppe === "projekte" || d.gruppe === "memory") && !imArchivOrdner(d.pfad));
  for (const d of ziele) {
    const text = await k.text(d.pfad);
    const { anzahl, erste } = zaehleStriche(text);
    if (!anzahl) continue;
    befunde.push({
      id: `striche-${d.pfad}`, pruefung: "Stil", schwere: "niedrig", datei: d.pfad, zeile: zeileVon(text, erste!),
      titel: `${anzahl} Gedankenstrich${anzahl === 1 ? "" : "e"} in ${d.projekt ? `${d.projekt}/` : ""}${d.name}`,
      detail: "Deine Regel: keine Gedankenstriche in generierten Inhalten.",
      auftrag: `Ersetze in ${d.pfad} alle Gedankenstriche (– und —) außerhalb von Code durch Komma, Doppelpunkt, Punkt oder Klammern, ohne den Sinn zu ändern.`,
      ordner: path.dirname(d.pfad),
    });
  }
  return befunde;
};

// Verweise: Markdown-Links auf lokale Dateien und Pfade in Backticks, die mit ~/ oder Laufwerk beginnen.
export function verweise(text: string) {
  const liste: { ziel: string; index: number }[] = [];
  for (const m of text.matchAll(/\]\(([^)\s#]+)\)/g)) {
    if (!/^[a-z]+:/i.test(m[1]) && !m[1].startsWith("/doc/")) liste.push({ ziel: m[1], index: m.index! });
  }
  for (const m of text.matchAll(/`((?:~[\\/]|[A-Za-z]:[\\/])[^`*<>|?\n]+)`/g)) liste.push({ ziel: m[1], index: m.index! });
  return liste;
}

async function existiert(p: string) {
  try { await fs.stat(p); return true; } catch { return false; }
}

export const pruefeVerweise: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const home = wurzeln().home;
  for (const d of k.inventar.filter((d) => (d.name === "CLAUDE.md" || d.name === "AGENTS.md") && !imArchivOrdner(d.pfad))) {
    const text = await k.text(d.pfad);
    const tot: { ziel: string; zeile: number }[] = [];
    // Die Archivzeile von HQ nennt Ordner, die erst beim ersten Archivieren der jeweiligen Art entstehen
    const ohneArchivzeile = text.split("\n").map((z) => (z.includes(CLAUDE_MD_ERKENNUNG) ? " ".repeat(z.length) : z)).join("\n");
    for (const v of verweise(ohneArchivzeile)) {
      const roh = v.ziel.replace(/[\\/]+$/, "");
      const ziel = roh.startsWith("~") ? path.join(home, roh.slice(2)) : path.isAbsolute(roh) ? roh : path.resolve(path.dirname(d.pfad), roh);
      if (!(await existiert(ziel))) tot.push({ ziel: v.ziel, zeile: zeileVon(text, v.index) });
    }
    if (!tot.length) continue;
    const wo = `${d.projekt ? `${d.projekt}/` : ""}${d.name}`;
    befunde.push({
      id: `verweis-${d.pfad}`, pruefung: "Verweise", schwere: "mittel", datei: d.pfad, zeile: tot[0].zeile,
      titel: tot.length === 1 ? `${wo} verweist auf ${tot[0].ziel}, das gibt es nicht` : `${wo} verweist auf ${tot.length} Pfade, die es nicht gibt`,
      detail: "Claude folgt den Verweisen und läuft ins Leere oder handelt nach einer veralteten Annahme.\n" +
        tot.slice(0, 8).map((t) => `Zeile ${t.zeile}: ${t.ziel}`).join("\n") + (tot.length > 8 ? `\n… und ${tot.length - 8} weitere` : ""),
      auftrag: `In ${d.pfad} stehen ${tot.length} Verweise auf Pfade, die nicht existieren (ab Zeile ${tot[0].zeile}). Finde heraus, ob sie verschoben wurden, und korrigiere sie, oder streich die überholten Abschnitte. Zeig mir den Diff vorher.`,
      ordner: path.dirname(d.pfad),
    });
  }
  return befunde;
};

const normal = (z: string) => z.toLowerCase().replace(/[*_`>#-]/g, "").replace(/\s+/g, " ").trim();

export const pruefeUeberschneidung: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const global = k.inventar.find((d) => d.gruppe === "global" && d.name === "CLAUDE.md");
  if (!global) return befunde;
  const regeln = new Set((await k.text(global.pfad)).split("\n").map(normal).filter((z) => z.length >= 30));
  for (const d of k.inventar.filter((d) => d.gruppe === "projekte" && d.name === "CLAUDE.md")) {
    const doppelt = (await k.text(d.pfad)).split("\n").filter((z) => regeln.has(normal(z)));
    if (!doppelt.length) continue;
    befunde.push({
      id: `doppelt-${d.pfad}`, pruefung: "Regeln", schwere: "niedrig", datei: d.pfad,
      titel: `${d.projekt}/CLAUDE.md wiederholt ${doppelt.length} Zeile${doppelt.length === 1 ? "" : "n"} der globalen Regeln`,
      detail: doppelt.slice(0, 5).map((z) => z.trim()).join("\n"),
      auftrag: `${d.pfad} wiederholt Zeilen aus der globalen ~/.claude/CLAUDE.md. Entferne die Wiederholungen, die globale Datei gilt ohnehin. Zeig mir den Diff vorher.`,
      ordner: path.dirname(d.pfad),
    });
  }
  return befunde;
};
