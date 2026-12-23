// Vertrag zwischen Diktat-Route (server/diktat.ts) und Eingabefeld.
export interface DiktatStand { bereit: boolean; /** Was fehlt, in einem Satz */ grund: string | null }

/** Längste Aufnahme in Sekunden; mit 32 kbit/s bleibt sie weit unter der Größengrenze des Servers */
export const DIKTAT_MAX_S = 600;
export const DIKTAT_BITRATE = 32_000;
