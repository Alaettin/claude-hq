// Verbindung zwischen Team-Leiste und Chat: Die Leiste steht in der Ansicht, der Chat im Bereich darunter.
// Ein Fensterereignis genügt, weil immer nur der Chat des aktiven Tabs gemountet ist.

export const SPRUNG_EREIGNIS = "hq-zu-subagent";

/** Welcher Lauf gemeint ist: mit tool_use-ID eindeutig, sonst Rolle plus Beschreibung als nr-ter von `von` gleichartigen */
export interface SprungWunsch {
  /** id des Chat-Tabs, dessen Team-Leiste geklickt wurde */
  tab: string;
  toolUseId: string | null;
  rolle: string;
  beschreibung: string | null;
  nr: number;
  von: number;
}

export const zuSubagent = (w: SprungWunsch) => window.dispatchEvent(new CustomEvent<SprungWunsch>(SPRUNG_EREIGNIS, { detail: w }));
