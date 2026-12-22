// Seitenweise Listen: reine Rechnung, damit sie ohne Browser prüfbar ist. Die Anzeige steht in design/seiten.tsx.

export interface Seite<T> {
  eintraege: T[];
  /** Geklemmte Seitennummer, ab 1 */
  nr: number;
  seiten: number;
  /** Erster und letzter gezeigter Eintrag, ab 1; bei leerer Liste 0 */
  von: number;
  bis: number;
  gesamt: number;
}

export function seite<T>(liste: readonly T[], nr: number, groesse: number): Seite<T> {
  const g = Math.max(1, Math.floor(groesse));
  const seiten = Math.max(1, Math.ceil(liste.length / g));
  const n = Math.min(Math.max(1, Math.floor(nr) || 1), seiten);
  const start = (n - 1) * g;
  const eintraege = liste.slice(start, start + g);
  return { eintraege, nr: n, seiten, von: eintraege.length ? start + 1 : 0, bis: start + eintraege.length, gesamt: liste.length };
}

/** Seite, auf der der Eintrag mit diesem Index (ab 0) steht; ein Index unter 0 ergibt Seite 1 */
export const seiteVon = (index: number, groesse: number) => (index < 0 ? 1 : Math.floor(index / Math.max(1, Math.floor(groesse))) + 1);

/** Knöpfe der Leiste: erste, letzte und die Nachbarn der aktuellen Seite, Lücken als null */
export function seitenzahlen(nr: number, seiten: number): (number | null)[] {
  if (seiten <= 7) return Array.from({ length: seiten }, (_, i) => i + 1);
  const zeigen = new Set([1, seiten, nr - 1, nr, nr + 1].filter((n) => n >= 1 && n <= seiten));
  // Am Rand bleiben sonst nur drei Knöpfe stehen
  if (nr <= 3) for (const n of [2, 3, 4]) zeigen.add(n);
  if (nr >= seiten - 2) for (const n of [seiten - 3, seiten - 2, seiten - 1]) zeigen.add(n);
  const aus: (number | null)[] = [];
  let davor = 0;
  for (const n of [...zeigen].sort((a, b) => a - b)) {
    if (n - davor === 2) aus.push(davor + 1);
    else if (n - davor > 2) aus.push(null);
    aus.push(n);
    davor = n;
  }
  return aus;
}
