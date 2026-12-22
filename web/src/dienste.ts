// Datenschicht für "Dienste": eine Antwort von /api/dienste, geteilt zwischen der Ansicht und der Navigation.
// Der Statuslauf baut echte Verbindungen auf und läuft nur auf Knopfdruck.
import { useSyncExternalStore } from "react";
import { api } from "./daten.ts";
import type { Dienst, DiensteAntwort, DienstStatusWert, NeuerDienst, ProjektSchalter, ProjektSchalterAntwort } from "./dienste-typen.ts";

// Letzter guter Stand. Meldet der Server "konfigFehler" (Datei nicht lesbar, Liste verkürzt), bleibt er stehen;
// der Hinweis steht getrennt daneben und verschwindet mit der nächsten guten Antwort.
let antwort: DiensteAntwort | null = null;
let konfigFehler: string | null = null;
const hoerer = new Set<() => void>();
const melden = () => { for (const h of hoerer) h(); };
const abonnieren = (h: () => void) => { hoerer.add(h); return () => { hoerer.delete(h); }; };
function uebernehmen(a: DiensteAntwort) {
  konfigFehler = a.konfigFehler;
  if (!a.konfigFehler) antwort = a;
  else if (antwort) antwort = { ...antwort, statusLaeuft: a.statusLaeuft };
  melden();
}

export const useDienste = () => useSyncExternalStore(abonnieren, () => antwort);
export const useKonfigFehler = () => useSyncExternalStore(abonnieren, () => konfigFehler);

let laufendeLadung: Promise<DiensteAntwort> | null = null;
export function diensteLaden(): Promise<DiensteAntwort> {
  laufendeLadung ??= api<DiensteAntwort>("/api/dienste")
    .then((a) => { uebernehmen(a); return a; })
    .finally(() => { laufendeLadung = null; });
  return laufendeLadung;
}

export async function statusPruefen() {
  uebernehmen(await api<DiensteAntwort>("/api/dienste/status", { method: "POST" }));
}

export async function dienstAnlegen(neu: NeuerDienst) {
  await api("/api/dienste", { method: "POST", json: neu });
  await diensteLaden();
}

export async function dienstEntfernen(name: string) {
  await api(`/api/dienste/${encodeURIComponent(name)}`, { method: "DELETE" });
  await diensteLaden();
}

// Schreibzugriffe auf ~/.claude.json laufen nacheinander, nie gleichzeitig
let kette: Promise<unknown> = Promise.resolve();
export function projektSchalten(s: ProjektSchalter) {
  const lauf = kette.catch(() => {}).then(() => api<ProjektSchalterAntwort>("/api/dienste/projekt", { method: "PUT", json: s }));
  kette = lauf;
  return lauf;
}

// ---------- reine Hilfen ----------

export const normPfad = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// "claude.ai Google Drive" → "Google Drive"
export const anzeigeName = (d: Pick<Dienst, "name" | "quelle">) =>
  d.quelle === "claude.ai" ? d.name.replace(/^claude\.ai\s+/i, "") : d.name;

const REIHE: Record<DienstStatusWert, number> = { verbunden: 0, fehler: 1, wartet: 2, aus: 3, ungeprueft: 4, anmeldung: 5 };
export const nachStatus = (a: Dienst, b: Dienst) =>
  REIHE[a.status.wert] - REIHE[b.status.wert] || anzeigeName(a).localeCompare(anzeigeName(b), "de");

// Gruppen der Ansicht nach Zustand statt Herkunft. Ein Konnektor ohne Anmeldung ist schlicht nicht eingerichtet;
// braucht ein eigener Dienst eine Anmeldung, ist das etwas, worum man sich kümmern muss.
export type DienstGruppe = "aufmerksamkeit" | "bereit" | "offen";
export function gruppeVon(d: Pick<Dienst, "quelle" | "status">): DienstGruppe {
  const w = d.status.wert;
  if (w === "fehler" || w === "wartet") return "aufmerksamkeit";
  if (w === "anmeldung") return d.quelle === "claude.ai" ? "offen" : "aufmerksamkeit";
  return "bereit";
}
// Eigene vor Projektdiensten vor Konnektoren, darin nach Name
const HERKUNFT_REIHE: Record<Dienst["quelle"], number> = { eigen: 0, lokal: 1, projektdatei: 1, "claude.ai": 2 };
export const nachHerkunft = (a: Dienst, b: Dienst) =>
  HERKUNFT_REIHE[a.quelle] - HERKUNFT_REIHE[b.quelle] || anzeigeName(a).localeCompare(anzeigeName(b), "de");

export const STATUS_WORT: Record<DienstStatusWert, string> = {
  verbunden: "verbunden",
  anmeldung: "Anmeldung nötig",
  fehler: "Fehler",
  wartet: "wartet auf Freigabe",
  aus: "aus",
  ungeprueft: "ungeprüft",
};

// Eine Zeile je Argument; leere Zeilen entfallen
export const argumenteAus = (text: string) => text.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);

export const ENV_NAME_MUSTER = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
