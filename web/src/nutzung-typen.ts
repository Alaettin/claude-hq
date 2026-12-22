// Vertrag zwischen server/nutzung.ts und der Seitenleiste: nur Name, Prozent und Rücksetzzeit, keine Kontodaten.
export interface NutzungsLimit { name: string; prozent: number; zurueck: number | null }
export interface NutzungAntwort {
  limits: NutzungsLimit[];
  /** Zeitpunkt des letzten geglückten Abrufs, null solange keiner geglückt ist */
  zeit: number | null;
  /** Gesetzt, wenn der letzte Abruf scheiterte; limits und zeit bleiben dann vom letzten guten Stand */
  fehler: string | null;
}
