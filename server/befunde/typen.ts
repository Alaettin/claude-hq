import fs from "node:fs/promises";
import type { Datei } from "../inventar.ts";
import type { Projekt } from "../projekte.ts";

export type Schwere = "hoch" | "mittel" | "niedrig" | "hinweis";

export interface Befund {
  id: string;
  pruefung: string;
  schwere: Schwere;
  titel: string;
  detail: string;
  datei?: string;
  zeile?: number;
  // Auftrag für „Mit Claude beheben“ und der Ordner, in dem Claude dafür startet
  auftrag?: string;
  ordner?: string;
}

export interface Kontext {
  inventar: Datei[];
  projekte: Projekt[];
  text: (pfad: string) => Promise<string>;
  jetzt: number;
}

export function neuerKontext(inventar: Datei[], projekte: Projekt[], jetzt = Date.now()): Kontext {
  const cache = new Map<string, Promise<string>>();
  return {
    inventar,
    projekte,
    jetzt,
    text: (pfad) => {
      if (!cache.has(pfad)) cache.set(pfad, fs.readFile(pfad, "utf8").catch(() => ""));
      return cache.get(pfad)!;
    },
  };
}

export type Pruefung = (k: Kontext) => Promise<Befund[]>;

// Zeilennummer (ab 1) des ersten Vorkommens
export function zeileVon(text: string, index: number) {
  return text.slice(0, index).split("\n").length;
}
