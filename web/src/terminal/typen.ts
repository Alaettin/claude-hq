// Spiegel von TerminalInfo aus server/terminal.ts (nur der Typ, damit die Seite keine Server-Datei laden muss).
import type { ChatModell, ChatModus } from "./chat-typen.ts";
export type TerminalArt = "chat" | "claude" | "powershell";
export interface TerminalInfo {
  id: string; art: TerminalArt; ordner: string; titel: string; sitzung: string | null;
  start: number; ende: number | null; code: number | null; laeuft: boolean;
  /** Tab im freien Ordner (Chat ohne Projekt) */
  frei?: boolean;
  /** Nur bei Chat-Tabs: gewähltes Modell und Modus (der Server schickt sie mit) */
  modell?: ChatModell; modus?: ChatModus;
  /** Nur bei Chat-Tabs: Titel ist noch der Platzhalter, die erste Nachricht benennt den Tab */
  titelAuto?: boolean;
  /** Nur bei laufenden Chat-Tabs: Claude wartet auf den Nutzer, Wert ist das Werkzeug */
  wartet?: string;
}

/** Wofür ein Chat-Tab auf den Nutzer wartet, als kurzes Wort für die Tab-Marke */
export function wartetWort(werkzeug: string): { wort: string; frage: boolean } {
  if (werkzeug === "AskUserQuestion") return { wort: "Frage", frage: true };
  if (werkzeug === "ExitPlanMode") return { wort: "Plan", frage: true };
  return { wort: "Freigabe", frage: false };
}
/** Claude steckt im Tab, ob als Chat oder im Terminal */
export const istClaude = (art: TerminalArt) => art === "chat" || art === "claude";
export const ordnerName = (pfad: string) => pfad.split(/[\\/]/).filter(Boolean).at(-1) ?? pfad;
