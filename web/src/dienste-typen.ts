// Vertrag zwischen Server (server/dienste.ts) und Seite für "Dienste verwalten".
// Nur Typen und Konstanten, keine Node-Importe: der Server nutzt sie per import type, die Seite direkt.
// Ausgeliefert werden nie Header-Werte, env-Werte, Tokens oder sonstige Felder aus ~/.claude.json.

export type DienstQuelle = "eigen" | "lokal" | "projektdatei" | "claude.ai";
export type DienstArt = "http" | "sse" | "stdio";

// verbunden: erreichbar; anmeldung: Anmeldung nötig; fehler: Verbindung gescheitert; wartet: Freigabe offen;
// aus: für das Projekt abgeschaltet; ungeprueft: noch kein Statuslauf oder "Not checked"
export type DienstStatusWert = "verbunden" | "anmeldung" | "fehler" | "wartet" | "aus" | "ungeprueft";

export interface DienstStatus {
  wert: DienstStatusWert;
  // Kurzer Zusatz (z. B. Fehlerdetails), gekürzt und ohne Zugangsdaten
  text: string | null;
  // Zeitpunkt des Statuslaufs (ms), null bei "ungeprueft" ohne Lauf
  zeit: number | null;
}

export interface Dienst {
  name: string;
  quelle: DienstQuelle;
  // Projektordner bei "lokal" und "projektdatei", sonst null
  projekt: string | null;
  art: DienstArt;
  // Maskiertes Ziel: bei http Ursprung und gekürzter Pfad ohne Query, bei stdio Befehl und maskierte Argumente
  ziel: string;
  hatToken: boolean;
  // Nur Dienste im User-Scope lassen sich über HQ entfernen
  entfernbar: boolean;
  // Projektordner (Pfad aus der Projektliste, sonst wie in der Datei), in denen der Dienst ausgeschaltet ist
  ausIn: string[];
  // Eigene Dienste und claude.ai-Konnektoren prüft der Statuslauf im HQ-Ordner, Dienste eines Projekts ein Lauf in dessen
  // Ordner. false nur, wenn das Projekt noch nie mit Claude geöffnet wurde: dann bleibt der Status "ungeprueft".
  statusMoeglich: boolean;
  /** Warum kein Statuslauf möglich ist, wenn es nicht am ungeöffneten Projekt liegt: Server aus einer .mcp.json sind dort noch nicht bestätigt */
  statusSperre?: "freigabe" | null;
  status: DienstStatus;
}

export interface DienstProjekt {
  name: string;
  pfad: string;
  // Nur wenn ~/.claude.json das Projekt kennt (Claude lief dort einmal), lässt sich der Schalter setzen; sonst 409
  schaltbar: boolean;
}

export interface DiensteAntwort {
  dienste: Dienst[];
  // Bekannte Projektordner, nur für diese darf der Schalter je Projekt gesetzt werden
  projekte: DienstProjekt[];
  // Zeitpunkt des letzten Statuslaufs, null wenn noch keiner lief
  statusZeit: number | null;
  statusLaeuft: boolean;
  // Während der Projektläufe: wie viele Projektordner schon geprüft sind; sonst null
  statusFortschritt: { fertig: number; gesamt: number } | null;
  // Fester Text, wenn ~/.claude.json vorhanden, aber nicht als JSON-Objekt lesbar ist (dann ist die Liste unvollständig); sonst null
  konfigFehler: string | null;
}

// POST /api/dienste
export interface NeuerDienst {
  name: string;
  art: "http" | "stdio";
  url?: string;
  befehl?: string;
  args?: string[];
  // Nur für http, wird zu "Authorization: Bearer <token>"
  token?: string;
  // Nur für stdio
  env?: Record<string, string>;
}

// PUT /api/dienste/projekt
export interface ProjektSchalter { projekt: string; name: string; aktiv: boolean }

// Antworten der schreibenden Routen. Fehler: { fehler: string } mit Statuscode 400, 404, 409 oder 502.
export interface DiensteOk { ok: true }
export interface ProjektSchalterAntwort { ok: true; geaendert: boolean }

export const DIENST_NAME_MUSTER = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
