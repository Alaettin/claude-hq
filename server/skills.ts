// Skill-Bibliothek: Zustand mehrerer Skills in einem Schreibvorgang setzen (skillOverrides in ~/.claude/settings.json).
// "on" entfernt den Eintrag, die anderen Zustände schreiben ihn. Mechanik wie im Archiv: nur die Textstellen ändern,
// Sicherung und Hash-Vergleich über schreibe(), Prüfung "geparst gleich bis auf dieses Feld", gemeinsame Schreibsperre.
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance, FastifyReply } from "fastify";
import { wurzeln } from "./pfade.ts";
import { Konflikt, hashVon, schreibe } from "./dateien.ts";
import { PfadFehler, VERBOTEN, innerhalb } from "./sicherheit.ts";
import { leseFrontmatter } from "./frontmatter.ts";
import { skillOverrides, skillZustand, skills } from "./inventar.ts";
import { ArchivFehler, exklusiv, keinSymlink, liesOderNull, mitWiederholung } from "./archiv.ts";
import { SpannenFehler, planePfadSetzen, wendeAn } from "./json-spanne.ts";
import type { SkillZustand } from "../web/src/archiv-typen.ts";

export const SKILL_ZUSTAENDE = ["on", "user-invocable-only", "off"] as const;
export type SetzbarerZustand = (typeof SKILL_ZUSTAENDE)[number];

const istObjekt = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

// Plant die Änderung aller Namen auf den Text von settings.json (null: Datei fehlt). Liefert den neuen Text oder null, wenn nichts zu tun ist.
function planeText(alt: string | null, namen: string[], zustand: SetzbarerZustand): string | null {
  if (alt === null) {
    if (zustand === "on") return null;
    return JSON.stringify({ skillOverrides: Object.fromEntries(namen.map((n) => [n, zustand])) }, null, 2) + "\n";
  }
  let j: unknown;
  try { j = JSON.parse(alt.replace(/^\uFEFF/, "")); } catch { throw new ArchivFehler(409, "settings.json ist kein gültiges JSON, HQ ändert sie nicht"); }
  if (!istObjekt(j)) throw new ArchivFehler(409, "settings.json ist kein JSON-Objekt");
  const hatFeld = Object.hasOwn(j, "skillOverrides");
  if (hatFeld && !istObjekt(j.skillOverrides)) throw new ArchivFehler(409, "skillOverrides in settings.json ist kein Objekt");
  const so = { ...((hatFeld ? j.skillOverrides : {}) as Record<string, unknown>) };
  const erwartet = structuredClone(j);
  let text = alt;
  try {
    for (const n of namen) {
      const da = Object.hasOwn(so, n);
      if (zustand === "on") { if (!da) continue; delete so[n]; } else so[n] = zustand;
      const ersatz = planePfadSetzen(text, ["skillOverrides", n], zustand === "on" ? undefined : zustand);
      if (ersatz.length) text = wendeAn(text, ersatz);
    }
    if (text === alt) return null;
    if (hatFeld || Object.keys(so).length) erwartet.skillOverrides = so;
    let gelesen: unknown;
    try { gelesen = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { gelesen = Symbol("kaputt"); }
    if (!isDeepStrictEqual(gelesen, erwartet)) throw new ArchivFehler(409, "settings.json lässt sich nicht sicher ändern: Prüfung des neuen Texts fehlgeschlagen");
    return text;
  } catch (e) {
    if (e instanceof SpannenFehler) throw new ArchivFehler(409, `settings.json lässt sich nicht sicher ändern: ${e.message}`);
    throw e;
  }
}

export interface SkillZustandAntwort { zustaende: Record<string, SkillZustand> }

export async function setzeSkillZustand(namen: unknown, zustand: unknown): Promise<SkillZustandAntwort> {
  if (!(SKILL_ZUSTAENDE as readonly unknown[]).includes(zustand)) throw new ArchivFehler(400, `Unbekannter Zustand, erlaubt sind ${SKILL_ZUSTAENDE.join(", ")}`);
  if (!Array.isArray(namen) || !namen.length) throw new ArchivFehler(400, "Die Namensliste ist leer");
  if (namen.some((n) => typeof n !== "string" || !n)) throw new ArchivFehler(400, "Namen müssen nichtleere Zeichenketten sein");
  const liste = [...new Set(namen as string[])];
  return exklusiv(async () => {
    const w = wurzeln();
    const bekannt = new Set((await skills(w)).map((d) => d.projekt));
    const fremd = liste.filter((n) => !bekannt.has(n));
    if (fremd.length) throw new ArchivFehler(400, `Unbekannte Skills: ${fremd.join(", ")}`, { namen: fremd });
    const o = await skillOverrides(w.claude);
    const gesperrt = liste.filter((n) => Object.hasOwn(o.lokal, n));
    if (gesperrt.length) throw new ArchivFehler(409, `In settings.local.json steht ein eigener Wert, der Vorrang hat: ${gesperrt.join(", ")}; dort über /skills ändern`, { namen: gesperrt });
    const datei = path.join(w.claude, "settings.json");
    await keinSymlink(datei);
    const alt = await liesOderNull(datei);
    // Eine leere Datei (nur Leerraum oder BOM) gilt wie eine fehlende; der Hash für die Schreibprüfung bleibt der echte
    const leer = alt !== null && !alt.replace(/^\uFEFF/, "").trim();
    const neu = planeText(leer ? null : alt, liste, zustand as SetzbarerZustand);
    if (neu !== null) await mitWiederholung(() => schreibe(datei, neu, alt === null ? null : hashVon(alt)));
    const jetzt = await skillOverrides(w.claude);
    return { zustaende: Object.fromEntries(liste.map((n) => [n, skillZustand(jetzt, n)])) };
  });
}

// ---------- Inhalt eines Skills (nur lesen) ----------

export interface SkillDateiEintrag { rel: string; groesse: number }
export interface SkillInhalt {
  name: string;
  pfad: string;
  ordner: string;
  eigene: boolean;
  // Alle Felder des Frontmatters in Dateireihenfolge, verschachtelte als "eltern.kind"
  felder: [string, string][];
  // SKILL.md ohne Frontmatter
  text: string;
  dateien: SkillDateiEintrag[];
  // true: der Ordner hat mehr Dateien, als gelistet werden
  abgeschnitten: boolean;
}
export interface SkillDatei { rel: string; groesse: number; text: string | null; grund: "binaer" | "zu-gross" | null }

export const SKILL_DATEIEN_MAX = 300;
export const SKILL_DATEI_MAX = 200_000;
const ORDNER_AUS = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv"]);
const TIEFE_MAX = 6;

// Nur Skills, die das Inventar kennt: der Pfad aus der Anfrage wird nie selbst als Dateipfad benutzt
async function findeSkill(pfad: unknown) {
  if (typeof pfad !== "string" || !pfad || pfad.includes("\0")) throw new ArchivFehler(400, "Pfad fehlt");
  const ziel = path.resolve(pfad).toLowerCase();
  const d = (await skills(wurzeln())).find((x) => path.resolve(x.pfad).toLowerCase() === ziel);
  if (!d) throw new ArchivFehler(404, "Diesen Skill kennt HQ nicht");
  return d;
}

async function listeDateien(ordner: string): Promise<{ dateien: SkillDateiEintrag[]; abgeschnitten: boolean }> {
  const dateien: SkillDateiEintrag[] = [];
  let abgeschnitten = false;
  const laufe = async (rel: string, tiefe: number) => {
    let eintraege: import("node:fs").Dirent[] = [];
    try { eintraege = await fs.readdir(path.join(ordner, rel), { withFileTypes: true }); } catch { return; }
    eintraege.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name, "de"));
    for (const e of eintraege) {
      if (abgeschnitten) return;
      // Verknüpfungen führen aus dem Ordner heraus und bleiben außen vor
      if (e.isSymbolicLink() || VERBOTEN.some((r) => r.test(e.name))) continue;
      const kind = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!ORDNER_AUS.has(e.name) && tiefe < TIEFE_MAX) await laufe(kind, tiefe + 1);
      } else if (e.isFile()) {
        if (dateien.length >= SKILL_DATEIEN_MAX) { abgeschnitten = true; return; }
        const st = await fs.stat(path.join(ordner, kind)).catch(() => null);
        if (st) dateien.push({ rel: kind, groesse: st.size });
      }
    }
  };
  await laufe("", 0);
  return { dateien, abgeschnitten };
}

export async function skillInhalt(pfad: unknown): Promise<SkillInhalt> {
  const d = await findeSkill(pfad);
  const ordner = path.dirname(d.pfad);
  const roh = await liesOderNull(d.pfad);
  if (roh === null) throw new ArchivFehler(404, "SKILL.md nicht gefunden");
  const fm = leseFrontmatter(roh);
  return {
    name: d.projekt ?? path.basename(ordner), pfad: d.pfad, ordner, eigene: !d.nurLesen,
    felder: Object.entries(fm.felder), text: fm.koerper, ...(await listeDateien(ordner)),
  };
}

export async function skillDatei(pfad: unknown, rel: unknown): Promise<SkillDatei> {
  const d = await findeSkill(pfad);
  if (typeof rel !== "string" || !rel || rel.includes("\0") || path.isAbsolute(rel)) throw new ArchivFehler(400, "Dateiname fehlt oder ist kein relativer Pfad");
  const ordner = path.dirname(d.pfad);
  const ziel = path.resolve(ordner, rel);
  let echt: string, ordnerEcht: string;
  try { [echt, ordnerEcht] = await Promise.all([fs.realpath(ziel), fs.realpath(ordner)]); } catch { throw new ArchivFehler(404, "Datei nicht gefunden"); }
  // Geprüft wird der echte Pfad: ".." und Verknüpfungen nach außen fallen hier beide heraus
  if (echt === ordnerEcht || !innerhalb(echt, ordnerEcht)) throw new PfadFehler(403, "Die Datei liegt außerhalb des Skill-Ordners");
  if (path.relative(ordnerEcht, echt).split(path.sep).some((teil) => VERBOTEN.some((r) => r.test(teil)))) throw new PfadFehler(403, "Diese Datei ist gesperrt");
  const st = await fs.stat(echt).catch(() => null);
  if (!st?.isFile()) throw new ArchivFehler(404, "Datei nicht gefunden");
  const kurz = path.relative(ordnerEcht, echt).split(path.sep).join("/");
  if (st.size > SKILL_DATEI_MAX) return { rel: kurz, groesse: st.size, text: null, grund: "zu-gross" };
  const puffer = await fs.readFile(echt);
  if (puffer.subarray(0, 8000).includes(0)) return { rel: kurz, groesse: st.size, text: null, grund: "binaer" };
  return { rel: kurz, groesse: st.size, text: puffer.toString("utf8").replace(/^\uFEFF/, ""), grund: null };
}

export async function skillRouten(app: FastifyInstance, o: { nachAenderung?: () => void } = {}) {
  const fehler = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ArchivFehler) return reply.code(e.status).send({ ...e.extra, fehler: e.message });
    if (e instanceof Konflikt) return reply.code(409).send({ fehler: "settings.json wurde gerade geändert (vermutlich von Claude), bitte erneut versuchen" });
    if (e instanceof PfadFehler) return reply.code(e.status).send({ fehler: e.message });
    return reply.code(500).send({ fehler: (e as Error)?.message ?? "Unbekannter Fehler" });
  };
  app.get("/api/skills/inhalt", async (req, reply) => {
    try { return await skillInhalt((req.query as { pfad?: unknown }).pfad); } catch (e) { return fehler(reply, e); }
  });
  app.get("/api/skills/datei", async (req, reply) => {
    try {
      const q = req.query as { pfad?: unknown; datei?: unknown };
      return await skillDatei(q.pfad, q.datei);
    } catch (e) { return fehler(reply, e); }
  });
  app.post("/api/skills/zustand", async (req, reply) => {
    try {
      const b = (req.body ?? {}) as { namen?: unknown; zustand?: unknown };
      const r = await setzeSkillZustand(b.namen, b.zustand);
      o.nachAenderung?.();
      return r;
    } catch (e) { return fehler(reply, e); }
  });
}
