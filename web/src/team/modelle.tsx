// Modellfamilien: feste Farbe je Familie (Datenreihen aus styles.css), nie nach Rang vergeben.
import type { Stand } from "../daten.ts";

export type Lauf = Stand["team"]["laeufe"][number];
export type Familie = Lauf["familie"];

/** Der Kopf der Sitzung (Haupttranskript): zuletzt antwortendes Modell, Tokens gesamt und je Modellfamilie */
export interface Kopf { familie: Familie; modell: string | null; tokens: Lauf["tokens"]; jeFamilie: Partial<Record<Familie, Lauf["tokens"]>> }

export const FAMILIEN: Familie[] = ["fable", "opus", "sonnet", "haiku", "andere"];

export const FAMILIE: Record<Familie, { wort: string; farbe: string; wofuer: string }> = {
  fable: { wort: "Fable", farbe: "var(--color-reihe-2)", wofuer: "Kopf: planen, zerlegen, prüfen" },
  opus: { wort: "Opus", farbe: "var(--color-reihe-3)", wofuer: "schwere Fehler, Architektur, Sicherheit" },
  sonnet: { wort: "Sonnet", farbe: "var(--color-reihe-1)", wofuer: "normale Umsetzung und Tests" },
  haiku: { wort: "Haiku", farbe: "var(--color-reihe-4)", wofuer: "suchen, lesen, mechanische Änderungen" },
  andere: { wort: "Anderes", farbe: "var(--color-still)", wofuer: "Modell nicht erkannt" },
};

export function ModellMarke({ familie }: { familie: Familie }) {
  const f = FAMILIE[familie];
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-text">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: f.farbe }} aria-hidden />
      {f.wort}
    </span>
  );
}

// Ohne Angabe gilt die Vorgabe der Rolle; fehlt auch die, erbt der Subagent das Modell des Kopfes (Fable oder Opus).
export function Wahl({ genannt, familie }: { genannt: boolean | null; familie: Familie }) {
  if (genannt === true) return <span className="text-[12px] text-leise">gewählt</span>;
  if (genannt === false && (familie === "fable" || familie === "opus")) return <span className="text-[12px] text-warn" title="Kein Modell genannt, deshalb das teure Modell des Kopfes">geerbt</span>;
  if (genannt === false) return <span className="text-[12px] text-leise" title="Kein Modell genannt, die Rolle bringt ihr eigenes mit">Vorgabe</span>;
  return <span className="text-[12px] text-still">unbekannt</span>;
}

export const summe = (t: { ein: number; aus: number; cacheLesen: number; cacheSchreiben: number }) =>
  t.ein + t.aus + t.cacheLesen + t.cacheSchreiben;
