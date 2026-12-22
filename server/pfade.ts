// Alle Wurzeln an einer Stelle. Tests setzen CLAUDE_HQ_HOME und CLAUDE_HQ_ARBEIT auf Temp-Ordner.
// Die Vorgaben lassen sich in den Einstellungen überschreiben (server/einstellungen.ts ruft setzePfade).
import os from "node:os";
import path from "node:path";

// Was sich einstellen lässt. Fehlt ein Feld, gilt die Vorgabe.
export interface PfadVorgaben {
  claude?: string;
  memory?: string;
  skills?: string;
  plaene?: string;
  // Hier sucht HQ nach CLAUDE.md und .claude-Ordnern, und hier darf die Datei-Zentrale lesen und schreiben
  arbeit?: string;
  // Jeder Unterordner einer Projektwurzel ist ein Projekt
  projektwurzeln?: string[];
  // Ordner, die selbst ein Projekt sind
  einzelprojekte?: string[];
  frei?: string;
  archivOrdner?: string;
  startordner?: string;
  outline?: string;
}

export const PFAD_FELDER = ["claude", "memory", "skills", "plaene", "arbeit", "frei", "startordner"] as const;
export const PFAD_LISTEN = ["projektwurzeln", "einzelprojekte"] as const;
export const ARCHIV_ORDNER_VORGABE = "_Archiv";
export const OUTLINE_VORGABE = "https://outline.adogan.de";

const heim = () => process.env.CLAUDE_HQ_HOME || os.homedir();

// Die Überschreibungen gelten nur für den Home-Ordner, für den sie geladen wurden: wechselt ein Test die Wurzeln,
// greifen sie nicht mehr und können nie in einen fremden Ordner zeigen.
let gesetzt: { home: string; vorgaben: PfadVorgaben } = { home: "", vorgaben: {} };
export function setzePfade(vorgaben: PfadVorgaben) {
  gesetzt = { home: heim(), vorgaben };
}

export function wurzeln() {
  const home = heim();
  return berechne(gesetzt.home === home ? gesetzt.vorgaben : {});
}

/** Wurzeln für einen gegebenen Satz Überschreibungen, ohne die gesetzten zu ändern (Vorgaben anzeigen, Eingaben prüfen) */
export const wurzelnAus = (v: PfadVorgaben) => berechne(v);

function berechne(v: PfadVorgaben) {
  const home = heim();
  const claude = v.claude ?? path.join(home, ".claude");
  const arbeit = v.arbeit ?? (process.env.CLAUDE_HQ_ARBEIT || path.join(home, "OneDrive", "Desktop", "Arbeit"));
  const projektwurzeln = v.projektwurzeln ?? [path.join(arbeit, "Claude")];
  const einzelprojekte = v.einzelprojekte ?? [path.join(arbeit, "Codex")];
  return {
    home,
    claude,
    // Kontodatei von Claude Code, liegt immer neben dem Home-Ordner und ist nicht einstellbar
    claudeJson: path.join(home, ".claude.json"),
    memory: v.memory ?? path.join(claude, "memory"),
    skills: v.skills ?? path.join(claude, "skills"),
    plaene: v.plaene ?? path.join(claude, "plans"),
    transkripte: path.join(claude, "projects"),
    // Register der laufenden Claude-Prozesse
    sitzungsRegister: path.join(claude, "sessions"),
    arbeit,
    projektwurzeln,
    einzelprojekte,
    // Unterordner einer Projektwurzel, dessen Inhalt als archiviert gilt
    archivOrdner: v.archivOrdner ?? ARCHIV_ORDNER_VORGABE,
    // Eigener leerer Ordner für Chats ohne Projekt
    frei: v.frei ?? path.join(projektwurzeln[0] ?? path.join(arbeit, "Claude"), "_frei"),
    // Für diesen Ordner wird der Startkontext geschätzt
    startordner: v.startordner ?? einzelprojekte[0] ?? projektwurzeln[0] ?? arbeit,
    outline: v.outline ?? OUTLINE_VORGABE,
    // Eigener Ordner von HQ (Einstellungen, Schlüssel, Sicherungen); nicht einstellbar, hier liegt die Einstellungsdatei selbst
    hq: path.join(home, ".claude-hq"),
  };
}

export type Wurzeln = ReturnType<typeof wurzeln>;

export const drin = (kind: string, wurzel: string) => {
  const r = path.relative(wurzel, kind);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

/** Kurzer Name eines Ordners für Anzeige und Zuordnung: "Claude/messeapp", "Codex". Unter dem Arbeitsordner relativ dazu,
 *  sonst relativ zum Ordner über der Projektwurzel oder dem Einzelprojekt. */
export function ordnerKennung(pfad: string, w: Wurzeln = wurzeln()): string {
  const norm = (p: string) => p.split(path.sep).join("/");
  if (drin(pfad, w.arbeit)) return norm(path.relative(w.arbeit, pfad)) || ".";
  for (const r of [...w.projektwurzeln, ...w.einzelprojekte]) if (drin(pfad, r)) return norm(path.relative(path.dirname(r), pfad));
  return norm(pfad);
}

/** Ordner, in denen HQ Dateien lesen und schreiben und Terminals starten darf */
export function erlaubteOrdner(w: Wurzeln = wurzeln()): string[] {
  return [...new Set([w.claude, w.memory, w.skills, w.plaene, w.arbeit, ...w.projektwurzeln, ...w.einzelprojekte, w.frei])];
}

// Grobe Tokenschätzung für deutschen und englischen Text gemischt mit Code.
export const tokens = (zeichen: number) => Math.ceil(zeichen / 3.6);
