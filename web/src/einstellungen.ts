// Einstellungen von Claude HQ (Kopfmodell je Bereich): ein gemeinsamer Zugriff für Einstellungen und Optimieren.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./daten.ts";
import type { Einstellungen, EinstellungSchluessel } from "../../server/einstellungen.ts";
import type { ChatModell } from "./terminal/chat-typen.ts";

export type { Einstellungen, EinstellungSchluessel };

let daten: Einstellungen | null = null;
let ladefehler: string | null = null;
let laden: Promise<void> | null = null;
const hoerer = new Set<() => void>();
const melden = () => { for (const h of hoerer) h(); };

export function einstellungenLaden(): Promise<void> {
  laden ??= api<Einstellungen>("/api/einstellungen")
    .then((e) => { daten = e; ladefehler = null; })
    .catch((e: Error) => { ladefehler = e.message; })
    .finally(() => { laden = null; melden(); });
  return laden;
}

// Laufende Nummer je Schlüssel: nur die jüngste Anfrage eines Schlüssels darf die Anzeige noch ändern
const anfrage: Partial<Record<EinstellungSchluessel, number>> = {};
const feldSetzen = (schluessel: EinstellungSchluessel, modell: ChatModell) => {
  daten = { ...daten!, modelle: { ...daten!.modelle, [schluessel]: modell } };
};

/** Speichert sofort und zeigt die Wahl schon vorher an. Bei einem Fehler kommt der alte Wert zurück und der Fehler wird geworfen.
 *  Aus der Antwort zählt nur der geänderte Schlüssel; eine überholte Antwort ändert nichts. */
export async function modellSetzen(schluessel: EinstellungSchluessel, modell: ChatModell): Promise<void> {
  if (!daten) throw new Error("Die Einstellungen sind noch nicht geladen.");
  const vorher = daten.modelle[schluessel];
  if (vorher === modell) return;
  const nr = (anfrage[schluessel] ?? 0) + 1;
  anfrage[schluessel] = nr;
  feldSetzen(schluessel, modell);
  melden();
  try {
    const antwort = await api<Einstellungen>("/api/einstellungen", { method: "PUT", json: { modelle: { [schluessel]: modell } } });
    if (anfrage[schluessel] === nr && daten) feldSetzen(schluessel, antwort.modelle[schluessel]);
  } catch (e) {
    if (anfrage[schluessel] === nr && daten) feldSetzen(schluessel, vorher);
    throw e;
  } finally { melden(); }
}

export function useEinstellungen(): { daten: Einstellungen | null; fehler: string | null } {
  const d = useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => daten);
  const f = useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => ladefehler);
  useEffect(() => { if (!daten) void einstellungenLaden(); }, []);
  return { daten: d, fehler: f };
}
