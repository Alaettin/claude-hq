// Datenschicht: Gesamtstand von /api/stand, Live-Sitzungen per SSE von /api/live.
import { use, useSyncExternalStore } from "react";
import type { Gesamtstand } from "../../server/stand.ts";
import { setzeAnzeigePfade } from "./format.ts";

export type Stand = Gesamtstand;
export type Datei = Stand["dateien"][number];
export type Projekt = Stand["projekte"][number];
export type Sitzung = Stand["sitzungen"][number];
export type Live = Stand["live"][number];
export type Befund = Stand["befunde"][number];
export type Schwere = Befund["schwere"];
export type Zustand = Live["zustand"];

export class NichtAngemeldet extends Error {}

export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "content-type": "application/json", ...init?.headers } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (r.status === 401) throw new NichtAngemeldet("Nicht angemeldet. Öffne Claude HQ über start.bat.");
  const daten = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(daten.fehler ?? `Fehler ${r.status}`), { status: r.status, daten });
  return daten as T;
}

let aktuell: Stand | null = null;
const hoerer = new Set<() => void>();
const melden = () => { for (const h of hoerer) h(); };

let erste: Promise<Stand> | null = null;
function ersteLadung() {
  erste ??= api<Stand>("/api/stand").then((s) => { aktuell = s; setzeAnzeigePfade(s.pfade); liveVerbinden(); return s; });
  return erste;
}

export async function standNeuLaden(frisch = true) {
  const s = await api<Stand>(frisch ? "/api/stand?frisch=1" : "/api/stand");
  aktuell = { ...s, live: aktuell?.live ?? s.live };
  setzeAnzeigePfade(s.pfade);
  melden();
  return s;
}

// Der Server liefert beim Nachladen erst den letzten fertigen Stand und liest im Hintergrund neu ein, wenn der
// älter als 15 s ist (ein Scan dauert rund 2,5 s). Kam ein alter Stand, nach kurzer Pause den neuen abholen.
const ALT_AB_MS = 15_000;
const NACHFRAGE_MS = 4_000;
async function nachladen() {
  const s = await standNeuLaden(false);
  if (Date.now() - s.erstellt > ALT_AB_MS) {
    await new Promise((r) => setTimeout(r, NACHFRAGE_MS));
    await standNeuLaden(false);
  }
}

let quelle: EventSource | null = null;
function liveVerbinden() {
  if (quelle) return;
  quelle = new EventSource("/api/live");
  quelle.addEventListener("live", (e) => {
    if (!aktuell) return;
    aktuell = { ...aktuell, live: JSON.parse((e as MessageEvent).data) };
    melden();
  });
  // Dateien und Befunde ändern sich, während Claude arbeitet: alle zwei Minuten nachladen, nur bei sichtbarem Fenster
  setInterval(() => { if (document.visibilityState === "visible") void nachladen().catch(() => {}); }, 120_000);
}

/** Letzter Stand ohne React, etwa für das Mini-Fenster; null, solange noch nichts geladen ist */
export const aktuellerStand = (): Stand | null => aktuell;

export function useStand(): Stand {
  use(ersteLadung());
  return useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => aktuell!);
}

export const summe = (t: { ein: number; aus: number; cacheLesen: number; cacheSchreiben: number }) =>
  t.ein + t.aus + t.cacheLesen + t.cacheSchreiben;
