// Diktat je Chat: aufnehmen, an den Server geben, Text in den Entwurf setzen.
// Liegt wie der Entwurf außerhalb von React: Wechselt der Tab, während umgewandelt wird, landet der Text trotzdem im richtigen Chat.
import { useSyncExternalStore } from "react";
import { DIKTAT_BITRATE, DIKTAT_MAX_S, type DiktatStand } from "./diktat-typen.ts";
import * as entwurf from "./entwurf.ts";

export type Diktat =
  | { readonly phase: "aus" }
  /** Wartet auf Mikrofon-Erlaubnis und Server */
  | { readonly phase: "fragt" }
  | { readonly phase: "nimmtAuf"; readonly seit: number }
  | { readonly phase: "wandeltUm" }
  /** Umwandlung gescheitert, die Aufnahme liegt noch hier */
  | { readonly phase: "gescheitert" };

export interface Rueckrufe {
  /** Schreibmarke im Feld, null: ans Ende */
  stelle: () => number | null;
  /** Text steht im Entwurf, `marke` ist die Stelle dahinter */
  onText: (marke: number) => void;
  onMeldung: (text: string) => void;
}

interface Vorgang { diktat: Diktat; r: Rueckrufe; rekorder?: MediaRecorder; aufnahme?: Blob; abbruch: AbortController }

const AUS: Diktat = Object.freeze({ phase: "aus" });
const vorgaenge = new Map<string, Vorgang>();
const hoerer = new Set<() => void>();
const melden = () => { for (const h of hoerer) h(); };
const setze = (v: Vorgang, d: Diktat) => { v.diktat = d; melden(); };
const beende = (id: string, v: Vorgang) => { if (vorgaenge.get(id) === v) { vorgaenge.delete(id); melden(); } };

export const holen = (id: string): Diktat => vorgaenge.get(id)?.diktat ?? AUS;
export const useDiktat = (id: string): Diktat => useSyncExternalStore((h) => { hoerer.add(h); return () => { hoerer.delete(h); }; }, () => holen(id));
/** Solange ein Diktat läuft, wird nicht gesendet: sonst ginge eine halbe Nachricht raus */
export const laeuft = (d: Diktat) => d.phase === "fragt" || d.phase === "nimmtAuf" || d.phase === "wandeltUm";

/** Setzt `neu` an die Stelle und ergänzt Leerzeichen, wo sonst Wörter zusammenstoßen */
export function textEinfuegen(text: string, stelle: number | null, neu: string): { text: string; marke: number } {
  const s = Math.max(0, Math.min(stelle ?? text.length, text.length));
  const vor = text.slice(0, s);
  const nach = text.slice(s);
  const kopf = vor + (vor && !/[\s([{„"'/]$/.test(vor) ? " " : "") + neu;
  return { text: kopf + (nach && !/^[\s.,;:!?)\]}“"']/.test(nach) ? " " : "") + nach, marke: kopf.length };
}

export function mikrofonFehler(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Das Mikrofon ist für diese Seite nicht erlaubt. Gib es in den Browser-Einstellungen der Seite frei.";
  if (name === "NotFoundError") return "Kein Mikrofon gefunden";
  if (name === "NotReadableError") return "Das Mikrofon ist gerade belegt";
  return "Die Aufnahme ließ sich nicht starten";
}

const FORMATE = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export async function starten(id: string, r: Rueckrufe) {
  if (vorgaenge.has(id)) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    r.onMeldung("Das Mikrofon geht nur über https oder direkt am PC");
    return;
  }
  const v: Vorgang = { diktat: { phase: "fragt" }, r, abbruch: new AbortController() };
  vorgaenge.set(id, v);
  melden();
  const abgebrochen = () => vorgaenge.get(id) !== v;

  // Erst fragen, ob der Server es kann: sonst spricht man minutenlang ins Leere
  let grund: string | null;
  try {
    const a = await fetch("/api/diktat", { signal: v.abbruch.signal });
    const s = (await a.json()) as DiktatStand & { fehler?: string };
    grund = a.ok ? s.grund : s.fehler ?? "Das Diktat ist nicht erreichbar";
  } catch { grund = "Claude HQ ist nicht erreichbar"; }
  if (abgebrochen()) return;
  if (grund) { beende(id, v); r.onMeldung(grund); return; }

  let strom: MediaStream;
  try { strom = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { if (!abgebrochen()) { beende(id, v); r.onMeldung(mikrofonFehler(e)); } return; }
  const freigeben = () => { for (const t of strom.getTracks()) t.stop(); };
  if (abgebrochen()) { freigeben(); return; }

  try {
    const typ = FORMATE.find((f) => MediaRecorder.isTypeSupported(f));
    const rekorder = new MediaRecorder(strom, { ...(typ ? { mimeType: typ } : {}), audioBitsPerSecond: DIKTAT_BITRATE });
    const stuecke: Blob[] = [];
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const schluss = () => { r.onMeldung(`Nach ${DIKTAT_MAX_S / 60} Minuten ist Schluss, die Aufnahme wird umgewandelt`); stoppen(id); };
    rekorder.ondataavailable = (e) => { if (e.data.size) stuecke.push(e.data); };
    // Kommt auch, wenn das System das Mikrofon wegnimmt: was bis dahin gesprochen wurde, zählt
    rekorder.onstop = () => {
      clearTimeout(uhr);
      freigeben();
      if (abgebrochen()) return;
      v.aufnahme = new Blob(stuecke, { type: (rekorder.mimeType || typ || "audio/webm").split(";")[0]! });
      void umwandeln(id, v);
    };
    v.rekorder = rekorder;
    // Jede Sekunde ein Stück, damit bei einem Abbruch nichts Älteres fehlt
    rekorder.start(1000);
    uhr = setTimeout(schluss, DIKTAT_MAX_S * 1000);
    setze(v, { phase: "nimmtAuf", seit: Date.now() });
  } catch (e) { freigeben(); beende(id, v); r.onMeldung(mikrofonFehler(e)); }
}

async function umwandeln(id: string, v: Vorgang) {
  setze(v, { phase: "wandeltUm" });
  const scheitern = (grund: string, behalten: boolean) => {
    if (vorgaenge.get(id) !== v) return;
    if (behalten) setze(v, { phase: "gescheitert" }); else beende(id, v);
    v.r.onMeldung(behalten ? `${grund}. Die Aufnahme ist noch da, du kannst es erneut versuchen.` : grund);
  };
  let text: string;
  try {
    const a = await fetch("/api/diktat", { method: "POST", headers: { "content-type": v.aufnahme!.type }, body: v.aufnahme!, signal: v.abbruch.signal });
    const j = (await a.json().catch(() => ({}))) as { text?: string; fehler?: string };
    // 415 und 422: an der Aufnahme selbst liegt es, ein zweiter Versuch hilft nicht
    if (!a.ok || typeof j.text !== "string") return scheitern(j.fehler ?? "Das Diktat ist fehlgeschlagen", a.status !== 415 && a.status !== 422);
    text = j.text;
  } catch { return scheitern("Claude HQ ist nicht erreichbar", true); }
  if (vorgaenge.get(id) !== v) return;
  if (!text) return scheitern("Nichts verstanden", false);
  // Der Text von jetzt zählt, nicht der vom Beginn der Aufnahme: dazwischen kann getippt worden sein
  const neu = textEinfuegen(entwurf.holen(id).text, v.r.stelle(), text);
  entwurf.textSetzen(id, neu.text);
  beende(id, v);
  v.r.onText(neu.marke);
}

/** Der Chat ist nicht mehr zu sehen: nicht unsichtbar aufnehmen. Gesprochenes wird umgewandelt, ein noch offener Start verworfen. */
export function verlassen(id: string) {
  if (holen(id).phase === "fragt") verwerfen(id); else stoppen(id);
}

/** Aufnahme beenden und umwandeln */
export function stoppen(id: string) {
  const k = vorgaenge.get(id)?.rekorder;
  if (k && k.state !== "inactive") k.stop();
}

/** Alles verwerfen: Aufnahme, laufende Umwandlung oder die aufgehobene Aufnahme */
export function verwerfen(id: string) {
  const v = vorgaenge.get(id);
  if (!v) return;
  beende(id, v);
  v.abbruch.abort();
  if (v.rekorder && v.rekorder.state !== "inactive") v.rekorder.stop();
}

export function erneut(id: string, r: Rueckrufe) {
  const v = vorgaenge.get(id);
  if (v?.diktat.phase !== "gescheitert") return;
  v.r = r;
  void umwandeln(id, v);
}

export function zuruecksetzenFuerTest() { vorgaenge.clear(); hoerer.clear(); }
