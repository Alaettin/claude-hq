// Liegengebliebenes und Lücken: Sicherungsdateien, Projekte ohne CLAUDE.md.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "../pfade.ts";
import type { Befund, Pruefung } from "./typen.ts";

export const pruefeAufraeumen: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const w = wurzeln();
  let namen: string[] = [];
  try { namen = await fs.readdir(w.claude); } catch {}
  const bak = namen.filter((n) => /\.bak(\b|-|$)/.test(n));
  if (bak.length) {
    befunde.push({
      id: "aufraeumen-bak", pruefung: "Aufräumen", schwere: "hinweis",
      titel: `${bak.length} alte Sicherungsdatei${bak.length === 1 ? "" : "en"} in ~/.claude`,
      detail: bak.join("\n"),
      auftrag: `In ${w.claude} liegen alte Sicherungen: ${bak.join(", ")}. Vergleiche jede mit der aktuellen Datei, sag mir, ob etwas darin fehlt, das noch gebraucht wird, und schlag vor, welche weg können. Nichts löschen ohne meine Freigabe.`,
      ordner: w.claude,
    });
  }
  // Archivierte Projekte ruhen und brauchen keine Regeln
  const ohne = k.projekte.filter((p) => p.git && !p.archiviert && !p.claudeMd && !p.agentsMd);
  if (ohne.length) {
    befunde.push({
      id: "projekte-ohne-claude-md", pruefung: "Projekte", schwere: "hinweis",
      titel: `${ohne.length} Projekte mit Git, aber ohne CLAUDE.md`,
      detail: ohne.map((p) => p.name).join("\n"),
      auftrag: `Diese Projekte haben ein Git-Repo, aber keine CLAUDE.md: ${ohne.map((p) => p.name).join(", ")}. Erstelle je Projekt eine knappe CLAUDE.md aus dem Repo (Befehle zum Bauen und Testen, Aufbau, Besonderheiten), ohne Allgemeinplätze. Zeig mir jede Datei vor dem Anlegen.`,
    });
  }
  return befunde;
};

export { path };
