// Datenschicht für die Limits des Abos in der Seitenleiste. Der Server merkt sich den Abruf fünf Minuten lang,
// darum darf die Seite jede Minute nachfragen.
import { useSyncExternalStore } from "react";
import { api } from "./daten.ts";
import { uhrzeit } from "./format.ts";
import type { NutzungAntwort } from "./nutzung-typen.ts";

export interface NutzungStand { antwort: NutzungAntwort | null; laedt: boolean }

let stand: NutzungStand = { antwort: null, laedt: false };
const hoerer = new Set<() => void>();
const setze = (teil: Partial<NutzungStand>) => { stand = { ...stand, ...teil }; for (const h of hoerer) h(); };

export async function nutzungLaden(frisch = false) {
  if (stand.laedt) return;
  setze({ laedt: true });
  try {
    setze({ antwort: await api<NutzungAntwort>(frisch ? "/api/nutzung?frisch=1" : "/api/nutzung"), laedt: false });
  } catch {
    setze({ antwort: { limits: [], zeit: null, ...stand.antwort, fehler: "Nicht abrufbar" }, laedt: false });
  }
}

const wennSichtbar = () => { if (document.visibilityState === "visible") void nutzungLaden(); };
let takt: ReturnType<typeof setInterval> | undefined;
function abonnieren(h: () => void) {
  hoerer.add(h);
  if (hoerer.size === 1) {
    void nutzungLaden();
    takt = setInterval(wennSichtbar, 60_000);
    document.addEventListener("visibilitychange", wennSichtbar);
  }
  return () => {
    hoerer.delete(h);
    if (hoerer.size === 0) { clearInterval(takt); document.removeEventListener("visibilitychange", wennSichtbar); }
  };
}
export const useNutzung = () => useSyncExternalStore(abonnieren, () => stand);

// ---------- reine Hilfen ----------

const wochentag = new Intl.DateTimeFormat("de-DE", { weekday: "short" });

/** „zurück um 16:50“ am selben Tag, sonst „zurück So., 09:00“; null, wenn unbekannt oder schon vorbei */
export function zurueckText(ms: number | null, jetzt = Date.now()): string | null {
  if (ms === null || ms <= jetzt) return null;
  if (new Date(ms).toDateString() === new Date(jetzt).toDateString()) return `zurück um ${uhrzeit(ms)}`;
  return `zurück ${wochentag.format(ms).replace(/\.$/, "")}., ${uhrzeit(ms)}`;
}

/** Schwellen wie in der Antwort von Anthropic: Warnung ab 75 %, kritisch ab 90 % */
export const nutzungsFarbe = (prozent: number) =>
  prozent >= 90 ? "var(--color-alarm)" : prozent >= 75 ? "var(--color-warn)" : "var(--color-reihe-2)";
