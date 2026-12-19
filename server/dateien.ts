// Lesen, Schreiben mit Sicherung, Verlauf und Wiederherstellen.
// Claude schreibt dieselben Dateien parallel: gespeichert wird nur, wenn der Stand noch dem Basis-Hash entspricht.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "./pfade.ts";
import { PfadFehler, pruefePfad } from "./sicherheit.ts";

export const hashVon = (text: string) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

export interface Sicherung { id: string; zeit: number; pfad: string; datei: string; groesse: number }
export class Konflikt extends Error {
  constructor(public aktuell: { inhalt: string; hash: string }) { super("Die Datei wurde inzwischen geändert"); }
}

const sicherungsOrdner = () => path.join(wurzeln().hq, "sicherungen");
const verlaufDatei = () => path.join(sicherungsOrdner(), "verlauf.jsonl");

export async function lese(roh: string) {
  const pfad = await pruefePfad(roh, "lesen");
  const [inhalt, st] = await Promise.all([fs.readFile(pfad, "utf8"), fs.stat(pfad)]);
  return { pfad, inhalt, hash: hashVon(inhalt), geaendert: st.mtimeMs };
}

// C:\Users\x\.claude\CLAUDE.md → C\Users\x\.claude\CLAUDE.md unter dem Zeitstempel-Ordner
const ablageName = (pfad: string) => pfad.replace(/^([A-Za-z]):/, "$1").replace(/^[\\/]+/, "");

export async function sichere(pfad: string, inhalt: string, jetzt: number): Promise<Sicherung> {
  const id = `${new Date(jetzt).toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;
  const datei = path.join(sicherungsOrdner(), id, ablageName(pfad));
  await fs.mkdir(path.dirname(datei), { recursive: true });
  await fs.writeFile(datei, inhalt, "utf8");
  const s: Sicherung = { id, zeit: jetzt, pfad, datei, groesse: Buffer.byteLength(inhalt) };
  await fs.appendFile(verlaufDatei(), JSON.stringify(s) + "\n", "utf8");
  return s;
}

// Behält von den Sicherungen genau dieser Datei nur die neuesten; Einträge und Ordner anderer Dateien bleiben unberührt.
export async function kuerzeSicherungen(pfad: string, behalte: number): Promise<void> {
  let text = "";
  try { text = await fs.readFile(verlaufDatei(), "utf8"); } catch { return; }
  const zeilen = text.split("\n").filter(Boolean);
  const lesen = (z: string) => { try { return JSON.parse(z) as Sicherung; } catch { return null; } };
  const eigene = zeilen.map(lesen).filter((x): x is Sicherung => !!x && x.pfad.toLowerCase() === pfad.toLowerCase()).sort((a, b) => b.zeit - a.zeit);
  const weg = new Set(eigene.slice(behalte).map((x) => x.id));
  if (!weg.size) return;
  for (const id of weg) {
    if (!/^[0-9TZ-]+-[0-9a-f]{6}$/.test(id)) continue;
    await fs.rm(path.join(sicherungsOrdner(), id), { recursive: true, force: true }).catch(() => {});
  }
  const rest = zeilen.filter((z) => { const x = lesen(z); return !x || !weg.has(x.id); });
  await fs.writeFile(verlaufDatei(), rest.map((z) => z + "\n").join(""), "utf8");
}

export async function schreibe(roh: string, inhalt: string, basisHash: string | null, jetzt = Date.now()) {
  if (typeof inhalt !== "string") throw new PfadFehler(400, "Inhalt fehlt");
  const pfad = await pruefePfad(roh, "schreiben");
  if (pfad.toLowerCase().endsWith(".json")) {
    // Ein BOM am Anfang ist erlaubt und bleibt beim Schreiben erhalten
    try { JSON.parse(inhalt.replace(/^\uFEFF/, "")); } catch (e) { throw new PfadFehler(400, `Kein gültiges JSON: ${(e as Error).message}`); }
  }
  let alt: string | null = null;
  try { alt = await fs.readFile(pfad, "utf8"); } catch {}
  // Neue Datei: Basis muss null sein. Bestehende: Basis muss zum aktuellen Stand passen.
  const aktuellerHash = alt === null ? null : hashVon(alt);
  if (aktuellerHash !== basisHash) {
    if (alt === null) throw new PfadFehler(404, "Datei gibt es nicht mehr");
    throw new Konflikt({ inhalt: alt, hash: aktuellerHash! });
  }
  const sicherung = alt === null ? null : await sichere(pfad, alt, jetzt);
  // Erst in eine Nachbardatei, dann umbenennen: nie eine halb geschriebene Datei
  const tmp = `${pfad}.hq-${process.pid}-${jetzt}.tmp`;
  try {
    await fs.writeFile(tmp, inhalt, "utf8");
    await fs.rename(tmp, pfad);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return { pfad, hash: hashVon(inhalt), sicherung };
}

export async function verlauf(roh: string): Promise<Sicherung[]> {
  const pfad = await pruefePfad(roh, "schreiben");
  let text = "";
  try { text = await fs.readFile(verlaufDatei(), "utf8"); } catch { return []; }
  return text.split("\n").filter(Boolean)
    .map((z) => { try { return JSON.parse(z) as Sicherung; } catch { return null; } })
    .filter((s): s is Sicherung => !!s && s.pfad.toLowerCase() === pfad.toLowerCase())
    .sort((a, b) => b.zeit - a.zeit);
}

async function sicherungFinden(roh: string, id: string) {
  const s = (await verlauf(roh)).find((x) => x.id === id);
  if (!s) throw new PfadFehler(404, "Sicherung nicht gefunden");
  // Nur Dateien innerhalb des Sicherungsordners lesen, egal was im Verlauf steht
  const r = path.relative(sicherungsOrdner(), s.datei);
  if (r.startsWith("..") || path.isAbsolute(r)) throw new PfadFehler(403, "Sicherung liegt außerhalb");
  return s;
}

export async function sicherungLesen(roh: string, id: string) {
  const s = await sicherungFinden(roh, id);
  return { ...s, inhalt: await fs.readFile(s.datei, "utf8") };
}

// Wiederherstellen ist ein normales Speichern: der aktuelle Stand wird dabei selbst gesichert.
export async function wiederherstellen(roh: string, id: string, basisHash: string | null) {
  const s = await sicherungLesen(roh, id);
  return schreibe(roh, s.inhalt, basisHash);
}
