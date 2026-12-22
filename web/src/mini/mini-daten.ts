// Was das Mini-Fenster zeigt: nur Hauptsitzungen, die gerade etwas tun, auf dich warten oder eben fertig wurden.
import type { Zustand } from "../daten.ts";

export interface LiveEintrag {
  id: string;
  titel: string;
  eltern: string | null;
  zustand: Zustand;
  werkzeug?: string;
  ziel?: string;
  seit: number;
  arbeitet: boolean;
}

export type MiniGruppe = "wartet" | "arbeitet" | "fertig";

export interface MiniZeile {
  id: string;
  titel: string;
  zustand: Zustand;
  gruppe: MiniGruppe;
  werkzeug?: string;
  ziel?: string;
  seit: number;
  /** Laufende Subagenten dieser Sitzung */
  helfer: number;
}

const WARTET = new Set<Zustand>(["fragt", "freigabe"]);
const REIHE: Record<MiniGruppe, number> = { wartet: 0, arbeitet: 1, fertig: 2 };

function gruppeVon(l: LiveEintrag): MiniGruppe | null {
  if (WARTET.has(l.zustand)) return "wartet";
  if (l.arbeitet) return "arbeitet";
  if (l.zustand === "fertig") return "fertig";
  return null;
}

/** Wartende zuerst (brauchen dich), dann arbeitende, dann eben fertige; innerhalb der Gruppe das Neueste oben */
export function miniZeilen(live: LiveEintrag[]): MiniZeile[] {
  const helfer = new Map<string, number>();
  for (const l of live) if (l.eltern && l.arbeitet) helfer.set(l.eltern, (helfer.get(l.eltern) ?? 0) + 1);
  const zeilen: MiniZeile[] = [];
  for (const l of live) {
    if (l.eltern) continue;
    const gruppe = gruppeVon(l);
    if (!gruppe) continue;
    zeilen.push({ id: l.id, titel: l.titel, zustand: l.zustand, gruppe, werkzeug: l.werkzeug, ziel: l.ziel, seit: l.seit, helfer: helfer.get(l.id) ?? 0 });
  }
  return zeilen.sort((a, b) => REIHE[a.gruppe] - REIHE[b.gruppe] || b.seit - a.seit);
}

/** Kopfzeile: "2 arbeiten, 1 wartet auf dich" */
export function miniKopf(zeilen: MiniZeile[]): string {
  const n = (g: MiniGruppe) => zeilen.filter((z) => z.gruppe === g).length;
  const teile: string[] = [];
  const a = n("arbeitet"), w = n("wartet"), f = n("fertig");
  if (a) teile.push(`${a} ${a === 1 ? "arbeitet" : "arbeiten"}`);
  if (w) teile.push(`${w} ${w === 1 ? "wartet" : "warten"} auf dich`);
  if (f) teile.push(`${f} fertig`);
  return teile.length ? teile.join(", ") : "Gerade läuft nichts";
}

/** Laufzeit seit dem letzten Wechsel: "12 s", "4 min", "1 h 5 min" */
export function laufzeit(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Höchstens max Zeilen zeigen; passen nicht alle, macht die letzte Platz für „+N weitere“ */
export function sichtbar<T>(zeilen: T[], max: number): { zeigen: T[]; mehr: number } {
  if (zeilen.length <= max) return { zeigen: zeilen, mehr: 0 };
  const zeigen = zeilen.slice(0, Math.max(0, max - 1));
  return { zeigen, mehr: zeilen.length - zeigen.length };
}

/** Alles, was im Mini-Fenster sichtbar ist, als ein Text: gleiche Signatur heißt gleiches Bild, also kein neues nötig */
export function miniSignatur(zeilen: MiniZeile[], max: number, jetzt: number): string {
  const { zeigen, mehr } = sichtbar(zeilen, max);
  return JSON.stringify([miniKopf(zeilen), mehr, zeigen.map((z) => [z.titel, z.zustand, z.werkzeug, z.ziel, z.helfer, laufzeit(jetzt - z.seit)])]);
}
