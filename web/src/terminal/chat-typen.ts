// Protokoll der Chat-Tabs zwischen Server (server/chat.ts) und Seite (Chat.tsx). Nur Typen und Konstanten,
// damit der Server die Datei per "import type" mitnutzen kann, ohne Code der Seite zu laden.

export const CHAT_MODELLE = ["fable", "opus", "sonnet", "haiku"] as const;
export type ChatModell = (typeof CHAT_MODELLE)[number];
/** Längste Auftragsnachricht in Zeichen; Server und Seite prüfen beide */
export const AUFTRAG_MAX = 60000;

// Bewusst ohne bypassPermissions und dontAsk: Ein Chat-Tab fragt nach, nimmt Edits an oder lässt Claudes Klassifizierer entscheiden (auto).
export const CHAT_MODI = ["default", "acceptEdits", "auto", "plan"] as const;
export type ChatModus = (typeof CHAT_MODI)[number];
/** Nächster Modus im Kreis, nach dem letzten wieder der erste (Umschalt+Tab) */
export const naechsterModus = (m: ChatModus): ChatModus => CHAT_MODI[(CHAT_MODI.indexOf(m) + 1) % CHAT_MODI.length]!;

export const CHAT_BILDTYPEN = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ChatBildTyp = (typeof CHAT_BILDTYPEN)[number];
/** Grenzen je Nachricht; Server und Seite prüfen beide */
export const BILDER_MAX = 10;
export const BILD_BYTES_MAX = 5 * 1024 * 1024;
/** Angehängtes Bild: daten ist base64 ohne data:-Präfix. Leere daten stehen für ein Bild, das sich nicht darstellen lässt (Platzhalter beim Fortsetzen). */
export interface ChatBild { typ: ChatBildTyp; daten: string }

const hat = (b: ArrayLike<number>, ab: number, muster: readonly number[]) => muster.every((v, i) => b[ab + i] === v);
/** Bildtyp aus den ersten Bytes (Magic Bytes): PNG, JPEG, GIF, WebP; sonst null. Mindestens 12 Bytes übergeben. */
export function typAusBytes(b: ArrayLike<number>): ChatBildTyp | null {
  if (hat(b, 0, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (hat(b, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (hat(b, 0, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (hat(b, 0, [0x52, 0x49, 0x46, 0x46]) && hat(b, 8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

interface Basis {
  id: string;
  /** Zeitstempel in ms */
  zeit: number;
  /** tool_use-ID des Agent-Aufrufs, wenn der Eintrag aus einem Subagenten stammt */
  eltern?: string | null;
}

/** Was der Nutzer geschrieben hat */
/** eingereiht: während der Arbeit geschickt, wird erst im nächsten Zug berücksichtigt (der Server löscht die Marke, sobald der laufende Zug endet) */
export interface NutzerEintrag extends Basis { art: "nutzer"; text: string; eingereiht?: boolean; bilder?: ChatBild[] }
/** Antworttext von Claude (Markdown), wächst per delta, bis fertig */
export interface TextEintrag extends Basis { art: "text"; text: string; fertig: boolean }
/** Denkblock; der Text kann leer bleiben */
export interface DenkEintrag extends Basis { art: "denken"; text: string; fertig: boolean }
/** Werkzeug-Aufruf. id ist die tool_use-ID. eingabe ist null, solange sie noch gestreamt wird; ergebnis null, solange das Werkzeug läuft */
export interface WerkzeugEintrag extends Basis {
  art: "werkzeug"; name: string; eingabe: Record<string, unknown> | null;
  ergebnis: string | null; fehler: boolean; fertig: boolean;
  /** Nur beim HQ-Bildwerkzeug (name BILD_WERKZEUG): Fortschritt und Ergebnis der Bilderzeugung über das ChatGPT-Abo */
  bild?: BildStand;
}
/** Name, unter dem Claude das Bildwerkzeug von HQ sieht */
export const BILD_WERKZEUG = "mcp__hq__bild";
export type BildSchritt = "start" | "verbindet" | "zeichnet" | "speichert" | "fertig" | "fehler";
export interface BildStand {
  schritt: BildSchritt;
  /** Zeitpunkt des Starts (ms), die Seite zählt die Sekunden selbst hoch */
  start: number;
  /** Dauer in ms, sobald fertig oder fehlgeschlagen */
  dauer: number | null;
  /** Anzeigename des Bildmodells, etwa "gpt-image-2" */
  modell: string;
  /** UUID der Bilddatei, abrufbar unter /api/bilder/<id>; null bis fertig */
  id: string | null;
  /** Vorschlag für den Dateinamen beim Download, ohne Endung */
  name: string;
  fehler: string | null;
}
export type FreigabeAntwort = "erlauben" | "immer" | "ablehnen";
/**
 * Rückfrage von Claude, ob ein Werkzeug laufen darf. Solange antwort null ist, wartet Claude.
 * Bei werkzeug "AskUserQuestion" ist es eine Frage an den Nutzer (eingabe.questions), bei "ExitPlanMode" ein Plan zur Abnahme (eingabe.plan).
 */
export interface FreigabeEintrag extends Basis {
  art: "freigabe"; werkzeug: string; eingabe: Record<string, unknown>;
  titel: string | null; beschreibung: string | null;
  /** „Immer erlauben“ ist nur möglich, wenn Claude dafür Vorschläge mitliefert und die Regel nicht zu breit wäre */
  immerMoeglich: boolean;
  antwort: FreigabeAntwort | "abgebrochen" | null;
  /** tool_use-ID des Werkzeug-Eintrags, zu dem die Rückfrage gehört (die eigene id ist `f:<tool_use-ID>`) */
  werkzeugId: string | null;
  /** Claude Code verlangt eine bewusste Entscheidung: kein Erlauben per Enter anbieten */
  ohneKuerzel: boolean;
  /** Pfad, der die Rückfrage ausgelöst hat (etwa außerhalb des Arbeitsordners) */
  pfad: string | null;
  /** Bei AskUserQuestion nach der Antwort: Fragetext → gewählte Antwort */
  antworten: Record<string, string> | null;
}
/** Meldung von HQ selbst (Neustart, Fehler, Abbruch) */
export interface HinweisEintrag extends Basis { art: "hinweis"; text: string; stufe: "info" | "fehler" }
/** Ende eines Laufs mit Dauer und Tokens */
export interface AbschlussEintrag extends Basis { art: "abschluss"; dauerMs: number; ein: number; aus: number; fehler: boolean }

export type ChatEintrag = NutzerEintrag | TextEintrag | DenkEintrag | WerkzeugEintrag | FreigabeEintrag | HinweisEintrag | AbschlussEintrag;

export interface ChatZustand {
  /** Claude arbeitet gerade an einer Antwort */
  arbeitet: boolean;
  modell: ChatModell;
  modus: ChatModus;
}

// Server → Seite. Zusätzlich gelten die bestehenden Nachrichten {typ:"info"} und {typ:"ende"} aus terminal.ts.
export type ChatVomServer =
  /** Beim Verbinden: vollständiger Stand. Ersetzt alles, was die Seite bisher hatte. */
  | { typ: "verlauf"; info: unknown; chat: { eintraege: ChatEintrag[]; zustand: ChatZustand } }
  | { typ: "chat"; op: "neu"; eintrag: ChatEintrag }
  /** Hängt text an einen Text- oder Denk-Eintrag an */
  | { typ: "chat"; op: "delta"; id: string; text: string }
  /** Überschreibt Felder eines Eintrags */
  | { typ: "chat"; op: "aendern"; id: string; felder: Partial<ChatEintrag> }
  | { typ: "chat"; op: "zustand"; zustand: ChatZustand }
  /** Quittung für eine Nachricht mit id: Der Server hat sie an Claude gegeben, erst dann darf die Seite den Entwurf leeren */
  | { typ: "angenommen"; id: string }
  /** Die Nachricht wurde nicht angenommen (Sitzung beendet, ungültiges Bild, leer): der Entwurf bleibt stehen */
  | { typ: "abgelehnt"; id: string; grund: string };

// Seite → Server
export type ChatVomClient =
  /** id: kurze Kennung der Nachricht, der Server quittiert sie mit angenommen oder abgelehnt */
  | { typ: "nachricht"; id?: string; text: string; bilder?: ChatBild[] }
  | { typ: "abbrechen" }
  /** antworten nur bei AskUserQuestion: Fragetext → gewählte Antwort */
  | { typ: "freigabe"; id: string; antwort: FreigabeAntwort; antworten?: Record<string, string> }
  | { typ: "modus"; modus: ChatModus }
  | { typ: "modell"; modell: ChatModell };
