// Vertrag zwischen Server (server/archiv.ts) und Seite für Archiv und Startkontext.
// Nur Typen und Konstanten, keine Node-Importe: der Server nutzt sie per import type, die Seite direkt.

export type ArchivArt = "projekt" | "memory" | "skill" | "agent" | "plan";
export const ARCHIV_ARTEN: readonly ArchivArt[] = ["projekt", "memory", "skill", "agent", "plan"];

// Zustand eines Skills laut skillOverrides (fehlt der Eintrag, gilt "on")
export type SkillZustand = "on" | "name-only" | "user-invocable-only" | "off";

// Eine Indexzeile, die beim Archivieren aus MEMORY.md oder einer Merkliste herausgenommen wurde
export interface ArchivIndexzeile {
  // Dateiname im Memory-Ordner, z. B. "MEMORY.md" oder "reference_merkliste_x.md"
  datei: string;
  // Überschriftszeile des Abschnitts (z. B. "## Plattformen & Apps"), null vor der ersten Überschrift
  abschnitt: string | null;
  // Zeile direkt davor und danach (zum exakten Zurücklegen), null am Dateianfang bzw. Dateiende
  vorgaenger: string | null;
  nachfolger: string | null;
  // Die Zeile selbst, ohne Zeilenende
  zeile: string;
}

export interface ArchivVerschiebung { von: string; nach: string }

export interface ArchivEintrag {
  id: string;
  art: ArchivArt;
  // Name, unter dem HQ den Eintrag führt (Projektname, Dateiname, Skill- oder Agent-Name)
  name: string;
  // Hauptpfad vorher und nachher; beim Projekt der Ordner (bleibt, wo er ist), beim Skill die SKILL.md (bleibt)
  ursprung: string;
  ziel: string;
  datum: number;
  // Eingesparte Tokens beim Start; null heißt unbekannt (Agents: nicht belegt, ob die Beschreibung im Startkontext steht)
  ersparnis: number | null;
  dateien: ArchivVerschiebung[];
  indexzeilen: ArchivIndexzeile[];
  // Nur beim Skill: Wert in skillOverrides vor dem Archivieren (null: kein Eintrag)
  skillVorher?: string | null;
  // Nur in der Antwort von GET /api/archiv: Lage beim Laden und eine Erklärung dazu
  lage?: ArchivLage;
  hinweis?: string | null;
}

// archiviert: alles in Ordnung. unklar: ein unterbrochener Vorgang oder ein beschädigter Merker, den HQ nicht sicher
// auflösen kann; HQ ändert nichts, nur "Merker verwerfen" geht. aufgehoben: der Skill wurde inzwischen anders eingestellt.
export type ArchivLage = "archiviert" | "unklar" | "aufgehoben";

// Fehlercodes in der Antwort neben `fehler`
export const ARCHIV_CODE_STAND = "stand-geaendert";
export const ARCHIV_CODE_NAME = "namenskonflikt";
// 409 beim Wiederherstellen, wenn am alten Ort eine andere Datei liegt: `vorschlag` ist der neue Dateiname
export interface ArchivNamenskonflikt { fehler: string; code: typeof ARCHIV_CODE_NAME; vorschlag: string }

export interface ArchivZurueckAntwort { eintrag: ArchivEintrag; hinweis: string | null }

export interface ArchivVorschau {
  art: ArchivArt;
  id: string;
  name: string;
  dateien: ArchivVerschiebung[];
  indexzeilen: { datei: string; abschnitt: string | null; zeile: string }[];
  // Änderung in ~/.claude/settings.json (nur beim Skill)
  settings: { skill: string; vorher: string | null; nachher: "off" } | null;
  // Zeilen, die beim ersten Archivieren einmalig dazukommen (null: steht schon da oder kommt nicht)
  claudeMdNeu: string | null;
  memoryVerweisNeu: string | null;
  ersparnis: number | null;
  hinweise: string[];
  // Fingerabdruck des Plans: POST /api/archiv schickt ihn mit, weicht der Stand ab, kommt 409 mit ARCHIV_CODE_STAND
  stand: string;
  // Verschiebung an der Ladegrenze von MEMORY.md: Zeilen, die danach wieder geladen werden bzw. herausfallen
  grenze: { nachruecken: string[]; verdraengt: string[] } | null;
}

export interface StartkontextDatei { name: string; pfad: string; tokens: number }

export interface StartkontextZeile {
  // Zeilennummer in MEMORY.md (ab 1)
  nr: number;
  zeile: string;
  // Anteil an den Ring-Tokens; 0, wenn die Zeile hinter der Ladegrenze liegt
  tokens: number;
  geladen: boolean;
  // Verlinkte Memory-Datei und das Projekt, dem sie zugeordnet ist
  datei: string | null;
  projekt: string | null;
}

export interface StartkontextAbschnitt {
  abschnitt: string | null;
  // Alle Zeilen des Abschnitts samt Überschrift und Leerzeilen
  tokens: number;
  // Nur Eintragszeilen (beginnen mit "- " oder "* ")
  zeilen: StartkontextZeile[];
}

export interface StartkontextSkill {
  name: string;
  pfad: string;
  // Was der Skill im aktuellen Zustand kostet
  tokens: number;
  // Was er mit Zustand "on" kosten würde (Name plus gekürzte Beschreibung)
  tokensVoll: number;
  zustand: SkillZustand;
  synchronisiert: boolean;
}

export interface Startkontext {
  gesamt: number;
  global: { name: string; tokens: number; posten: StartkontextDatei[] };
  memory: {
    name: string; tokens: number; pfad: string | null;
    auslastung: { zeilen: number; maxZeilen: number; bytes: number; maxBytes: number } | null;
    abschnitte: StartkontextAbschnitt[];
  };
  projekt: { name: string; tokens: number; startordner: string; posten: StartkontextDatei[] };
  skills: { name: string; tokens: number; posten: StartkontextSkill[] };
}

export interface ArchivVorschlag {
  projekt: string;
  pfad: string;
  // Letzte Änderung (Git-Commit oder Ordnerzeit, das Spätere) und Alter in Tagen
  letzteAenderung: number;
  tage: number;
  zeilen: number;
  ersparnis: number;
}

export interface ArchivAntwort {
  eintraege: ArchivEintrag[];
  startkontext: Startkontext;
  vorschlaege: ArchivVorschlag[];
  // Ersparnis aller Vorschläge zusammen; null, wenn MEMORY.md abgeschnitten wird (dann rücken Zeilen nach, nicht addierbar)
  vorschlagSumme: number | null;
}

export const VORSCHLAG_AB_TAGEN = 60;
