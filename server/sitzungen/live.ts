// Laufende Sitzungen: liest bei jeder Runde nur den Zuwachs der aktiven Transkripte.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "../pfade.ts";
import { neueSitzung, verarbeiteZeile, anzeige, ABWESEND_NACH, type Anzeige, type Sitzung } from "./zustand.ts";
import { neuerLeser, neueZeilen, type Leser } from "./leser.ts";

export interface LiveSitzung extends Anzeige { ordner: string }

const sitzungen = new Map<string, { s: Sitzung; leser: Leser; ordner: string }>();

async function stat(p: string) {
  try { return await fs.stat(p); } catch { return null; }
}

async function verfolge(id: string, datei: string, ordner: string, mtime: number, extra: Partial<Sitzung> = {}) {
  let e = sitzungen.get(id);
  if (!e) {
    e = { s: neueSitzung(id, extra), leser: neuerLeser(datei), ordner };
    sitzungen.set(id, e);
  }
  e.s.geaendert = mtime;
  try {
    for (const z of await neueZeilen(e.leser)) {
      try { verarbeiteZeile(e.s, JSON.parse(z)); } catch {}
    }
  } catch {}
}

export async function liveRunde(jetzt = Date.now()): Promise<LiveSitzung[]> {
  const w = wurzeln();
  const vorhanden = new Set<string>();
  let ordnerListe: string[] = [];
  try { ordnerListe = await fs.readdir(w.transkripte); } catch {}
  for (const ordner of ordnerListe) {
    let namen: string[] = [];
    try { namen = await fs.readdir(path.join(w.transkripte, ordner)); } catch { continue; }
    for (const n of namen) {
      if (!n.endsWith(".jsonl")) continue;
      const id = n.slice(0, -6);
      const datei = path.join(w.transkripte, ordner, n);
      const st = await stat(datei);
      if (!st) continue;
      vorhanden.add(id);
      if (jetzt - st.mtimeMs > ABWESEND_NACH) {
        const bekannt = sitzungen.get(id);
        if (bekannt) bekannt.s.geaendert = st.mtimeMs;
        continue;
      }
      await verfolge(id, datei, ordner, st.mtimeMs);
      // Subagenten der aktiven Sitzung
      const unter = path.join(w.transkripte, ordner, id, "subagents");
      let agenten: string[] = [];
      try { agenten = await fs.readdir(unter); } catch {}
      for (const a of agenten) {
        if (!a.startsWith("agent-") || !a.endsWith(".jsonl")) continue;
        const ad = path.join(unter, a);
        const ast = await stat(ad);
        if (!ast || jetzt - ast.mtimeMs > ABWESEND_NACH) continue;
        const aid = `${id}/${a.slice(6, -6)}`;
        let meta: { description?: string; finished?: boolean } = {};
        try { meta = JSON.parse(await fs.readFile(ad.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
        if (meta.finished) { sitzungen.delete(aid); continue; }
        await verfolge(aid, ad, ordner, ast.mtimeMs, { eltern: id, beschreibung: meta.description ?? null });
      }
    }
  }
  for (const id of sitzungen.keys()) if (!vorhanden.has(id.split("/")[0])) sitzungen.delete(id);

  const liste: LiveSitzung[] = [];
  for (const [id, e] of sitzungen) {
    const a = anzeige(e.s, jetzt);
    if (!a) { sitzungen.delete(id); continue; }
    liste.push({ ...a, ordner: e.ordner });
  }
  const da = new Set(liste.map((l) => l.id));
  return liste.filter((l) => !l.eltern || da.has(l.eltern));
}
