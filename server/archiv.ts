// Archiv: Projekte, Memory-Einträge, Skills, Agents und Pläne aus dem Startkontext nehmen und exakt zurücklegen.
// Memory: Datei nach memory/archiv/, Indexzeile nach memory/archiv/ARCHIV.md. Skill: skillOverrides "off" in
// ~/.claude/settings.json. Agent: nach ~/.claude/archiv/agents/. Plan: nach plans/archiv/. Projekt: seine
// Memory-Einträge plus Merker, der Ordner bleibt. Vertrag mit der Seite: web/src/archiv-typen.ts.
// Ids kommen vom Client nur als Namen; Pfade bildet der Server selbst aus den Wurzeln in server/pfade.ts.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance, FastifyReply } from "fastify";
import { wurzeln } from "./pfade.ts";
import { Konflikt, hashVon, schreibe } from "./dateien.ts";
import { PfadFehler } from "./sicherheit.ts";
import { inventar, skillOverrides, skillZustand, skills, team } from "./inventar.ts";
import { archivOrdner, memoryFuer, projektMemory, projektOrdner, projekte } from "./projekte.ts";
import { neuerKontext } from "./befunde/typen.ts";
import {
  INDEX_ZEILEN, geladenerIndex, indexAbgeschnitten, indexTokens, istEintrag, istUeberschrift, skillKosten, startkontext, verlinkteDatei,
} from "./befunde/kontext.ts";
import { SpannenFehler, planePfadSetzen, wendeAn } from "./json-spanne.ts";
import {
  ARCHIV_INDEX, CLAUDE_MD_ABSCHNITT, CLAUDE_MD_ERKENNUNG, CLAUDE_MD_ZEILE, MEMORY_ARCHIV, MEMORY_VERWEIS,
  MEMORY_VERWEIS_ERKENNUNG, leseMerkliste, merklisteDatei, merklisteText,
  type GespeicherterEintrag, type Journal, type Merkliste,
} from "./archiv-liste.ts";
import { ARCHIV_ARTEN, ARCHIV_CODE_NAME, ARCHIV_CODE_STAND, VORSCHLAG_AB_TAGEN } from "../web/src/archiv-typen.ts";
import type {
  ArchivAntwort, ArchivArt, ArchivEintrag, ArchivIndexzeile, ArchivLage, ArchivVerschiebung, ArchivVorschau, ArchivVorschlag,
  ArchivZurueckAntwort,
} from "../web/src/archiv-typen.ts";

export interface ArchivErsatz {
  // Nur für Tests: ersetzt fs.rename beim Verschieben von Dateien
  umbenennen?: (von: string, nach: string) => Promise<void>;
  // Nur für Tests: läuft vor jedem Schritt eines Vorgangs; wirft er, muss alles Bisherige zurückgenommen werden.
  // Wirft er ArchivAbsturz, stirbt der Vorgang wie ein beendeter Prozess: ohne Rücknahme.
  vorSchritt?: (schritt: string) => Promise<void> | void;
}

// Nur für Tests: simuliert einen Prozessabsturz mitten im Vorgang
export class ArchivAbsturz extends Error {}

export class ArchivFehler extends Error {
  constructor(public status: 400 | 404 | 409 | 500, nachricht: string, public extra: Record<string, unknown> = {}) { super(nachricht); }
}

const istObjekt = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GESPERRT_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

// Alle Schreibvorgänge des Archivs laufen im Prozess hintereinander; ein Fehler blockiert die Kette nicht.
let sperre: Promise<unknown> = Promise.resolve();
export function exklusiv<T>(f: () => Promise<T>): Promise<T> {
  const lauf = sperre.then(f);
  sperre = lauf.catch(() => {});
  return lauf;
}

// Windows sperrt Dateien kurz (Virenscanner, OneDrive, Editor): ein paar Versuche mit wachsender Pause
export async function mitWiederholung<T>(f: () => Promise<T>): Promise<T> {
  for (let versuch = 0; ; versuch++) {
    try { return await f(); } catch (e) {
      if (versuch < 5 && GESPERRT_CODES.has((e as NodeJS.ErrnoException)?.code ?? "")) { await warte(Math.min(50 * 2 ** versuch, 400)); continue; }
      throw e;
    }
  }
}

async function gibtEs(p: string) {
  try { await fs.lstat(p); return true; } catch { return false; }
}
export async function liesOderNull(p: string) {
  try { return await fs.readFile(p, "utf8"); } catch { return null; }
}
// Nur echte Dateien, keine Symlinks
async function echteDatei(p: string) {
  try { const st = await fs.lstat(p); return st.isFile() && !st.isSymbolicLink(); } catch { return false; }
}
export async function keinSymlink(p: string) {
  try { if ((await fs.lstat(p)).isSymbolicLink()) throw new ArchivFehler(409, `${path.basename(p)} ist ein Symlink, HQ schreibt dort nicht`); } catch (e) { if (e instanceof ArchivFehler) throw e; }
}

const gleichePfade = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// Echter Dateiname im Ordner: exakt, unter Windows sonst ohne Groß-/Kleinschreibung (eindeutig). HQ benennt nie um.
async function echterName(ordner: string, n: string): Promise<string | null> {
  let namen: string[];
  try { namen = await fs.readdir(ordner); } catch { return null; }
  if (namen.includes(n)) return n;
  if (process.platform !== "win32") return null;
  const t = namen.filter((x) => x.toLowerCase() === n.toLowerCase());
  return t.length === 1 ? t[0] : null;
}

// Ein Archivordner darf kein Link (Symlink, Junction) sein, auch keiner seiner Ordner bis zur Basis: sein echter Pfad
// muss genau unter dem echten Pfad der Basis liegen (wie pruefePfad, nur strenger), sonst 409.
async function ohneUmweg(ordner: string, basis: string) {
  let o = path.resolve(ordner);
  while (!(await gibtEs(o)) && !gleichePfade(o, basis) && path.dirname(o) !== o) o = path.dirname(o);
  if (!(await gibtEs(o))) return;
  const basisEcht = await fs.realpath(basis).catch(() => path.resolve(basis));
  const erwartet = path.join(basisEcht, path.relative(path.resolve(basis), o));
  const echt = await fs.realpath(o).catch(() => "");
  if (echt.toLowerCase() !== erwartet.toLowerCase()) {
    throw new ArchivFehler(409, `${path.basename(o)} ist ein Link (Symlink oder Junction) und zeigt woandershin; HQ legt dort nichts ab`);
  }
}

// Archivordner je Art mit ihrer Basis
function archivZiel(art: ArchivArt) {
  const w = wurzeln();
  if (art === "agent") return { quelle: path.join(w.claude, "agents"), ziel: path.join(w.claude, "archiv", "agents"), basis: w.claude };
  if (art === "plan") return { quelle: w.plaene, ziel: path.join(w.plaene, "archiv"), basis: w.plaene };
  return { quelle: w.memory, ziel: path.join(w.memory, MEMORY_ARCHIV), basis: w.memory };
}

const tagVon = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};
// Freier Name für "unter neuem Namen zurücklegen": name-archiv-JJJJMMTT.md, bei Bedarf mit Zähler
async function freierName(pfad: string, datum: number) {
  const basis = path.basename(pfad).replace(/\.md$/i, "");
  for (let i = 1; i < 100; i++) {
    const n = `${basis}-archiv-${tagVon(datum)}${i > 1 ? `-${i}` : ""}.md`;
    if (!(await gibtEs(path.join(path.dirname(pfad), n)))) return path.join(path.dirname(pfad), n);
  }
  throw new ArchivFehler(409, `Für ${path.basename(pfad)} findet sich kein freier Name`);
}

// ---------- Ids ----------

// Ids sind Namen, nie Pfade: keine Trenner, kein "..", nichts Absolutes. Dateinamen zusätzlich ohne Doppelpunkt.
export function pruefeId(id: unknown, art: ArchivArt): string {
  if (typeof id !== "string" || !id || id.length > 200) throw new ArchivFehler(400, "Name fehlt oder ist zu lang");
  if (/[\u0000-\u001f\\/]/.test(id) || id.includes("..") || id.startsWith(".") || path.isAbsolute(id) || path.win32.isAbsolute(id)) {
    throw new ArchivFehler(400, "Ungültiger Name: nur ein Name, kein Pfad");
  }
  if (art !== "skill" && id.includes(":")) throw new ArchivFehler(400, "Ungültiger Name: nur ein Name, kein Pfad");
  return id;
}
const pruefeArt = (art: unknown): ArchivArt => {
  if (typeof art !== "string" || !(ARCHIV_ARTEN as readonly string[]).includes(art)) throw new ArchivFehler(400, "Art muss projekt, memory, skill, agent oder plan sein");
  return art as ArchivArt;
};

// ---------- Zeilen ----------

// Zeilen einer Textdatei mit ihren Enden: jedes Teil behält ein \r, die Datei ihr Schlussende. So bleibt jedes
// nicht berührte Byte gleich, auch bei CRLF.
interface Zeilen { teile: string[]; eol: "\r\n" | "\n"; schluss: boolean }
const rein = (s: string) => s.replace(/\r$/, "");
function zerlege(text: string, eolVorgabe: "\r\n" | "\n" = "\n"): Zeilen {
  const teile = text.split("\n");
  const schluss = teile.length > 1 && teile[teile.length - 1] === "";
  if (schluss || (teile.length === 1 && teile[0] === "")) teile.pop();
  return { teile, eol: text.includes("\r\n") ? "\r\n" : text.includes("\n") ? "\n" : eolVorgabe, schluss: schluss || text === "" };
}
const zusammen = (z: Zeilen) => z.teile.join("\n") + (z.schluss && z.teile.length ? "\n" : "");
const mitCr = (z: Zeilen, s: string) => (z.eol === "\r\n" ? s + "\r" : s);
function einfuegen(z: Zeilen, i: number, zeile: string) {
  if (i === z.teile.length && !z.schluss && z.teile.length) {
    z.teile[i - 1] = mitCr(z, rein(z.teile[i - 1]));
    z.teile.push(zeile);
  } else {
    z.teile.splice(i, 0, mitCr(z, zeile));
  }
}
function entferne(z: Zeilen, i: number) {
  z.teile.splice(i, 1);
  if (i === z.teile.length && !z.schluss && z.teile.length) z.teile[i - 1] = rein(z.teile[i - 1]);
}
const ebene = (zeile: string) => /^(#+)/.exec(zeile)?.[1].length ?? 0;
// Bereich eines Abschnitts: von der Überschrift bis vor die nächste gleich hohe oder höhere Überschrift
function abschnittBereich(z: Zeilen, abschnitt: string | null): [number, number] | null {
  if (abschnitt === null) {
    const ende = z.teile.findIndex((t) => istUeberschrift(rein(t)));
    return [0, ende < 0 ? z.teile.length : ende];
  }
  const h = z.teile.findIndex((t) => rein(t) === abschnitt);
  if (h < 0) return null;
  const e = ebene(abschnitt);
  let ende = h + 1;
  while (ende < z.teile.length && !(istUeberschrift(rein(z.teile[ende])) && ebene(rein(z.teile[ende])) <= e)) ende++;
  return [h, ende];
}
function letzteGefuellte(z: Zeilen, [a, b]: [number, number]) {
  for (let j = b - 1; j > a; j--) if (rein(z.teile[j]).trim()) return j;
  return a;
}
// Gibt der letzten Zeile ein Zeilenende im Stil der Datei
function schliesse(z: Zeilen) {
  if (!z.schluss && z.teile.length) z.teile[z.teile.length - 1] = mitCr(z, rein(z.teile[z.teile.length - 1]));
  z.schluss = true;
}
const istH2 = (t: string) => /^##\s/.test(rein(t));
// Legt einen Abschnitt an: am Dateiende (mit Leerzeile davor, wenn nötig). In MEMORY.md (`begrenzt`) nicht hinter die
// Ladegrenze: passt er dort nicht mehr hinein, kommt er vor die erste "## "-Überschrift.
function neuerAbschnitt(z: Zeilen, ueberschrift: string, zeile: string, begrenzt = false) {
  const h = z.teile.findIndex(istH2);
  if (begrenzt && h >= 0 && z.teile.length + 3 > INDEX_ZEILEN) {
    einfuegen(z, h, ueberschrift);
    einfuegen(z, h + 1, zeile);
    einfuegen(z, h + 2, "");
    return;
  }
  if (z.teile.length && rein(z.teile[z.teile.length - 1]).trim()) einfuegen(z, z.teile.length, "");
  einfuegen(z, z.teile.length, ueberschrift);
  einfuegen(z, z.teile.length, zeile);
  schliesse(z);
}
// Fügt eine Zeile hinter die letzte Aufzählungszeile des Abschnitts samt ihrer eingerückten Fortsetzungszeilen ein;
// gibt es keine Aufzählung, mit Leerzeile davor ans Abschnittsende.
function insAufzaehlungsende(z: Zeilen, [a, b]: [number, number], zeile: string) {
  let letzte = -1;
  for (let j = a + 1; j < b; j++) if (/^[-*]\s/.test(rein(z.teile[j]))) letzte = j;
  if (letzte < 0) {
    const j = letzteGefuellte(z, [a, b]);
    einfuegen(z, j + 1, "");
    einfuegen(z, j + 2, zeile);
    return;
  }
  let j = letzte + 1;
  while (j < b && /^\s+\S/.test(rein(z.teile[j]))) j++;
  einfuegen(z, j, zeile);
}
// Archiv-Verweis in MEMORY.md weit oben, damit er nie hinter die Ladegrenze rutscht: vor die erste "## "-Überschrift,
// ohne solche direkt unter den Titel ("# "), sonst an den Anfang
function verweisEinfuegen(z: Zeilen) {
  const h = z.teile.findIndex(istH2);
  if (h >= 0) return einfuegen(z, h, MEMORY_VERWEIS);
  einfuegen(z, z.teile.findIndex((t) => /^#\s/.test(rein(t))) + 1, MEMORY_VERWEIS);
}
// Fügt eine Zeile ans Ende eines Abschnitts (hinter die letzte gefüllte Zeile) bzw. legt ihn an
function insAbschnittsende(z: Zeilen, abschnitt: string, zeile: string) {
  const b = abschnittBereich(z, abschnitt);
  if (!b) return neuerAbschnitt(z, abschnitt, zeile);
  einfuegen(z, letzteGefuellte(z, b) + 1, zeile);
}
// Legt eine Indexzeile an ihre alte Stelle zurück: hinter die Vorgängerzeile im selben Abschnitt (bei mehreren
// Treffern die mit passender Nachfolgerzeile), sonst ans Abschnittsende; fehlt der Abschnitt, wird er angelegt.
function legeZurueck(z: Zeilen, iz: ArchivIndexzeile, begrenzt: boolean) {
  if (z.teile.some((t) => rein(t) === iz.zeile)) return;
  const b = abschnittBereich(z, iz.abschnitt);
  if (!b) return neuerAbschnitt(z, iz.abschnitt!, iz.zeile, begrenzt);
  const kandidaten: number[] = [];
  if (iz.vorgaenger !== null) for (let j = b[0]; j < b[1]; j++) if (rein(z.teile[j]) === iz.vorgaenger) kandidaten.push(j);
  const passt = (j: number) => (iz.nachfolger === null ? j === z.teile.length - 1 : j + 1 < z.teile.length && rein(z.teile[j + 1]) === iz.nachfolger);
  const j = kandidaten.find(passt) ?? kandidaten[0];
  if (j !== undefined) return einfuegen(z, j + 1, iz.zeile);
  if (iz.vorgaenger === null && iz.abschnitt === null) return einfuegen(z, 0, iz.zeile);
  einfuegen(z, letzteGefuellte(z, b) + (b[0] === b[1] ? 0 : 1), iz.zeile);
}
function abschnittVon(z: Zeilen, i: number): string | null {
  for (let j = i - 1; j >= 0; j--) if (istUeberschrift(rein(z.teile[j]))) return rein(z.teile[j]);
  return null;
}

// ---------- Vorgang mit Rückweg ----------

class Vorgang {
  private rueck: { name: string; f: () => Promise<void> }[] = [];
  constructor(private ersatz: ArchivErsatz) {}
  async schritt(name: string, tu: () => Promise<void>, zurueck: () => Promise<void>) {
    await this.ersatz.vorSchritt?.(name);
    await tu();
    this.rueck.push({ name, f: zurueck });
  }
  async zuruecknehmen(): Promise<string[]> {
    const fehler: string[] = [];
    for (const r of this.rueck.reverse()) {
      try { await r.f(); } catch (e) { fehler.push(`${r.name}: ${(e as Error).message}`); }
    }
    return fehler;
  }
}

async function verschiebe(v: Vorgang, ersatz: ArchivErsatz, von: string, nach: string) {
  const umbenennen = ersatz.umbenennen ?? fs.rename;
  await v.schritt(`verschieben ${path.basename(von)}`, async () => {
    // fs.rename überschreibt unter Windows ein vorhandenes Ziel: direkt davor noch einmal prüfen
    if (await gibtEs(nach)) throw new ArchivFehler(409, `${path.basename(nach)} gibt es am Ziel schon`);
    if (!(await echteDatei(von))) throw new ArchivFehler(409, `${path.basename(von)} ist verschwunden oder keine Datei`);
    await mitWiederholung(() => umbenennen(von, nach));
  }, async () => {
    if (await gibtEs(von)) throw new Error(`${path.basename(von)} gibt es am Ursprung schon wieder`);
    await mitWiederholung(() => umbenennen(nach, von));
  });
}

async function ordnerAnlegen(v: Vorgang, ordner: string) {
  let erster: string | undefined;
  await v.schritt(`Ordner ${path.basename(ordner)}`, async () => { erster = await fs.mkdir(ordner, { recursive: true }); }, async () => {
    if (!erster) return;
    // Nur leere, selbst angelegte Ordner wieder entfernen, vom tiefsten aufwärts
    for (let o = ordner; ; o = path.dirname(o)) {
      await fs.rmdir(o).catch(() => {});
      if (path.resolve(o) === path.resolve(erster) || path.dirname(o) === o) break;
    }
  });
}

async function schreibeText(v: Vorgang, pfad: string, alt: string | null, neu: string) {
  if (alt === neu) return;
  await v.schritt(`schreiben ${path.basename(pfad)}`, async () => {
    await keinSymlink(pfad);
    await mitWiederholung(() => schreibe(pfad, neu, alt === null ? null : hashVon(alt)));
  }, async () => {
    if (alt === null) { await fs.rm(pfad, { force: true }); return; }
    await mitWiederholung(() => schreibe(pfad, alt, hashVon(neu)));
  });
}

// Merkliste atomar schreiben: erst Nachbardatei, dann umbenennen
async function merklisteRoh(m: Merkliste) {
  const datei = merklisteDatei();
  await fs.mkdir(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.hq-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, merklisteText(m), "utf8");
    await mitWiederholung(() => fs.rename(tmp, datei));
  } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
}

async function schreibeMerkliste(v: Vorgang, name: string, alt: Merkliste, neu: Merkliste) {
  const datei = merklisteDatei();
  const vorher = await liesOderNull(datei);
  const ordnerDa = await gibtEs(path.dirname(datei));
  await v.schritt(name, () => merklisteRoh(neu), async () => {
    if (vorher !== null) return merklisteRoh(alt);
    await fs.rm(datei, { force: true });
    if (!ordnerDa) await fs.rmdir(path.dirname(datei)).catch(() => {});
  });
}

// ---------- Planen ----------

interface TextAenderung { pfad: string; alt: string | null; neu: string }
interface Plan {
  art: ArchivArt;
  name: string;
  ursprung: string;
  ziel: string;
  dateien: ArchivVerschiebung[];
  ordner: string[];
  texte: TextAenderung[];
  indexzeilen: ArchivIndexzeile[];
  settings: ArchivVorschau["settings"];
  skillVorher?: string | null;
  skillOverridesAngelegt?: boolean;
  claudeMdNeu: string | null;
  memoryVerweisNeu: string | null;
  ersparnis: number | null;
  hinweise: string[];
  grenze: ArchivVorschau["grenze"];
}

// Fingerabdruck eines Plans: alles, was geschrieben würde, Texte als Hash von vorher und nachher
const standVon = (p: Plan) => hashVon(JSON.stringify([
  p.art, p.name, p.ursprung, p.ziel, p.dateien, p.ordner, p.indexzeilen, p.settings, p.skillVorher ?? null, !!p.skillOverridesAngelegt,
  p.texte.map((t) => [t.pfad, t.alt === null ? null : hashVon(t.alt), hashVon(t.neu)]),
]));

// Zeilen, die Claude beim Start lädt (eine angeschnittene Zeile zählt mit, wie im Startkontext)
function geladeneZeilen(text: string) {
  const L = geladenerIndex(text).length;
  const aus: string[] = [];
  let pos = 0;
  for (const roh of text.split("\n")) {
    if (pos >= L) break;
    aus.push(rein(roh));
    pos += roh.length + 1;
  }
  return aus;
}
// Was sich an der Ladegrenze verschiebt: Zeilen, die vorher dahinter lagen und danach geladen werden, und umgekehrt
function grenzVergleich(alt: string, neu: string): ArchivVorschau["grenze"] {
  const zaehle = (l: string[]) => { const m = new Map<string, number>(); for (const z of l) if (z.trim()) m.set(z, (m.get(z) ?? 0) + 1); return m; };
  const [aAlle, aGel, nAlle, nGel] = [zaehle(zerlege(alt).teile.map(rein)), zaehle(geladeneZeilen(alt)), zaehle(zerlege(neu).teile.map(rein)), zaehle(geladeneZeilen(neu))];
  const n = (m: Map<string, number>, z: string) => m.get(z) ?? 0;
  const nachruecken: string[] = [];
  const verdraengt: string[] = [];
  for (const z of new Set([...nAlle.keys(), ...aAlle.keys()])) {
    for (let i = Math.min(n(nGel, z) - n(aGel, z), n(aAlle, z) - n(aGel, z)); i > 0; i--) nachruecken.push(z);
    for (let i = Math.min(n(aGel, z) - n(nGel, z), n(nAlle, z) - n(nGel, z)); i > 0; i--) verdraengt.push(z);
  }
  return nachruecken.length || verdraengt.length ? { nachruecken, verdraengt } : null;
}

const archivAnzeige = (iz: ArchivIndexzeile) => (iz.datei === "MEMORY.md" ? iz.zeile : `${iz.zeile} (aus ${iz.datei})`);
const archivUeberschrift = (abschnitt: string | null) => `## ${abschnitt ? abschnitt.replace(/^#+\s*/, "") : "Ohne Abschnitt"}`;
const ARCHIV_KOPF = "# Archiv\n\nArchivierte Memory-Einträge aus Claude HQ. Nur auf ausdrückliche Bitte lesen.\n";

// Ein Eintrag ist eine Indexzeile für die Datei, wenn er als Aufzählung beginnt und zuerst auf sie verlinkt
const istIndexzeileFuer = (zeile: string, datei: string) => istEintrag(zeile) && verlinkteDatei(zeile) === datei;

async function planeMemory(dateien: string[], textCache: Map<string, string | null>) {
  const w = wurzeln();
  const archivOrdnerPfad = path.join(w.memory, MEMORY_ARCHIV);
  await ohneUmweg(archivOrdnerPfad, w.memory);
  const verschieben: ArchivVerschiebung[] = [];
  const hinweise: string[] = [];
  for (const n of dateien) {
    const von = path.join(w.memory, n);
    const nach = path.join(archivOrdnerPfad, n);
    if (!(await echteDatei(von))) throw new ArchivFehler(404, `Memory-Datei ${n} nicht gefunden`);
    if (await gibtEs(nach)) throw new ArchivFehler(409, `Im Archiv liegt schon eine Datei ${n}`);
    verschieben.push({ von, nach });
  }
  const lies = async (n: string) => {
    if (!textCache.has(n)) textCache.set(n, await liesOderNull(path.join(w.memory, n)));
    return textCache.get(n)!;
  };
  // Indexdateien: zuerst MEMORY.md, dann alle anderen Dateien im Memory-Ordner (Merklisten)
  let namen: string[] = [];
  try { namen = (await fs.readdir(w.memory)).filter((n) => n.endsWith(".md") && n !== "MEMORY.md" && !dateien.includes(n)).sort(); } catch {}
  const indexzeilen: ArchivIndexzeile[] = [];
  const neueTexte = new Map<string, string>();
  for (const n of ["MEMORY.md", ...namen]) {
    const text = await lies(n);
    if (text === null) continue;
    const z = zerlege(text);
    const treffer: number[] = [];
    z.teile.forEach((t, i) => { if (dateien.some((d) => istIndexzeileFuer(rein(t), d))) treffer.push(i); });
    for (const d of dateien) {
      const sonst = z.teile.some((t) => rein(t).includes(`](${d})`) && !istIndexzeileFuer(rein(t), d));
      if (sonst) hinweise.push(`${n} erwähnt ${d} noch an anderer Stelle; dieser Verweis bleibt stehen und zeigt danach ins Leere.`);
    }
    if (!treffer.length) continue;
    for (const i of treffer) {
      indexzeilen.push({
        datei: n, abschnitt: abschnittVon(z, i),
        vorgaenger: i > 0 ? rein(z.teile[i - 1]) : null,
        nachfolger: i < z.teile.length - 1 ? rein(z.teile[i + 1]) : null,
        zeile: rein(z.teile[i]),
      });
    }
    for (const i of [...treffer].reverse()) entferne(z, i);
    neueTexte.set(n, zusammen(z));
  }
  for (const d of dateien) {
    if (!indexzeilen.some((iz) => verlinkteDatei(iz.zeile) === d)) hinweise.push(`${d} steht in keinem Index; es wandert nur die Datei.`);
    const eigen = await liesOderNull(path.join(w.memory, d));
    const weiter = [...new Set([...(eigen ?? "").matchAll(/\]\(([^)\s\\/]+\.md)\)/g)].map((m) => m[1]))].filter((x) => x !== d);
    if (weiter.length) hinweise.push(`${d} verlinkt weitere Dateien (${weiter.slice(0, 5).join(", ")}${weiter.length > 5 ? " …" : ""}); sie bleiben aktiv, sind aber über ${d} nicht mehr erreichbar.`);
  }
  const altIndex = await lies("MEMORY.md");
  const neuIndex = neueTexte.get("MEMORY.md");
  const ersparnis = altIndex !== null && neuIndex !== undefined ? Math.max(0, indexTokens(altIndex) - indexTokens(neuIndex)) : 0;

  const texte: TextAenderung[] = [];
  for (const [n, neu] of neueTexte) texte.push({ pfad: path.join(w.memory, n), alt: await lies(n), neu });
  // ARCHIV.md: gleiche Abschnittsüberschrift, Zeilen aus Merklisten mit Herkunft
  if (indexzeilen.length) {
    const pfad = path.join(archivOrdnerPfad, ARCHIV_INDEX);
    const alt = await liesOderNull(pfad);
    // Neue ARCHIV.md bekommt die Zeilenenden von MEMORY.md
    const eol = altIndex !== null ? zerlege(altIndex).eol : "\n";
    const z = zerlege(alt ?? ARCHIV_KOPF.replace(/\n/g, eol));
    for (const iz of indexzeilen) insAbschnittsende(z, archivUeberschrift(iz.abschnitt), archivAnzeige(iz));
    texte.push({ pfad, alt, neu: zusammen(z) });
  }
  return { verschieben, indexzeilen, texte, ersparnis, hinweise, ordner: verschieben.length ? [archivOrdnerPfad] : [] };
}

// Löst den Projektnamen auf: aktive Ordner zuerst, dann die im Archivordner
async function findeProjekt(name: string) {
  const aktiv = (await projektOrdner()).find((o) => o.name === name);
  if (aktiv) return aktiv;
  const archiv = (await archivOrdner()).find((o) => o.name === name);
  if (archiv) return archiv;
  throw new ArchivFehler(404, `Projekt ${name} nicht gefunden`);
}

async function memoryListe() {
  const w = wurzeln();
  let namen: string[] = [];
  try { namen = (await fs.readdir(w.memory)).filter((n) => n.endsWith(".md")); } catch {}
  return namen.map((n) => ({ gruppe: "memory" as const, name: n, pfad: path.join(w.memory, n) }));
}

async function plane(art: ArchivArt, id: string, liste: Merkliste): Promise<Plan> {
  const w = wurzeln();
  const textCache = new Map<string, string | null>();
  const hinweise: string[] = [];
  let p: Plan;
  const basis = (name: string, ursprung: string, ziel: string): Plan => ({
    art, name, ursprung, ziel, dateien: [], ordner: [], texte: [], indexzeilen: [], settings: null,
    claudeMdNeu: null, memoryVerweisNeu: null, ersparnis: 0, hinweise, grenze: null,
  });

  if (art === "memory") {
    if (!id.toLowerCase().endsWith(".md") || id.toLowerCase() === "memory.md") throw new ArchivFehler(400, "Memory-Einträge werden über ihren Dateinamen (*.md) archiviert, MEMORY.md selbst nicht");
    const n = await echterName(w.memory, id);
    if (!n) throw new ArchivFehler(404, `Memory-Datei ${id} nicht gefunden`);
    const m = await planeMemory([n], textCache);
    p = { ...basis(n, path.join(w.memory, n), path.join(w.memory, MEMORY_ARCHIV, n)), dateien: m.verschieben, ordner: m.ordner, texte: m.texte, indexzeilen: m.indexzeilen, ersparnis: m.ersparnis };
    hinweise.push(...m.hinweise);
  } else if (art === "projekt") {
    const o = await findeProjekt(id);
    if (liste.eintraege.some((e) => e.art === "projekt" && e.name === o.name)) throw new ArchivFehler(409, `Projekt ${o.name} ist schon archiviert`);
    const mem = memoryFuer(o.name, await projektMemory(await memoryListe()));
    p = basis(o.name, o.pfad, o.pfad);
    if (mem) {
      const m = await planeMemory([mem.datei], textCache);
      Object.assign(p, { dateien: m.verschieben, ordner: m.ordner, texte: m.texte, indexzeilen: m.indexzeilen, ersparnis: m.ersparnis });
      hinweise.push(...m.hinweise);
    } else {
      hinweise.push("Kein Memory-Eintrag zugeordnet: HQ setzt nur den Merker, das spart beim Start nichts.");
    }
    hinweise.push("Der Projektordner bleibt, wo er ist.");
  } else if (art === "skill") {
    const treffer = (await skills(w)).filter((d) => d.projekt === id);
    if (!treffer.length) throw new ArchivFehler(404, `Skill ${id} nicht gefunden`);
    const o = await skillOverrides(w.claude);
    if (Object.hasOwn(o.lokal, id)) throw new ArchivFehler(409, `In settings.local.json steht ein eigener Wert für ${id}, der Vorrang hat; dort über /skills ändern`);
    if (skillZustand(o, id) === "off") throw new ArchivFehler(409, `Skill ${id} ist schon abgeschaltet`);
    const datei = path.join(w.claude, "settings.json");
    const s = await planeSettings(datei, id, "off", false);
    p = basis(id, treffer[0].pfad, treffer[0].pfad);
    p.texte = s.text ? [s.text] : [];
    p.settings = { skill: id, vorher: s.vorher, nachher: "off" };
    p.skillVorher = s.vorher;
    p.skillOverridesAngelegt = s.angelegt;
    p.ersparnis = treffer.reduce((x, d) => x + skillKosten(d).jetzt, 0);
    if (treffer.length > 1) hinweise.push(`Den Namen ${id} tragen ${treffer.length} Skills; der Schalter gilt für alle.`);
  } else if (art === "agent") {
    const ordner = path.join(w.claude, "agents");
    const t = (await team(w)).filter((d) => d.projekt === id || d.name === id || d.name === `${id}.md`);
    if (!t.length) throw new ArchivFehler(404, `Agent ${id} nicht gefunden`);
    if (t.length > 1) throw new ArchivFehler(409, `Der Name ${id} passt auf mehrere Agents`);
    const von = path.join(ordner, t[0].name);
    const nach = path.join(w.claude, "archiv", "agents", t[0].name);
    await ohneUmweg(path.dirname(nach), w.claude);
    if (!(await echteDatei(von))) throw new ArchivFehler(404, `Agent ${id} ist keine Datei`);
    if (await gibtEs(nach)) throw new ArchivFehler(409, `Im Archiv liegt schon ein Agent ${t[0].name}`);
    p = { ...basis(t[0].projekt ?? id, von, nach), dateien: [{ von, nach }], ordner: [path.dirname(nach)], ersparnis: null };
    hinweise.push("Ob Agent-Beschreibungen beim Start geladen werden, belegt die Doku nicht; die Ersparnis ist unbekannt.");
  } else {
    const gesucht = id.endsWith(".md") ? id : `${id}.md`;
    const n = (await echterName(w.plaene, gesucht)) ?? gesucht;
    const von = path.join(w.plaene, n);
    const nach = path.join(w.plaene, "archiv", n);
    await ohneUmweg(path.dirname(nach), w.plaene);
    if (!(await echteDatei(von))) throw new ArchivFehler(404, `Plan ${n} nicht gefunden`);
    if (await gibtEs(nach)) throw new ArchivFehler(409, `Im Archiv liegt schon ein Plan ${n}`);
    p = { ...basis(n, von, nach), dateien: [{ von, nach }], ordner: [path.dirname(nach)] };
    hinweise.push("Pläne lädt Claude nicht beim Start; das räumt nur die Liste auf.");
  }

  // Einmalig: Zeile in der globalen CLAUDE.md und Verweis weit oben in MEMORY.md
  const claudeMd = path.join(w.claude, "CLAUDE.md");
  const cmAlt = await liesOderNull(claudeMd);
  if (!(cmAlt ?? "").includes(CLAUDE_MD_ERKENNUNG)) {
    const z = zerlege(cmAlt ?? "");
    const b = abschnittBereich(z, CLAUDE_MD_ABSCHNITT);
    if (b) insAufzaehlungsende(z, b, CLAUDE_MD_ZEILE);
    else { einfuegen(z, z.teile.length, CLAUDE_MD_ZEILE); schliesse(z); }
    p.texte.push({ pfad: claudeMd, alt: cmAlt, neu: zusammen(z) });
    p.claudeMdNeu = CLAUDE_MD_ZEILE;
  }
  const indexPfad = path.join(w.memory, "MEMORY.md");
  const vorhanden = p.texte.find((t) => t.pfad === indexPfad);
  const idxAlt = vorhanden ? vorhanden.neu : await liesOderNull(indexPfad);
  if (idxAlt !== null && !idxAlt.includes(MEMORY_VERWEIS_ERKENNUNG)) {
    // Zeilenende der Datei von vorher: nach dem Entfernen kann der Text ganz ohne Zeilenende sein
    const z = zerlege(idxAlt, vorhanden?.alt ? zerlege(vorhanden.alt).eol : "\n");
    verweisEinfuegen(z);
    if (vorhanden) vorhanden.neu = zusammen(z);
    else p.texte.push({ pfad: indexPfad, alt: idxAlt, neu: zusammen(z) });
    p.memoryVerweisNeu = MEMORY_VERWEIS;
  }
  const idx = p.texte.find((t) => t.pfad === indexPfad);
  if (idx?.alt != null) p.grenze = grenzVergleich(idx.alt, idx.neu);
  return p;
}

// Plant die Änderung von skillOverrides[name] in settings.json: setzen (`wert`) oder entfernen (undefined).
// Nur dieses Feld ändert sich; die Pflichtprüfung vergleicht den geparsten neuen Text mit der erwarteten Änderung.
async function planeSettings(datei: string, name: string, wert: string | undefined, leeresEntfernen: boolean) {
  await keinSymlink(datei);
  const alt = await liesOderNull(datei);
  if (alt === null) {
    if (wert === undefined) return { text: null, vorher: null, angelegt: false };
    const neu = JSON.stringify({ skillOverrides: { [name]: wert } }, null, 2) + "\n";
    return { text: { pfad: datei, alt, neu }, vorher: null, angelegt: true };
  }
  let j: unknown;
  try { j = JSON.parse(alt.replace(/^\uFEFF/, "")); } catch { throw new ArchivFehler(409, "settings.json ist kein gültiges JSON, HQ ändert sie nicht"); }
  if (!istObjekt(j)) throw new ArchivFehler(409, "settings.json ist kein JSON-Objekt");
  const hatFeld = Object.hasOwn(j, "skillOverrides");
  if (hatFeld && !istObjekt(j.skillOverrides)) throw new ArchivFehler(409, "skillOverrides in settings.json ist kein Objekt");
  const so = (hatFeld ? j.skillOverrides : {}) as Record<string, unknown>;
  const vorher = Object.hasOwn(so, name) && typeof so[name] === "string" ? (so[name] as string) : null;
  const erwartet = structuredClone(j);
  let ersatz;
  try {
    if (wert !== undefined) {
      erwartet.skillOverrides = { ...so, [name]: wert };
      ersatz = planePfadSetzen(alt, ["skillOverrides", name], wert);
    } else {
      const rest = { ...so };
      delete rest[name];
      const ganzWeg = leeresEntfernen && hatFeld && Object.keys(rest).length === 0;
      if (ganzWeg) delete erwartet.skillOverrides;
      else if (hatFeld) erwartet.skillOverrides = rest;
      ersatz = ganzWeg ? planePfadSetzen(alt, ["skillOverrides"], undefined) : planePfadSetzen(alt, ["skillOverrides", name], undefined);
    }
    if (!ersatz.length) return { text: null, vorher, angelegt: false };
    const neu = wendeAn(alt, ersatz);
    let gelesen: unknown;
    try { gelesen = JSON.parse(neu.replace(/^\uFEFF/, "")); } catch { gelesen = Symbol("kaputt"); }
    if (!isDeepStrictEqual(gelesen, erwartet)) throw new ArchivFehler(409, "settings.json lässt sich nicht sicher ändern: Prüfung des neuen Texts fehlgeschlagen");
    return { text: { pfad: datei, alt, neu }, vorher, angelegt: wert !== undefined && !hatFeld };
  } catch (e) {
    if (e instanceof SpannenFehler) throw new ArchivFehler(409, `settings.json lässt sich nicht sicher ändern: ${e.message}`);
    throw e;
  }
}

const zurVorschau = (id: string, p: Plan): ArchivVorschau => ({
  art: p.art, id, name: p.name, dateien: p.dateien,
  indexzeilen: p.indexzeilen.map((iz) => ({ datei: iz.datei, abschnitt: iz.abschnitt, zeile: iz.zeile })),
  settings: p.settings, claudeMdNeu: p.claudeMdNeu, memoryVerweisNeu: p.memoryVerweisNeu, ersparnis: p.ersparnis, hinweise: p.hinweise,
  stand: standVon(p), grenze: p.grenze,
});

// ---------- Ausführen ----------

interface Ausfuehrung { ordner: string[]; dateien: ArchivVerschiebung[]; texte: TextAenderung[] }

// Journal vor dem ersten Schritt: Plan samt Inhalten von vorher, damit ein Abbruch sich auflösen lässt
async function baueJournal(vorgang: Journal["vorgang"], p: Ausfuehrung, angelegtNachher: boolean): Promise<Journal> {
  const ordnerNeu: Journal["ordnerNeu"] = [];
  for (const o of p.ordner) {
    let oberster: string | null = null;
    for (let x = path.resolve(o); !(await gibtEs(x)) && path.dirname(x) !== x; x = path.dirname(x)) oberster = x;
    if (oberster) ordnerNeu.push({ ordner: path.resolve(o), oberster });
  }
  return {
    vorgang, seit: Date.now(), ordnerNeu, dateien: p.dateien,
    texte: p.texte.filter((t) => t.alt !== t.neu).map((t) => ({ pfad: t.pfad, alt: t.alt, neuHash: hashVon(t.neu) })),
    angelegtNachher,
  };
}

// Reihenfolge: Journal, Ordner, Dateien, Texte, Merkliste. Jeder Schritt hat einen Rückweg.
async function fuehreAus(v: Vorgang, ersatz: ArchivErsatz, p: Ausfuehrung, alt: Merkliste, mitJournal: Merkliste, neu: Merkliste) {
  await schreibeMerkliste(v, "journal", alt, mitJournal);
  for (const o of p.ordner) await ordnerAnlegen(v, o);
  for (const d of p.dateien) await verschiebe(v, ersatz, d.von, d.nach);
  for (const t of p.texte) await schreibeText(v, t.pfad, t.alt, t.neu);
  await schreibeMerkliste(v, "merkliste", mitJournal, neu);
}

async function mitRueckweg<T>(ersatz: ArchivErsatz, f: (v: Vorgang) => Promise<T>): Promise<T> {
  const v = new Vorgang(ersatz);
  try {
    return await f(v);
  } catch (e) {
    // Simulierter Prozessabsturz: nichts zurücknehmen, das übernimmt der nächste Abgleich
    if (e instanceof ArchivAbsturz) throw e;
    const offen = await v.zuruecknehmen();
    if (offen.length) throw new ArchivFehler(500, `Abgebrochen (${(e as Error).message}), Rücknahme unvollständig: ${offen.join("; ")}`);
    throw e;
  }
}

const ohneJournal = (e: GespeicherterEintrag): GespeicherterEintrag => {
  const { journal: _j, ...rest } = e;
  return { ...rest, zustand: "fertig" };
};

async function archiviere(art: ArchivArt, id: string, stand: unknown, ersatz: ArchivErsatz): Promise<ArchivEintrag> {
  const liste = await abgleichen(ersatz);
  const p = await plane(art, id, liste);
  if (typeof stand !== "string" || !stand) throw new ArchivFehler(400, "Der Stand der Vorschau fehlt");
  if (stand !== standVon(p)) throw new ArchivFehler(409, "Der Stand hat sich geändert, bitte Vorschau neu laden", { code: ARCHIV_CODE_STAND });
  const eintrag: GespeicherterEintrag = {
    id: crypto.randomBytes(6).toString("hex"), art, name: p.name, ursprung: p.ursprung, ziel: p.ziel, datum: Date.now(),
    ersparnis: p.ersparnis, dateien: p.dateien, indexzeilen: p.indexzeilen,
    ...(art === "skill" ? { skillVorher: p.skillVorher ?? null } : {}),
  };
  const angelegt = !!liste.skillOverridesAngelegt || !!p.skillOverridesAngelegt;
  const journal = await baueJournal("archivieren", p, angelegt);
  const mitJournal: Merkliste = { ...liste, eintraege: [...liste.eintraege, { ...eintrag, zustand: "laeuft", journal }] };
  const neu: Merkliste = { ...liste, eintraege: [...liste.eintraege, { ...eintrag, zustand: "fertig" }] };
  if (angelegt) neu.skillOverridesAngelegt = true;
  await mitRueckweg(ersatz, (v) => fuehreAus(v, ersatz, p, liste, mitJournal, neu));
  return eintrag;
}

// Pfade aus der Merkliste nur verwenden, wenn sie genau dort liegen, wo HQ sie hingelegt hätte
// Pfade aus der Merkliste nur verwenden, wenn sie genau dort liegen, wo HQ sie hingelegt hätte. `umgekehrt`: die
// Verschiebung läuft vom Archiv zurück; `andererName`: der Name am Ursprung darf abweichen (unter neuem Namen zurück).
function pruefeVerschiebung(art: ArchivArt, d: ArchivVerschiebung, o: { umgekehrt?: boolean; andererName?: boolean } = {}) {
  const { quelle, ziel } = archivZiel(art);
  const [ursprung, archiv] = o.umgekehrt ? [d.nach, d.von] : [d.von, d.nach];
  const [n, m] = [path.basename(ursprung), path.basename(archiv)];
  const gueltig = (x: string) => /^[^\\/:]+\.md$/.test(x) && !x.includes("..");
  if (!gueltig(n) || !gueltig(m) || (!o.andererName && n !== m) || !gleichePfade(path.dirname(ursprung), quelle) || !gleichePfade(path.dirname(archiv), ziel)) {
    throw new ArchivFehler(409, "Der Merker zeigt auf einen Pfad außerhalb des Archivs");
  }
}

async function stelleWiederHer(id: unknown, neuerName: boolean, ersatz: ArchivErsatz): Promise<ArchivZurueckAntwort> {
  if (typeof id !== "string" || !/^[0-9a-f]{12}$/.test(id)) throw new ArchivFehler(400, "Ungültige Id");
  const w = wurzeln();
  const liste = await abgleichen(ersatz);
  const e = liste.eintraege.find((x) => x.id === id);
  if (!e) throw new ArchivFehler(404, "Diesen Archiveintrag gibt es nicht");
  if (e.zustand === "laeuft") throw new ArchivFehler(409, "Ein unterbrochener Vorgang an diesem Eintrag ist nicht aufgelöst; nur „Merker verwerfen“ ist möglich");
  const hinweise: string[] = [];
  const dateien: ArchivVerschiebung[] = [];
  // Name am Ursprung je Datei, falls unter neuem Namen zurückgelegt wird
  const umbenannt = new Map<string, string>();
  for (const d of e.dateien) {
    pruefeVerschiebung(e.art, d);
    await ohneUmweg(path.dirname(d.nach), archivZiel(e.art).basis);
    if (!(await echteDatei(d.nach))) throw new ArchivFehler(409, `Die archivierte Datei ${path.basename(d.nach)} fehlt`);
    let ziel = d.von;
    if (await gibtEs(d.von)) {
      const frei = await freierName(d.von, e.datum);
      if (!neuerName) {
        throw new ArchivFehler(409, `Am ursprünglichen Ort liegt inzwischen eine andere Datei ${path.basename(d.von)}`, { code: ARCHIV_CODE_NAME, vorschlag: path.basename(frei) });
      }
      ziel = frei;
      umbenannt.set(path.basename(d.von), path.basename(frei));
      hinweise.push(`Als ${path.basename(frei)} zurückgelegt, weil es ${path.basename(d.von)} inzwischen wieder gibt.`);
    }
    dateien.push({ von: d.nach, nach: ziel });
  }
  const texte: TextAenderung[] = [];
  // Indexzeilen je Datei in der ursprünglichen Reihenfolge zurücklegen. Jede muss eine Aufzählungszeile sein, die
  // genau auf eine der zurückgelegten Dateien verlinkt; sonst ist der Merker manipuliert.
  const eigene = e.dateien.map((d) => path.basename(d.von));
  const jeDatei = new Map<string, ArchivIndexzeile[]>();
  for (const iz of e.indexzeilen) {
    if (!/^[^\\/:]+\.md$/.test(iz.datei) || iz.datei.includes("..")) throw new ArchivFehler(409, "Der Merker nennt eine ungültige Indexdatei");
    const ziel = eigene.find((n) => istIndexzeileFuer(iz.zeile, n));
    if ((e.art !== "memory" && e.art !== "projekt") || !ziel) throw new ArchivFehler(409, "Der Merker enthält eine Indexzeile, die nicht auf die zurückgelegte Datei verweist");
    const neu = umbenannt.get(ziel);
    const zeile = neu ? iz.zeile.replace(`](${ziel})`, `](${neu})`) : iz.zeile;
    jeDatei.set(iz.datei, [...(jeDatei.get(iz.datei) ?? []), { ...iz, zeile }]);
  }
  for (const [n, zeilen] of jeDatei) {
    const pfad = path.join(w.memory, n);
    const alt = await liesOderNull(pfad);
    if (alt === null) throw new ArchivFehler(409, `Die Indexdatei ${n} gibt es nicht mehr`);
    const z = zerlege(alt);
    for (const iz of zeilen) legeZurueck(z, iz, n === "MEMORY.md");
    texte.push({ pfad, alt, neu: zusammen(z) });
  }
  if (e.indexzeilen.length) {
    const pfad = path.join(w.memory, MEMORY_ARCHIV, ARCHIV_INDEX);
    const alt = await liesOderNull(pfad);
    if (alt !== null) {
      const z = zerlege(alt);
      for (const iz of e.indexzeilen) {
        const i = z.teile.findIndex((t) => rein(t) === archivAnzeige(iz));
        if (i >= 0) entferne(z, i);
      }
      texte.push({ pfad, alt, neu: zusammen(z) });
    }
  }
  const neu: Merkliste = { ...liste, eintraege: liste.eintraege.filter((x) => x.id !== id) };
  if (e.art === "skill") {
    if (!(await skills(w)).some((d) => d.projekt === e.name)) throw new ArchivFehler(409, `Einen Skill ${e.name} gibt es nicht (mehr); nur „Merker verwerfen“ ist möglich`);
    const o = await skillOverrides(w.claude);
    if (o.user[e.name] !== "off") {
      // Inzwischen anders eingestellt: die Wahl des Nutzers bleibt, nur der Merker geht
      hinweise.push("Der Skill wurde inzwischen anders eingestellt, Einstellung bleibt.");
    } else {
      const datei = path.join(w.claude, "settings.json");
      const vorher = e.skillVorher ?? null;
      const s = await planeSettings(datei, e.name, vorher ?? undefined, vorher === null && !!liste.skillOverridesAngelegt);
      if (s.text) texte.push(s.text);
      // Ist skillOverrides danach weg, gibt es nichts mehr, was HQ angelegt hätte
      if (s.text && liste.skillOverridesAngelegt) {
        try { if (!Object.hasOwn(JSON.parse(s.text.neu.replace(/^\uFEFF/, "")), "skillOverrides")) delete neu.skillOverridesAngelegt; } catch {}
      }
    }
  }
  const p: Ausfuehrung = { ordner: [], dateien, texte };
  const journal = await baueJournal("wiederherstellen", p, !!neu.skillOverridesAngelegt);
  const mitJournal: Merkliste = { ...liste, eintraege: liste.eintraege.map((x) => (x.id === id ? { ...x, zustand: "laeuft" as const, journal } : x)) };
  await mitRueckweg(ersatz, (v) => fuehreAus(v, ersatz, p, liste, mitJournal, neu));
  return { eintrag: zurAnzeige(e, "archiviert", null), hinweis: hinweise.length ? hinweise.join(" ") : null };
}

async function merkliste() {
  try { return await leseMerkliste(); } catch (e) { throw new ArchivFehler(409, (e as Error).message); }
}

// ---------- Abgleich nach einem Abbruch ----------

// Texte darf ein Journal nur an diesen Stellen ändern
function erlaubterText(pfad: string) {
  const w = wurzeln();
  const n = path.basename(pfad);
  if (gleichePfade(path.dirname(pfad), w.memory)) return /^[^\\/:]+\.md$/.test(n);
  return [path.join(w.memory, MEMORY_ARCHIV, ARCHIV_INDEX), path.join(w.claude, "CLAUDE.md"), path.join(w.claude, "settings.json")].some((p) => gleichePfade(p, pfad));
}
function pruefeJournalPfade(e: GespeicherterEintrag, j: Journal) {
  const umgekehrt = j.vorgang === "wiederherstellen";
  for (const d of j.dateien) pruefeVerschiebung(e.art, d, { umgekehrt, andererName: umgekehrt });
  if (!j.texte.every((t) => erlaubterText(t.pfad))) throw new ArchivFehler(409, "Das Journal nennt eine Datei außerhalb des Archivs");
  const { ziel, basis } = archivZiel(e.art);
  for (const o of j.ordnerNeu) {
    const r = path.relative(path.resolve(o.oberster), path.resolve(o.ordner));
    const unterBasis = path.relative(path.resolve(basis), path.resolve(o.oberster));
    if (!gleichePfade(o.ordner, ziel) || r.startsWith("..") || path.isAbsolute(r) || unterBasis.startsWith("..") || path.isAbsolute(unterBasis) || unterBasis === "") {
      throw new ArchivFehler(409, "Das Journal nennt einen Ordner außerhalb des Archivs");
    }
  }
}

// Welche Schritte eines Journals sind erledigt? Jede Datei und jeder Text muss eindeutig vorher oder nachher sein.
async function journalStand(j: Journal): Promise<{ erledigt: boolean[] } | { unklar: string }> {
  const erledigt: boolean[] = [];
  for (const d of j.dateien) {
    const [quelle, ziel] = [await echteDatei(d.von), await echteDatei(d.nach)];
    if (quelle === ziel) return { unklar: `${path.basename(d.von)} liegt ${quelle ? "an beiden Orten" : "an keinem der beiden Orte"}` };
    erledigt.push(ziel);
  }
  for (const t of j.texte) {
    const jetzt = await liesOderNull(t.pfad);
    const h = jetzt === null ? null : hashVon(jetzt);
    if (h !== null && h === t.neuHash) erledigt.push(true);
    else if (h === (t.alt === null ? null : hashVon(t.alt))) erledigt.push(false);
    else return { unklar: `${path.basename(t.pfad)} wurde inzwischen anders geändert` };
  }
  return { erledigt };
}

// Nimmt die erledigten Schritte eines Journals zurück (rückwärts) und schreibt die Merkliste wie vor dem Vorgang
async function nimmJournalZurueck(v: Vorgang, ersatz: ArchivErsatz, liste: Merkliste, e: GespeicherterEintrag, j: Journal, erledigt: boolean[]) {
  const nd = j.dateien.length;
  for (let i = j.texte.length - 1; i >= 0; i--) {
    if (!erledigt[nd + i]) continue;
    const t = j.texte[i];
    await v.schritt(`zurück ${path.basename(t.pfad)}`, async () => {
      if (t.alt === null) await fs.rm(t.pfad, { force: true });
      else { await keinSymlink(t.pfad); await mitWiederholung(() => schreibe(t.pfad, t.alt!, t.neuHash)); }
    }, async () => {});
  }
  for (let i = nd - 1; i >= 0; i--) {
    if (!erledigt[i]) continue;
    const d = j.dateien[i];
    await verschiebe(v, ersatz, d.nach, d.von);
  }
  for (const o of j.ordnerNeu) {
    await v.schritt(`Ordner ${path.basename(o.ordner)} entfernen`, async () => {
      for (let x = o.ordner; ; x = path.dirname(x)) {
        await fs.rmdir(x).catch(() => {});
        if (gleichePfade(x, o.oberster) || path.dirname(x) === x) break;
      }
    }, async () => {});
  }
  const neu: Merkliste = j.vorgang === "archivieren"
    ? { ...liste, eintraege: liste.eintraege.filter((x) => x.id !== e.id) }
    : { ...liste, eintraege: liste.eintraege.map((x) => (x.id === e.id ? ohneJournal(x) : x)) };
  await schreibeMerkliste(v, "merkliste", liste, neu);
}

// Löst unterbrochene Vorgänge auf: alles erledigt heißt vollenden, sonst zurücknehmen; Zweifel heißt unklar, HQ
// ändert dann nichts. Läuft innerhalb von exklusiv().
async function abgleichenMitLage(ersatz: ArchivErsatz): Promise<{ liste: Merkliste; unklar: Map<string, string>; geaendert: boolean }> {
  const unklar = new Map<string, string>();
  let geaendert = false;
  for (;;) {
    const liste = await merkliste();
    const e = liste.eintraege.find((x) => x.zustand === "laeuft" && !unklar.has(x.id));
    if (!e) return { liste, unklar, geaendert };
    const j = e.journal!;
    const wort = j.vorgang === "archivieren" ? "Archivieren" : "Wiederherstellen";
    try {
      pruefeJournalPfade(e, j);
      const s = await journalStand(j);
      if ("unklar" in s) { unklar.set(e.id, `Das ${wort} wurde unterbrochen und lässt sich nicht sicher auflösen: ${s.unklar}. HQ ändert nichts.`); continue; }
      if (s.erledigt.every(Boolean)) {
        const neu: Merkliste = j.vorgang === "archivieren"
          ? { ...liste, eintraege: liste.eintraege.map((x) => (x.id === e.id ? ohneJournal(x) : x)) }
          : { ...liste, eintraege: liste.eintraege.filter((x) => x.id !== e.id) };
        if (j.angelegtNachher) neu.skillOverridesAngelegt = true; else delete neu.skillOverridesAngelegt;
        await merklisteRoh(neu);
      } else {
        await mitRueckweg(ersatz, (v) => nimmJournalZurueck(v, ersatz, liste, e, j, s.erledigt));
      }
      geaendert = true;
    } catch (f) {
      unklar.set(e.id, `Das ${wort} wurde unterbrochen und lässt sich nicht sicher auflösen: ${(f as Error).message}. HQ ändert nichts.`);
    }
  }
}
const abgleichen = async (ersatz: ArchivErsatz) => (await abgleichenMitLage(ersatz)).liste;

async function verwirf(id: unknown, ersatz: ArchivErsatz) {
  if (typeof id !== "string") throw new ArchivFehler(400, "Ungültige Id");
  const liste = await abgleichen(ersatz);
  const k = /^kaputt-(\d+)$/.exec(id);
  let neu: Merkliste;
  if (k) {
    const i = Number(k[1]);
    if (i >= liste.kaputt.length) throw new ArchivFehler(404, "Diesen Archiveintrag gibt es nicht");
    neu = { ...liste, kaputt: liste.kaputt.filter((_, j) => j !== i) };
  } else {
    if (!/^[0-9a-f]{12}$/.test(id)) throw new ArchivFehler(400, "Ungültige Id");
    if (!liste.eintraege.some((x) => x.id === id)) throw new ArchivFehler(404, "Diesen Archiveintrag gibt es nicht");
    neu = { ...liste, eintraege: liste.eintraege.filter((x) => x.id !== id) };
  }
  await merklisteRoh(neu);
}

// Eintrag für die Seite: ohne Journal und Zustand, mit Lage
function zurAnzeige(e: GespeicherterEintrag, lage: ArchivLage, hinweis: string | null): ArchivEintrag {
  const { journal: _j, zustand: _z, ...rest } = e;
  return { ...rest, lage, hinweis };
}

// ---------- Startkontext und Vorschläge ----------

async function antwort(liste: Merkliste, unklar: Map<string, string>): Promise<ArchivAntwort> {
  const jetzt = Date.now();
  const inv = await inventar();
  const proj = await projekte(inv);
  const k = neuerKontext(inv, proj, jetzt);
  const sk = await startkontext(k);
  const vorschlaege: ArchivVorschlag[] = [];
  let vorschlagSumme: number | null = null;
  const indexText = sk.memory.pfad ? await k.text(sk.memory.pfad) : null;
  if (indexText !== null) {
    // Alle vorgeschlagenen Zeilen auf einmal entfernt: ergibt die echte Summe
    const gemeinsam = new Set<number>();
    for (const p of proj) {
      if (p.archiviert || !p.memory) continue;
      const letzte = Math.max(p.git?.letzterCommitZeit ?? 0, p.geaendert);
      const tage = Math.floor((jetzt - letzte) / 86_400_000);
      if (tage <= VORSCHLAG_AB_TAGEN) continue;
      const z = zerlege(indexText);
      const treffer = z.teile.map((t, i) => (istIndexzeileFuer(rein(t), p.memory!.datei) ? i : -1)).filter((i) => i >= 0);
      if (!treffer.length) continue;
      for (const i of treffer) gemeinsam.add(i);
      for (const i of treffer.reverse()) entferne(z, i);
      vorschlaege.push({ projekt: p.name, pfad: p.pfad, letzteAenderung: letzte, tage, zeilen: treffer.length, ersparnis: Math.max(0, indexTokens(indexText) - indexTokens(zusammen(z))) });
    }
    // Wird der Index abgeschnitten, rücken beim Entfernen Zeilen nach: dann gibt es keine ehrliche Summe
    if (vorschlaege.length && !indexAbgeschnitten(indexText)) {
      const z = zerlege(indexText);
      for (const i of [...gemeinsam].sort((a, b) => b - a)) entferne(z, i);
      vorschlagSumme = Math.max(0, indexTokens(indexText) - indexTokens(zusammen(z)));
    }
  }
  vorschlaege.sort((a, b) => b.ersparnis - a.ersparnis || b.tage - a.tage);
  // Skills mit Merker, die nicht mehr auf "off" stehen, sind nicht mehr archiviert
  const o = await skillOverrides(wurzeln().claude);
  const eintraege: ArchivEintrag[] = liste.eintraege.map((e) => {
    if (unklar.has(e.id)) return zurAnzeige(e, "unklar", unklar.get(e.id)!);
    if (e.art === "skill" && o.user[e.name] !== "off") {
      return zurAnzeige(e, "aufgehoben", `Nicht mehr archiviert: der Skill steht inzwischen auf „${o.user[e.name] ?? "on"}“. Der Merker ist überholt.`);
    }
    return zurAnzeige(e, "archiviert", null);
  });
  liste.kaputt.forEach((x, i) => {
    const r = (x.roh && typeof x.roh === "object" ? x.roh : {}) as Record<string, unknown>;
    eintraege.push({
      id: `kaputt-${i}`, art: (ARCHIV_ARTEN as readonly unknown[]).includes(r.art) ? (r.art as ArchivArt) : "memory",
      name: typeof r.name === "string" ? r.name.slice(0, 200) : "Beschädigter Eintrag", ursprung: "", ziel: "",
      datum: typeof r.datum === "number" && Number.isFinite(r.datum) ? r.datum : 0, ersparnis: null, dateien: [], indexzeilen: [],
      lage: "unklar", hinweis: `Der Merker ist beschädigt (${x.grund}). HQ ändert nichts.`,
    });
  });
  eintraege.sort((a, b) => b.datum - a.datum);
  return { eintraege, startkontext: sk, vorschlaege, vorschlagSumme };
}

// ---------- Routen ----------

export async function archivRouten(app: FastifyInstance, o: { ersatz?: ArchivErsatz; nachAenderung?: () => void } = {}) {
  const ersatz = o.ersatz ?? {};
  const fehler = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ArchivFehler) return reply.code(e.status).send({ ...e.extra, fehler: e.message });
    if (e instanceof Konflikt) return reply.code(409).send({ fehler: "Eine Datei wurde gerade geändert (vermutlich von Claude), bitte erneut versuchen" });
    if (e instanceof PfadFehler) return reply.code(e.status).send({ fehler: e.message });
    return reply.code(500).send({ fehler: (e as Error)?.message ?? "Unbekannter Fehler" });
  };

  app.get("/api/archiv", async (_req, reply) => {
    try {
      const a = await exklusiv(() => abgleichenMitLage(ersatz));
      if (a.geaendert) o.nachAenderung?.();
      return await antwort(a.liste, a.unklar);
    } catch (e) { return fehler(reply, e); }
  });

  app.get("/api/archiv/vorschau", async (req, reply) => {
    try {
      const q = req.query as { art?: unknown; id?: unknown };
      const art = pruefeArt(q.art);
      const id = pruefeId(q.id, art);
      return zurVorschau(id, await plane(art, id, await merkliste()));
    } catch (e) { return fehler(reply, e); }
  });

  app.post("/api/archiv", async (req, reply) => {
    try {
      const b = (req.body ?? {}) as { art?: unknown; id?: unknown; stand?: unknown };
      const art = pruefeArt(b.art);
      const id = pruefeId(b.id, art);
      const eintrag = await exklusiv(() => archiviere(art, id, b.stand, ersatz));
      o.nachAenderung?.();
      return { eintrag };
    } catch (e) { return fehler(reply, e); }
  });

  // { id, neuerName?: true }: neuerName legt die Datei bei einem Namenskonflikt als name-archiv-JJJJMMTT.md zurück
  app.post("/api/archiv/zurueck", async (req, reply) => {
    try {
      const b = (req.body ?? {}) as { id?: unknown; neuerName?: unknown };
      const r = await exklusiv(() => stelleWiederHer(b.id, b.neuerName === true, ersatz));
      o.nachAenderung?.();
      return r;
    } catch (e) { return fehler(reply, e); }
  });

  // Entfernt nur den Merklisteneintrag; Dateien und Einstellungen bleiben, wo und wie sie sind
  app.post("/api/archiv/verwerfen", async (req, reply) => {
    try {
      const b = (req.body ?? {}) as { id?: unknown };
      await exklusiv(() => verwirf(b.id, ersatz));
      o.nachAenderung?.();
      return { ok: true };
    } catch (e) { return fehler(reply, e); }
  });
}
