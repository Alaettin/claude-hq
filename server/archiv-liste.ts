// Merkliste des Archivs (~/.claude-hq/archiv.json) und feste Wortlaute. Eigenes Modul, damit Projektkarten und
// Befunde sie lesen können, ohne server/archiv.ts (Routen, Schreibzugriffe) zu laden.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "./pfade.ts";
import { ARCHIV_ARTEN, type ArchivEintrag, type ArchivVerschiebung } from "../web/src/archiv-typen.ts";

// Journal eines laufenden Vorgangs: steht im Eintrag, bevor der erste Schritt läuft. Stirbt der Prozess mittendrin,
// löst der nächste Abgleich (GET /api/archiv) den halben Zustand anhand des Dateibestands auf.
export interface JournalText {
  pfad: string;
  // Inhalt vor dem Vorgang (null: Datei gab es nicht), damit ein halber Vorgang zurückgenommen werden kann
  alt: string | null;
  neuHash: string;
}
export interface Journal {
  vorgang: "archivieren" | "wiederherstellen";
  seit: number;
  // Vom Vorgang neu angelegte Ordner: `ordner` samt allen Ordnern bis hinauf zu `oberster`
  ordnerNeu: { ordner: string; oberster: string }[];
  // Verschiebungen in Ausführungsrichtung
  dateien: ArchivVerschiebung[];
  texte: JournalText[];
  // Wert von skillOverridesAngelegt nach Erfolg
  angelegtNachher: boolean;
}
export interface GespeicherterEintrag extends ArchivEintrag {
  // Fehlt bei älteren Einträgen und heißt dann "fertig"
  zustand?: "laeuft" | "fertig";
  journal?: Journal;
}

export interface Merkliste {
  version: 1;
  // HQ hat skillOverrides in settings.json selbst angelegt: ist es wieder leer, darf HQ es entfernen
  skillOverridesAngelegt?: boolean;
  eintraege: GespeicherterEintrag[];
  // Einträge, die die Schemaprüfung nicht bestehen: bleiben beim Schreiben unverändert erhalten
  kaputt: { roh: unknown; grund: string }[];
}

export const merklisteDatei = () => path.join(wurzeln().hq, "archiv.json");
// Archivordner relativ zum Memory-Ordner bzw. unter ~/.claude
export const MEMORY_ARCHIV = "archiv";
export const ARCHIV_INDEX = "ARCHIV.md";
export const ARCHIV_VERWEIS_ZIEL = `${MEMORY_ARCHIV}/${ARCHIV_INDEX}`;

// Feste Wortlaute, an denen HQ erkennt, dass die Zeilen schon da sind
export const CLAUDE_MD_ZEILE = "- **Archiv** (`~/.claude/memory/archiv/ARCHIV.md`, `~/.claude/archiv/`, `Arbeit\\Claude\\_Archiv`): archivierte Projekte, Memory, Agents und Pläne. Nur auf ausdrückliche Bitte lesen.";
export const CLAUDE_MD_ERKENNUNG = "- **Archiv** (`~/.claude/memory/archiv/ARCHIV.md`";
export const CLAUDE_MD_ABSCHNITT = "## Wo was hingehört";
export const MEMORY_VERWEIS = `- [Archiv](${ARCHIV_VERWEIS_ZIEL}): archivierte Einträge, nur auf Bitte lesen`;
export const MEMORY_VERWEIS_ERKENNUNG = `](${ARCHIV_VERWEIS_ZIEL})`;

// ---------- Schemaprüfung ----------

const SKILL_WERTE = new Set(["on", "name-only", "user-invocable-only", "off"]);
const istObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const istText = (x: unknown): x is string => typeof x === "string";
// Eine Zeile ohne Zeilenumbruch (Indexzeilen, Abschnitte)
const istZeile = (x: unknown): x is string => istText(x) && !/[\r\n]/.test(x);
const istVerschiebung = (x: unknown) => istObj(x) && istText(x.von) && istText(x.nach);
const istIndexzeile = (x: unknown) => istObj(x) && istZeile(x.datei) && istZeile(x.zeile)
  && [x.abschnitt, x.vorgaenger, x.nachfolger].every((y) => y === null || istZeile(y));

function pruefeJournal(j: unknown): string | null {
  if (!istObj(j)) return "Journal fehlt";
  if (j.vorgang !== "archivieren" && j.vorgang !== "wiederherstellen") return "Journal ohne Vorgang";
  if (typeof j.seit !== "number" || typeof j.angelegtNachher !== "boolean") return "Journal unvollständig";
  if (!Array.isArray(j.ordnerNeu) || !j.ordnerNeu.every((o) => istObj(o) && istText(o.ordner) && istText(o.oberster))) return "Journal: ordnerNeu ist keine Liste von Ordnern";
  if (!Array.isArray(j.dateien) || !j.dateien.every(istVerschiebung)) return "Journal: dateien ist keine Liste von Verschiebungen";
  if (!Array.isArray(j.texte) || !j.texte.every((t) => istObj(t) && istText(t.pfad) && (t.alt === null || istText(t.alt)) && istText(t.neuHash))) return "Journal: texte ist keine Liste von Textänderungen";
  return null;
}

// Liefert den Grund, warum ein Eintrag ungültig ist, oder null
export function pruefeEintrag(e: unknown): string | null {
  if (!istObj(e)) return "kein Objekt";
  if (!istText(e.id) || !/^[0-9a-f]{12}$/.test(e.id)) return "ungültige Id";
  if (!istText(e.art) || !(ARCHIV_ARTEN as readonly string[]).includes(e.art)) return "unbekannte Art";
  if (!istZeile(e.name) || !istText(e.ursprung) || !istText(e.ziel)) return "Name oder Pfade fehlen";
  if (typeof e.datum !== "number" || !Number.isFinite(e.datum)) return "Datum fehlt";
  if (e.ersparnis !== null && typeof e.ersparnis !== "number") return "Ersparnis ist keine Zahl";
  if (!Array.isArray(e.dateien) || !e.dateien.every(istVerschiebung)) return "dateien ist keine Liste von Verschiebungen";
  if (!Array.isArray(e.indexzeilen) || !e.indexzeilen.every(istIndexzeile)) return "indexzeilen ist keine Liste von Zeilen";
  if (e.skillVorher !== undefined && e.skillVorher !== null && !(istText(e.skillVorher) && SKILL_WERTE.has(e.skillVorher))) return "skillVorher hat einen unerlaubten Wert";
  if (e.zustand !== undefined && e.zustand !== "laeuft" && e.zustand !== "fertig") return "unbekannter Zustand";
  if (e.zustand === "laeuft") return pruefeJournal(e.journal);
  return null;
}

export async function leseMerkliste(): Promise<Merkliste> {
  let text: string;
  try { text = await fs.readFile(merklisteDatei(), "utf8"); } catch { return { version: 1, eintraege: [], kaputt: [] }; }
  let j: unknown;
  try { j = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error("Die Merkliste des Archivs ist kein gültiges JSON"); }
  if (!istObj(j) || !Array.isArray(j.eintraege)) throw new Error("Die Merkliste des Archivs ist beschädigt");
  const m: Merkliste = { version: 1, eintraege: [], kaputt: [] };
  if (j.skillOverridesAngelegt === true) m.skillOverridesAngelegt = true;
  const ids = new Set<string>();
  for (const roh of j.eintraege) {
    let grund = pruefeEintrag(roh);
    if (!grund && ids.has((roh as ArchivEintrag).id)) grund = "doppelte Id";
    if (grund) m.kaputt.push({ roh, grund });
    else { ids.add((roh as ArchivEintrag).id); m.eintraege.push(roh as GespeicherterEintrag); }
  }
  return m;
}

export const merklisteText = (m: Merkliste) => JSON.stringify({
  version: 1,
  ...(m.skillOverridesAngelegt ? { skillOverridesAngelegt: true } : {}),
  eintraege: [...m.eintraege, ...m.kaputt.map((k) => k.roh)],
}, null, 2) + "\n";

// Ein archivierendes Journal heißt: noch nicht archiviert
export const istArchiviert = (e: GespeicherterEintrag) => !(e.zustand === "laeuft" && e.journal?.vorgang === "archivieren");

// Namen der per Merker archivierten Projekte (für die Projektkarten); Fehler zählen als leer
export async function archivierteProjekte(): Promise<Set<string>> {
  try { return new Set((await leseMerkliste()).eintraege.filter((e) => e.art === "projekt" && istArchiviert(e)).map((e) => e.name)); } catch { return new Set(); }
}
