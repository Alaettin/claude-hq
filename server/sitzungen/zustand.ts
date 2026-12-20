// Leitet aus Transkriptzeilen ab, was eine Sitzung gerade tut. Übernommen aus pixelbuero/server/zustand.js.
import path from "node:path";

export const MINUTE = 60_000;
export const ABWESEND_NACH = 30 * MINUTE;
export const RUHT_NACH = 10 * MINUTE;
export const DENKT_HOECHSTENS = 5 * MINUTE;

export type Zustand =
  | "liest" | "schreibt" | "fuehrtaus" | "web" | "werkzeug" | "delegiert"
  | "denkt" | "fragt" | "freigabe" | "fertig" | "ruht";

const LESEN = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead", "ToolSearch"]);
const SCHREIBEN = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const AUSFUEHREN = new Set(["Bash", "PowerShell"]);
const WEB = new Set(["WebFetch", "WebSearch"]);
const DELEGIEREN = new Set(["Agent", "Task", "Workflow", "SendMessage"]);
const FRAGEN = new Set(["AskUserQuestion", "ExitPlanMode"]);
const MCP_NUR_LESEN = /(^|__)(list|get|fetch|read|search|query|describe)/i;

interface Offen { name: string; ziel: string; t: number }
interface Letzte { art: "werkzeug" | "text" | "denkt" | "ergebnis" | "eingabe" | "abgebrochen"; t: number; name?: string; ziel?: string; ende?: boolean }

export interface Sitzung {
  id: string;
  titel: string | null;
  // custom-title aus dem Transkript (von Hand vergebener Name)
  customTitel: string | null;
  prompt: string | null;
  // Erster Prompt der Sitzung; das Lesefenster beginnt mitten in der Datei, daher aus dem Kopf der Datei gesetzt
  ersterPrompt: string | null;
  offen: Map<string, Offen>;
  letzte: Letzte | null;
  geaendert: number;
  eltern?: string | null;
  beschreibung?: string | null;
}

export interface Anzeige {
  id: string;
  titel: string;
  eltern: string | null;
  zustand: Zustand;
  werkzeug?: string;
  ziel?: string;
  seit: number;
  // Hauptsitzung: Register meldet busy. Subagent: arbeitet, solange die Elternsitzung busy ist
  arbeitet: boolean;
}

const ARBEITEND = new Set<Zustand>(["liest", "schreibt", "fuehrtaus", "web", "werkzeug", "delegiert", "denkt"]);
export const istArbeitend = (z: Zustand) => ARBEITEND.has(z);

// Das Register weiß, ob der Prozess wirklich arbeitet; das Transkript nur, was zuletzt geschrieben wurde.
// Nicht busy ⇒ nie ein arbeitender Zustand: wartet er auf eine Freigabe, "freigabe", sonst "fertig" bzw. "ruht".
export function mitStatus(a: Anzeige, busy: boolean, wartet: boolean, jetzt: number): Anzeige {
  // busy heißt auch: keine offene Freigabe (die meldet das Register als waiting). Die Zeitschwelle aus dem
  // Transkript hält sonst jeden langen Befehl für eine Freigabe.
  if (busy) {
    const zustand = a.zustand === "ruht" ? "denkt" : a.zustand === "freigabe" && a.werkzeug ? kategorie(a.werkzeug) : a.zustand;
    return { ...a, arbeitet: true, zustand };
  }
  if (!ARBEITEND.has(a.zustand)) return { ...a, arbeitet: false };
  if (wartet) return { ...a, arbeitet: false, zustand: "freigabe" };
  return { ...a, arbeitet: false, werkzeug: undefined, ziel: undefined, zustand: jetzt - a.seit > RUHT_NACH ? "ruht" : "fertig" };
}

export function neueSitzung(id: string, extra: Partial<Sitzung> = {}): Sitzung {
  return { id, titel: null, customTitel: null, prompt: null, ersterPrompt: null, offen: new Map(), letzte: null, geaendert: 0, ...extra };
}

export function kategorie(name: string): Zustand {
  if (FRAGEN.has(name)) return "fragt";
  if (DELEGIEREN.has(name)) return "delegiert";
  if (SCHREIBEN.has(name)) return "schreibt";
  if (AUSFUEHREN.has(name)) return "fuehrtaus";
  if (LESEN.has(name)) return "liest";
  if (WEB.has(name)) return "web";
  return "werkzeug";
}

export function freigabeSchwelle(name: string): number | null {
  if (SCHREIBEN.has(name)) return 5_000;
  if (AUSFUEHREN.has(name)) return 10_000;
  if (name.startsWith("mcp__") && !MCP_NUR_LESEN.test(name.split("__").pop() ?? "")) return 5_000;
  return null;
}

export function zielVon(name: string, input: Record<string, unknown> = {}): string {
  const kurz = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  if (input.file_path) return path.basename(String(input.file_path));
  if (input.notebook_path) return path.basename(String(input.notebook_path));
  if (AUSFUEHREN.has(name)) return kurz(String(input.description || input.command || "").split("\n")[0]);
  if (input.pattern) return kurz(String(input.pattern));
  if (input.url) {
    try { return new URL(String(input.url)).host; } catch { return kurz(String(input.url)); }
  }
  if (input.query) return kurz(String(input.query));
  if (input.description) return kurz(String(input.description));
  if (name.startsWith("mcp__")) return name.split("__").slice(1).join(" ");
  return "";
}

// Text einer echten Nutzereingabe (kein Werkzeugergebnis, keine Systemhinweise, keine Zusammenfassung), sonst null
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function nutzerPrompt(o: any): string | null {
  if (!o || o.type !== "user" || o.isMeta || o.isCompactSummary) return null;
  const inhalt = o.message?.content;
  const text = typeof inhalt === "string" ? inhalt
    : Array.isArray(inhalt) ? inhalt.filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("\n") : "";
  const t = text.trim();
  return t && !t.startsWith("<") && !t.startsWith("[Request interrupted") ? t : null;
}

function zeit(o: { timestamp?: string }, ersatz: number) {
  const t = Date.parse(o.timestamp ?? "");
  return Number.isFinite(t) ? t : ersatz;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function verarbeiteZeile(s: Sitzung, o: any, jetzt = Date.now()) {
  if (!o || typeof o !== "object") return;
  switch (o.type) {
    case "ai-title":
      if (o.aiTitle) s.titel = o.aiTitle;
      return;
    case "custom-title":
      if (o.customTitle) s.customTitel = o.customTitle;
      return;
    case "last-prompt":
      if (o.lastPrompt) s.prompt = o.lastPrompt;
      return;
    case "assistant": {
      const inhalt = o.message?.content;
      if (!Array.isArray(inhalt)) return;
      const t = zeit(o, jetzt);
      for (const c of inhalt) {
        if (c.type === "tool_use") {
          const ziel = zielVon(c.name, c.input);
          s.offen.set(c.id, { name: c.name, ziel, t });
          s.letzte = { art: "werkzeug", name: c.name, ziel, t };
        } else if (c.type === "text" && c.text?.trim()) {
          s.letzte = { art: "text", t, ende: o.message.stop_reason === "end_turn" };
        } else if (c.type === "thinking") {
          s.letzte = { art: "denkt", t };
        }
      }
      return;
    }
    case "user": {
      if (o.isMeta) return;
      const t = zeit(o, jetzt);
      const inhalt = o.message?.content;
      if (typeof inhalt === "string") return eingabe(s, inhalt, t);
      if (!Array.isArray(inhalt)) return;
      let ergebnis = false;
      for (const c of inhalt) {
        if (c.type === "tool_result") {
          s.offen.delete(c.tool_use_id);
          ergebnis = true;
        }
      }
      if (ergebnis) {
        s.letzte = { art: "ergebnis", t };
        return;
      }
      const text = inhalt.filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("\n");
      if (text) eingabe(s, text, t);
      return;
    }
  }
}

function eingabe(s: Sitzung, text: string, t: number) {
  s.offen.clear();
  if (text.startsWith("[Request interrupted")) s.letzte = { art: "abgebrochen", t };
  else if (text.startsWith("<")) return; // Systemhinweise, Befehlsausgaben
  else s.letzte = { art: "eingabe", t };
}

// Zustand aus dem Transkript. Hauptsitzungen aus dem Register haben kein Alterslimit, sie laufen ja noch.
export function anzeige(s: Sitzung, jetzt = Date.now(), ohneAlter = false): Anzeige | null {
  if (!ohneAlter && jetzt - s.geaendert > ABWESEND_NACH) return null;
  const a = zustandAus(s, jetzt);
  return { ...a, arbeitet: ARBEITEND.has(a.zustand) };
}

function zustandAus(s: Sitzung, jetzt: number): Omit<Anzeige, "arbeitet"> {
  const basis = {
    id: s.id,
    titel: s.beschreibung || s.titel || (s.prompt ? s.prompt.slice(0, 80) : "Neue Sitzung"),
    eltern: s.eltern ?? null,
  };
  if (s.offen.size) {
    const [, auf] = [...s.offen].reduce((a, b) => (b[1].t >= a[1].t ? b : a));
    let zustand = kategorie(auf.name);
    const schwelle = freigabeSchwelle(auf.name);
    if (schwelle !== null && jetzt - auf.t > schwelle) zustand = "freigabe";
    return { ...basis, zustand, werkzeug: auf.name, ziel: auf.ziel, seit: auf.t };
  }
  const l = s.letzte;
  if (!l) return { ...basis, zustand: "ruht", seit: s.geaendert };
  if ((l.art === "text" && l.ende) || l.art === "abgebrochen") {
    return { ...basis, zustand: jetzt - l.t > RUHT_NACH ? "ruht" : "fertig", seit: l.t };
  }
  if (jetzt - l.t > DENKT_HOECHSTENS) return { ...basis, zustand: "ruht", seit: l.t };
  return { ...basis, zustand: "denkt", seit: l.t };
}
