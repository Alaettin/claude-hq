// Entwurf je Terminal: Text und angehängte Bilder der noch nicht gesendeten Nachricht.
// Liegt außerhalb von React, damit er Ansichtswechsel und Tab-Wechsel übersteht (der Chat wird dabei ausgehängt).
// Der Text wird zusätzlich verzögert in localStorage gespiegelt (übersteht Neuladen), Bilder bleiben im Speicher (Größe).
import { useSyncExternalStore } from "react";
import { BILDER_MAX, type ChatBild } from "./chat-typen.ts";

export interface EntwurfBild extends ChatBild { id: string }
export interface Entwurf { readonly text: string; readonly bilder: readonly EntwurfBild[] }

export const PRAEFIX = "hq-entwurf:";
/** Verzögerung, damit Tippen nicht bei jedem Zeichen in den Speicher schreibt */
export const SCHREIB_VERZOEGERUNG_MS = 400;

const LEER: Entwurf = Object.freeze({ text: "", bilder: Object.freeze([]) as readonly EntwurfBild[] });
const stand = new Map<string, Entwurf>();
const timer = new Map<string, ReturnType<typeof setTimeout>>();
const hoerer = new Set<() => void>();

const speicher = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const melden = () => { for (const h of hoerer) h(); };

function lesen(id: string): string {
  try { return speicher()?.getItem(PRAEFIX + id) ?? ""; } catch { return ""; }
}
function schreibenSofort(id: string) {
  const t = timer.get(id);
  if (t !== undefined) { clearTimeout(t); timer.delete(id); }
  try {
    const text = stand.get(id)?.text ?? "";
    if (text) speicher()?.setItem(PRAEFIX + id, text); else speicher()?.removeItem(PRAEFIX + id);
  } catch { /* Speicher voll oder gesperrt: der Entwurf bleibt im Speicher der Seite */ }
}
function schreibenSpaeter(id: string) {
  const t = timer.get(id);
  if (t !== undefined) clearTimeout(t);
  timer.set(id, setTimeout(() => schreibenSofort(id), SCHREIB_VERZOEGERUNG_MS));
}

/** Aktueller Entwurf; solange sich nichts ändert, dieselbe Referenz (nötig für useSyncExternalStore) */
export function holen(id: string): Entwurf {
  let e = stand.get(id);
  if (!e) {
    const text = lesen(id);
    if (!text) return LEER;
    e = { text, bilder: LEER.bilder };
    stand.set(id, e);
  }
  return e;
}

function setzen(id: string, e: Entwurf) {
  stand.set(id, e);
  melden();
}

export function textSetzen(id: string, text: string) {
  const alt = holen(id);
  if (alt.text === text) return;
  setzen(id, { text, bilder: alt.bilder });
  schreibenSpaeter(id);
}

/** Bilder, die gerade verkleinert werden, je Entwurf. Eigener Zähler außerhalb von React: ein Rendern darf ihn nie überschreiben. */
const inArbeit = new Map<string, number>();

/**
 * Plätze für neue Dateien reservieren: wie viele von `neu` noch Platz haben (angehängte plus laufende zusammen höchstens BILDER_MAX).
 * Jede reservierte Datei meldet sich danach mit platzFrei, auch bei Fehlern.
 */
export function platzReservieren(id: string, neu: number): number {
  const belegt = holen(id).bilder.length + (inArbeit.get(id) ?? 0);
  const platz = Math.max(0, Math.min(neu, BILDER_MAX - belegt));
  if (platz) inArbeit.set(id, (inArbeit.get(id) ?? 0) + platz);
  return platz;
}
export function platzFrei(id: string) {
  const n = (inArbeit.get(id) ?? 0) - 1;
  if (n > 0) inArbeit.set(id, n); else inArbeit.delete(id);
}

export function bilderAnhaengen(id: string, neu: readonly EntwurfBild[]) {
  if (!neu.length) return;
  const alt = holen(id);
  // Harte Obergrenze auch hier: mehr als BILDER_MAX Bilder kann der Server nicht annehmen
  const bilder = [...alt.bilder, ...neu].slice(0, BILDER_MAX);
  if (bilder.length === alt.bilder.length) return;
  setzen(id, { text: alt.text, bilder });
}

export function bildEntfernen(id: string, bildId: string) {
  const alt = holen(id);
  if (!alt.bilder.some((b) => b.id === bildId)) return;
  setzen(id, { text: alt.text, bilder: alt.bilder.filter((b) => b.id !== bildId) });
}

/**
 * Der Server hat die Nachricht angenommen: genau das Gesendete aus dem Entwurf nehmen. Was seit dem Absenden dazugekommen ist
 * (anderer Text, weitere Bilder), bleibt stehen.
 */
export function abgeschickt(id: string, text: string, bildIds: readonly string[]) {
  const alt = holen(id);
  const weg = new Set(bildIds);
  const bilder = alt.bilder.filter((b) => !weg.has(b.id));
  const neuerText = alt.text.trim() === text ? "" : alt.text;
  if (!bilder.length && !neuerText) { leeren(id); return; }
  if (neuerText === alt.text && bilder.length === alt.bilder.length) return;
  setzen(id, { text: neuerText, bilder });
  schreibenSofort(id);
}

/** Text und Bilder weg, auch aus localStorage */
export function leeren(id: string) {
  stand.set(id, LEER);
  schreibenSofort(id);
  melden();
}

/** Terminal wurde geschlossen: alles vergessen */
export function entfernen(id: string) {
  stand.delete(id);
  schreibenSofort(id);
  melden();
}

/** Einträge in localStorage zu Terminals, die es nicht mehr gibt, löschen (beim Laden der Terminal-Liste) */
export function aufraeumen(gueltig: Iterable<string>) {
  const ok = new Set(gueltig);
  for (const id of [...stand.keys()]) if (!ok.has(id)) entfernen(id);
  const s = speicher();
  if (!s) return;
  try {
    const weg: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(PRAEFIX) && !ok.has(k.slice(PRAEFIX.length))) weg.push(k);
    }
    for (const k of weg) s.removeItem(k);
  } catch { /* egal */ }
}

/** Ausstehende Schreibvorgänge sofort ausführen (Seite wird verlassen oder versteckt) */
export function alleSchreiben() { for (const id of [...timer.keys()]) schreibenSofort(id); }

const abonnieren = (h: () => void) => { hoerer.add(h); return () => { hoerer.delete(h); }; };
export const useEntwurf = (id: string): Entwurf => useSyncExternalStore(abonnieren, () => holen(id));

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", alleSchreiben);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") alleSchreiben(); });
}

/** Nur für Tests: Speicher im Arbeitsspeicher und Zeitgeber zurücksetzen */
export function zuruecksetzenFuerTest() {
  for (const t of timer.values()) clearTimeout(t);
  timer.clear(); stand.clear(); hoerer.clear(); inArbeit.clear();
}
