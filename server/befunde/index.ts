import type { Befund, Kontext, Schwere } from "./typen.ts";
import { pruefeKontext } from "./kontext.ts";
import { pruefeMemory } from "./memory.ts";
import { pruefeGedankenstriche, pruefeVerweise, pruefeUeberschneidung } from "./texte.ts";
import { pruefeBerechtigungen } from "./berechtigungen.ts";
import { pruefeAufraeumen } from "./aufraeumen.ts";

const RANG: Record<Schwere, number> = { hoch: 0, mittel: 1, niedrig: 2, hinweis: 3 };

export async function alleBefunde(k: Kontext): Promise<Befund[]> {
  const teile = await Promise.all([
    pruefeKontext(k), pruefeMemory(k), pruefeGedankenstriche(k), pruefeVerweise(k),
    pruefeUeberschneidung(k), pruefeBerechtigungen(k), pruefeAufraeumen(k),
  ]);
  return sortiereBefunde(teile.flat());
}

export const sortiereBefunde = (b: Befund[]) => b.toSorted((x, y) => RANG[x.schwere] - RANG[y.schwere]);
