// Laufende Sitzungen: Hauptsitzungen kommen aus dem Register der Claude-Prozesse (~/.claude/sessions),
// der feine Zustand aus dem Zuwachs des Transkripts. Subagenten gibt es nur unter laufenden Hauptsitzungen.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "../pfade.ts";
import { neueSitzung, verarbeiteZeile, nutzerPrompt, anzeige, mitStatus, istArbeitend, ABWESEND_NACH, type Anzeige, type Sitzung } from "./zustand.ts";
import { neuerLeser, neueZeilen, type Leser } from "./leser.ts";
import { leseRegister } from "./register.ts";
import { tabTitelJeSitzung, waehleTitel } from "./titel.ts";

export interface LiveSitzung extends Anzeige { ordner: string }

const sitzungen = new Map<string, { s: Sitzung; leser: Leser | null; ordner: string }>();
// Transkriptpfad je Sitzungs-ID, damit nicht jede Runde alle Projektordner durchsucht werden
const fundorte = new Map<string, { datei: string; ordner: string }>();
const KOPF_BYTES = 256 * 1024;
// Sitzungen, deren Kopf schon voll gelesen wurde, ohne dass ein Prompt darin stand: nicht jede Runde wiederholen
const kopfGelesen = new Set<string>();

async function stat(p: string) {
  try { return await fs.stat(p); } catch { return null; }
}

async function findeTranskript(id: string) {
  const bekannt = fundorte.get(id);
  if (bekannt && (await stat(bekannt.datei))) return bekannt;
  fundorte.delete(id);
  const w = wurzeln();
  let ordnerListe: string[] = [];
  try { ordnerListe = await fs.readdir(w.transkripte); } catch {}
  for (const ordner of ordnerListe) {
    const datei = path.join(w.transkripte, ordner, `${id}.jsonl`);
    if (await stat(datei)) {
      const f = { datei, ordner };
      fundorte.set(id, f);
      return f;
    }
  }
  return null;
}

// Erster Prompt aus dem Kopf der Datei; das Lesefenster der laufenden Runde beginnt erst nahe dem Ende
async function ersterPromptLesen(datei: string, groesse: number): Promise<string | null> {
  let fh;
  try { fh = await fs.open(datei, "r"); } catch { return null; }
  try {
    const puffer = Buffer.alloc(Math.min(groesse, KOPF_BYTES));
    const { bytesRead } = await fh.read(puffer, 0, puffer.length, 0);
    for (const z of puffer.subarray(0, bytesRead).toString("utf8").split("\n")) {
      if (!z.includes('"type":"user"')) continue;
      try { const p = nutzerPrompt(JSON.parse(z)); if (p) return p; } catch {}
    }
  } catch {} finally { await fh.close(); }
  return null;
}

async function verfolge(id: string, datei: string, ordner: string, mtime: number, extra: Partial<Sitzung> = {}) {
  let e = sitzungen.get(id);
  const leser = e?.leser ?? neuerLeser(datei);
  if (!e || !e.leser) {
    e = { s: e?.s ?? neueSitzung(id, extra), leser, ordner };
    sitzungen.set(id, e);
  }
  e.s.geaendert = mtime;
  try {
    for (const z of await neueZeilen(leser)) {
      try { verarbeiteZeile(e.s, JSON.parse(z)); } catch {}
    }
  } catch {}
}

export async function liveRunde(jetzt = Date.now()): Promise<LiveSitzung[]> {
  const w = wurzeln();
  const register = await leseRegister();
  const laufend = new Set(register.map((r) => r.sessionId));
  const tabs = tabTitelJeSitzung();
  const liste: LiveSitzung[] = [];

  for (const r of register) {
    const f = await findeTranskript(r.sessionId);
    const st = f ? await stat(f.datei) : null;
    if (f && st) await verfolge(r.sessionId, f.datei, f.ordner, st.mtimeMs);
    else if (!sitzungen.has(r.sessionId)) sitzungen.set(r.sessionId, { s: neueSitzung(r.sessionId), leser: null, ordner: "" });
    const e = sitzungen.get(r.sessionId)!;
    if (f && st && !e.s.ersterPrompt && !kopfGelesen.has(r.sessionId)) {
      e.s.ersterPrompt = await ersterPromptLesen(f.datei, st.size);
      if (st.size > KOPF_BYTES) kopfGelesen.add(r.sessionId);
    }
    // Ohne Transkript (frisch gestartet) gilt die letzte Meldung des Prozesses als Zeitpunkt
    if (!st) e.s.geaendert = r.updatedAt || jetzt;

    const roh = anzeige(e.s, jetzt, true)!;
    const busy = r.status === "busy";
    const haupt = mitStatus(roh, busy, r.status === "waiting", jetzt);
    const titel = waehleTitel({ tab: tabs.get(r.sessionId), register: r.name, custom: e.s.customTitel, ai: e.s.titel, prompt: e.s.ersterPrompt ?? e.s.prompt }) ?? "Neue Sitzung";
    liste.push({ ...haupt, titel, ordner: e.ordner });

    // Subagenten der laufenden Sitzung
    if (!f) continue;
    const unter = path.join(w.transkripte, f.ordner, r.sessionId, "subagents");
    let agenten: string[] = [];
    try { agenten = await fs.readdir(unter); } catch {}
    for (const a of agenten) {
      if (!a.startsWith("agent-") || !a.endsWith(".jsonl")) continue;
      const ad = path.join(unter, a);
      const ast = await stat(ad);
      if (!ast || jetzt - ast.mtimeMs > ABWESEND_NACH) continue;
      const aid = `${r.sessionId}/${a.slice(6, -6)}`;
      let meta: { description?: string; finished?: boolean } = {};
      try { meta = JSON.parse(await fs.readFile(ad.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
      if (meta.finished) { sitzungen.delete(aid); continue; }
      await verfolge(aid, ad, f.ordner, ast.mtimeMs, { eltern: r.sessionId, beschreibung: meta.description ?? null });
      const sub = anzeige(sitzungen.get(aid)!.s, jetzt);
      if (!sub) { sitzungen.delete(aid); continue; }
      const m = mitStatus(sub, busy, r.status === "waiting", jetzt);
      liste.push({ ...m, arbeitet: m.arbeitet && istArbeitend(m.zustand), ordner: f.ordner });
    }
  }
  // Was nicht mehr im Register steht (samt Subagenten), vergessen
  for (const id of sitzungen.keys()) if (!laufend.has(id.split("/")[0])) sitzungen.delete(id);
  for (const id of [...fundorte.keys(), ...kopfGelesen]) if (!laufend.has(id)) { fundorte.delete(id); kopfGelesen.delete(id); }
  return liste;
}
