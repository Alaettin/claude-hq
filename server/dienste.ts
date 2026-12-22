// Dienste (MCP-Server) verwalten: lesen ohne Geheimnisse, Status über `claude mcp list`, Anlegen und Entfernen über
// `claude mcp add-json` und `remove`, je Projekt an und aus über genau ein Feld in ~/.claude.json
// (projects[<pfad>].disabledMcpServers). Vertrag mit der Seite: web/src/dienste-typen.ts.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import type { FastifyInstance, FastifyReply } from "fastify";
import { wurzeln } from "./pfade.ts";
import { claudeKandidaten } from "./claude-pfad.ts";
import { shellUmgebung } from "./terminal.ts";
import { projektOrdner } from "./projekte.ts";
import { GEHEIM, maskiereArgumente, zielHttp } from "./stand.ts";

export { zielHttp };
import { hashVon, kuerzeSicherungen, sichere } from "./dateien.ts";
import { SpannenFehler, planeFeldSetzen, wendeAn } from "./json-spanne.ts";
import { isDeepStrictEqual } from "node:util";
import { DIENST_NAME_MUSTER } from "../web/src/dienste-typen.ts";
import type {
  Dienst, DienstArt, DienstProjekt, DienstQuelle, DienstStatus, DienstStatusWert, DiensteAntwort,
} from "../web/src/dienste-typen.ts";

export interface LaufErgebnis { code: number | null; stdout: string; stderr: string }
// cwd: Startordner des Aufrufs (Vorgabe der HQ-Ordner); der Status von `claude mcp list` gilt immer nur für diesen Ordner
export type ClaudeLauf = (args: string[], o: { stdin?: string; timeoutMs: number; cwd?: string }) => Promise<LaufErgebnis>;
export interface DiensteErsatz {
  lauf?: ClaudeLauf;
  // Nur für Tests: läuft nach dem Schreiben der Temp-Datei, kurz vor der Prüfung auf fremde Änderungen
  vorUmbenennen?: () => Promise<void> | void;
  // Nur für Tests: ersetzt fs.rename beim Schreiben von ~/.claude.json
  umbenennen?: (von: string, nach: string) => Promise<void>;
  // Nur für Tests: ersetzt den Planer der Textänderung (die Pflichtprüfung muss Fehlplanungen abfangen)
  planer?: typeof planeFeldSetzen;
}

class DiensteFehler extends Error {
  constructor(public status: 400 | 404 | 409 | 502, nachricht: string) { super(nachricht); }
}

const GESPERRT = new Set(["__proto__", "constructor", "prototype"]);
const eigen = (o: unknown, k: string) => typeof o === "object" && o !== null && Object.hasOwn(o, k);
const istObjekt = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null && !Array.isArray(o);

// ---------- Statuszeilen von `claude mcp list` ----------

export interface StatusZeile { name: string; wert: DienstStatusWert; text: string | null }

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const MARKE = /\s-\s(?=(?:✔|✓|✘|✗|✖|!|⏸|⊘|Not checked))/g;

function zustandAus(roh: string): { wert: DienstStatusWert; text: string | null } | null {
  const z = roh.trim();
  const l = z.toLowerCase();
  const rest = (n: number) => {
    const r = z.slice(n).replace(/^[\s:()-]+/, "").trim();
    return r || null;
  };
  const fehlerText = () => {
    const i = l.indexOf("failed to connect");
    const ab = i >= 0 ? i + "failed to connect".length : l.indexOf("failed") + "failed".length;
    const klammer = /^\s*\((.*)\)\s*$/s.exec(z.slice(ab));
    const r = klammer ? klammer[1].trim() || null : rest(ab);
    return r ? `Verbindung fehlgeschlagen: ${r}` : "Verbindung fehlgeschlagen";
  };
  if (l.includes("connected") && !l.includes("failed") && !l.includes("not connected")) return { wert: "verbunden", text: null };
  if (l.includes("needs authentication")) return { wert: "anmeldung", text: null };
  if (l.includes("failed")) return { wert: "fehler", text: fehlerText() };
  if (l.includes("pending approval")) return { wert: "wartet", text: null };
  if (l.includes("disabled")) return { wert: "aus", text: null };
  if (l.includes("not checked")) return { wert: "ungeprueft", text: null };
  return null;
}

// Tolerant: Name bis zum ersten ": ", Zustand nach der letzten Statusmarke (sonst nach dem letzten " - ").
// Unbekanntes wird übersprungen, nie geworfen.
export function parseStatus(ausgabe: string): StatusZeile[] {
  const aus: StatusZeile[] = [];
  for (const rohZeile of ausgabe.replace(ANSI, "").split(/\r?\n/)) {
    const zeile = rohZeile.trim();
    if (!zeile || /^checking mcp server health/i.test(zeile)) continue;
    const i = zeile.indexOf(": ");
    if (i <= 0) continue;
    const name = zeile.slice(0, i).trim();
    const rest = zeile.slice(i + 2);
    let start = -1;
    for (const m of rest.matchAll(MARKE)) start = m.index + m[0].length;
    if (start < 0) {
      const d = rest.lastIndexOf(" - ");
      if (d >= 0) start = d + 3;
    }
    if (start < 0) continue;
    const z = zustandAus(rest.slice(start));
    if (!z) continue;
    aus.push({ name, wert: z.wert, text: z.text });
  }
  return aus;
}

// ---------- Bereinigen ----------

// Geheimnisse (auch in JSON-escapter Schreibweise), Bearer/Basic-Werte und Adressen (ohne Query und Zugangsdaten) entfernen
function bereinige(text: string, geheimnisse: string[] = [], max = 300): string {
  let t = text.replace(ANSI, "");
  const alle = geheimnisse.flatMap((g) => (g ? [g, JSON.stringify(g).slice(1, -1)] : [])).sort((a, b) => b.length - a.length);
  for (const g of alle) t = t.split(g).join("•••");
  t = t.replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 •••").replace(/https?:\/\/[^\s"'<>]+/gi, (u) => zielHttp(u));
  t = t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

// Feste Meldung plus die erste bereinigte Zeile der Fehlerausgabe, nie die rohe Ausgabe
function fehlMeldung(fest: string, ausgabe: string, geheimnisse: string[] = []): string {
  const zeile = bereinige(ausgabe, geheimnisse, 200).split(/\r?\n/).map((z) => z.trim()).find(Boolean);
  return zeile ? `${fest}: ${zeile}` : fest;
}

// ---------- ~/.claude.json lesen ----------

const normSchluessel = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

const NICHT_LESBAR = "~/.claude.json ist gerade nicht lesbar, bitte erneut versuchen";

// Fehlt die Datei, ist der Bestand leer. Ist sie da, aber kein lesbares JSON-Objekt, ist das ein Fehlerzustand.
async function leseZustand(): Promise<{ j: Record<string, unknown>; kaputt: boolean }> {
  let text: string;
  try { text = await fs.readFile(wurzeln().claudeJson, "utf8"); } catch (e) {
    return { j: {}, kaputt: (e as NodeJS.ErrnoException)?.code !== "ENOENT" };
  }
  try {
    const j = JSON.parse(text.replace(/^\uFEFF/, ""));
    return istObjekt(j) ? { j, kaputt: false } : { j: {}, kaputt: true };
  } catch {
    return { j: {}, kaputt: true };
  }
}
const leseJson = async () => (await leseZustand()).j;
async function verlangeLesbar() {
  if ((await leseZustand()).kaputt) throw new DiensteFehler(409, NICHT_LESBAR);
}

interface Roh { name: string; quelle: DienstQuelle; projekt: string | null; art: DienstArt; ziel: string; hatToken: boolean; entfernbar: boolean; statusMoeglich: boolean }

function ausEintrag(name: string, c: unknown, quelle: DienstQuelle, projekt: string | null): Roh | null {
  if (!istObjekt(c)) return null;
  const url = typeof c.url === "string" ? c.url : null;
  const befehl = typeof c.command === "string" ? c.command : null;
  const typ = typeof c.type === "string" ? c.type : null;
  const art: DienstArt = typ === "sse" ? "sse" : typ === "http" || (!typ && url && !befehl) ? "http" : "stdio";
  const args = Array.isArray(c.args) ? c.args.filter((a): a is string => typeof a === "string") : [];
  const ziel = art === "stdio" ? maskiereArgumente([befehl ?? "", ...args]).filter(Boolean).join(" ") : url ? zielHttp(url) : "";
  const headers = istObjekt(c.headers) ? Object.keys(c.headers) : [];
  const env = istObjekt(c.env) ? Object.keys(c.env) : [];
  const hatToken = headers.length > 0 || env.some((k) => GEHEIM.test(k));
  // Eigene Dienste prüft der Lauf im HQ-Ordner, projekteigene ein Lauf im Projektordner (statusMoeglich setzt liste())
  return { name, quelle, projekt, art, ziel, hatToken, entfernbar: quelle === "eigen", statusMoeglich: quelle === "eigen" };
}

const alsListe = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : istObjekt(v) ? Object.keys(v) : [];
const alsKonnektor = (n: string) => (/^claude\.ai /i.test(n.trim()) ? n.trim() : `claude.ai ${n.trim()}`);

// schaltbar: es gibt mindestens einen Schlüssel in projects (gleiche Normalisierung wie beim PUT) mit Objekt als Wert
async function bekannteProjekte(j: Record<string, unknown>): Promise<DienstProjekt[]> {
  const geoeffnet = new Set<string>();
  if (istObjekt(j.projects)) for (const [k, v] of Object.entries(j.projects)) if (istObjekt(v)) geoeffnet.add(normSchluessel(k));
  const aus: DienstProjekt[] = [];
  for (const p of await projektOrdner()) {
    try { if ((await fs.stat(p.pfad)).isDirectory()) aus.push({ ...p, schaltbar: geoeffnet.has(normSchluessel(p.pfad)) }); } catch {}
  }
  return aus;
}

// ---------- Anlegen: Prüfung ----------

const sichtbar = /^[\u0021-\u007e]+$/;
const ohneNul = (s: string) => !s.includes("\0");

export function pruefeNeu(b: unknown): { name: string; json: Record<string, unknown>; geheimnisse: string[] } {
  if (!istObjekt(b)) throw new DiensteFehler(400, "Angaben fehlen");
  const name = b.name;
  if (typeof name !== "string" || !DIENST_NAME_MUSTER.test(name) || GESPERRT.has(name)) {
    throw new DiensteFehler(400, "Name: nur Buchstaben, Ziffern, Bindestrich und Unterstrich, höchstens 64 Zeichen, nicht mit Bindestrich beginnend");
  }
  const geheimnisse: string[] = [];
  if (b.art === "http") {
    if (typeof b.url !== "string" || b.url.length > 2000 || !ohneNul(b.url) || /\s/.test(b.url)) throw new DiensteFehler(400, "Adresse fehlt oder ist ungültig");
    let u: URL;
    try { u = new URL(b.url); } catch { throw new DiensteFehler(400, "Adresse ist keine gültige URL"); }
    const lokal = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && lokal)) throw new DiensteFehler(400, "Adresse muss mit https:// beginnen (http nur für localhost)");
    if (u.username || u.password) throw new DiensteFehler(400, "Zugangsdaten gehören nicht in die Adresse, dafür gibt es das Token-Feld");
    if (b.befehl !== undefined || b.args !== undefined || b.env !== undefined) throw new DiensteFehler(400, "Befehl, Argumente und env gehören nur zu stdio");
    const json: Record<string, unknown> = { type: "http", url: b.url };
    if (b.token !== undefined && b.token !== "") {
      if (typeof b.token !== "string" || b.token.length > 4096 || !sichtbar.test(b.token)) throw new DiensteFehler(400, "Token: nur sichtbare Zeichen ohne Leerraum und Zeilenumbruch, höchstens 4096");
      json.headers = { Authorization: `Bearer ${b.token}` };
      geheimnisse.push(b.token);
    }
    return { name, json, geheimnisse };
  }
  if (b.art === "stdio") {
    if (typeof b.befehl !== "string" || !b.befehl.trim() || b.befehl.length > 500 || !ohneNul(b.befehl) || /[\r\n]/.test(b.befehl)) throw new DiensteFehler(400, "Befehl fehlt oder ist ungültig");
    if (b.url !== undefined || b.token !== undefined) throw new DiensteFehler(400, "Adresse und Token gehören nur zu http");
    const args = b.args ?? [];
    if (!Array.isArray(args) || args.length > 50 || args.some((a) => typeof a !== "string" || a.length > 1000 || !ohneNul(a))) throw new DiensteFehler(400, "Argumente: höchstens 50 Zeichenketten bis 1000 Zeichen");
    for (const a of args as string[]) if (a.length >= 3) geheimnisse.push(a);
    const json: Record<string, unknown> = { type: "stdio", command: b.befehl, args };
    if (b.env !== undefined) {
      if (!istObjekt(b.env) || Object.keys(b.env).length > 50) throw new DiensteFehler(400, "env: höchstens 50 Einträge");
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(b.env)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k) || GESPERRT.has(k) || typeof v !== "string" || v.length > 4000 || !ohneNul(v)) throw new DiensteFehler(400, "env: ungültiger Name oder Wert");
        env[k] = v;
        if (v.length >= 1) geheimnisse.push(v);
      }
      json.env = env;
    }
    return { name, json, geheimnisse };
  }
  throw new DiensteFehler(400, "Art muss http oder stdio sein");
}

// ---------- Je Projekt an und aus ----------

// Alle Schreibzugriffe auf ~/.claude.json laufen im Prozess hintereinander; ein Fehler blockiert die Kette nicht.
let sperre: Promise<unknown> = Promise.resolve();
function exklusiv<T>(f: () => Promise<T>): Promise<T> {
  const lauf = sperre.then(f);
  sperre = lauf.catch(() => {});
  return lauf;
}

const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GESPERRT_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

// Pflichtprüfung: der neue Text muss tief gleich sein mit dem alten, in dem nur das eine Feld bei den passenden Schlüsseln anders ist.
export function pflichtpruefung(alt: string, neu: string, passt: (schluessel: string) => boolean, neueListe: (alt: unknown[]) => unknown[] | null): boolean {
  const erwartet = JSON.parse(alt.replace(/^\uFEFF/, "")) as Record<string, Record<string, unknown>>;
  for (const k of Object.keys(erwartet.projects)) {
    const eintrag = erwartet.projects[k];
    if (!passt(k) || !istObjekt(eintrag)) continue;
    const liste = Array.isArray(eintrag.disabledMcpServers) ? eintrag.disabledMcpServers : [];
    const n = neueListe(liste);
    if (n) eintrag.disabledMcpServers = n;
  }
  let gelesen: unknown;
  try { gelesen = JSON.parse(neu.replace(/^\uFEFF/, "")); } catch { return false; }
  return isDeepStrictEqual(gelesen, erwartet);
}

// Liest, ändert genau disabledMcpServers der passenden Projekt-Schlüssel und schreibt zurück. Die Datei wird nicht
// neu serialisiert: nur die Textstelle des einen Felds wird ersetzt, jedes andere Zeichen bleibt unverändert.
// Zwischen Lesen und Umbenennen wird der Hash erneut geprüft; hat sich die Datei geändert, geht es von vorn.
async function schalteProjekt(projekt: string, name: string, aktiv: boolean, ersatz: DiensteErsatz = {}): Promise<boolean> {
  const datei = wurzeln().claudeJson;
  const neueListe = (alt: unknown[]): unknown[] | null => {
    if (aktiv) { const n = alt.filter((x) => x !== name); return n.length === alt.length ? null : n; }
    return alt.includes(name) ? null : [...alt, name];
  };
  const ziel = normSchluessel(projekt);
  const passt = (k: string) => normSchluessel(k) === ziel;
  const planer = ersatz.planer ?? planeFeldSetzen;
  const nichtGeoeffnet = "Das Projekt muss erst einmal mit Claude geöffnet werden";
  let gesperrt = false;
  for (let versuch = 0; versuch < 5; versuch++) {
    try {
      if ((await fs.lstat(datei)).isSymbolicLink()) throw new DiensteFehler(409, "~/.claude.json ist ein Symlink, HQ schreibt dort nicht");
    } catch (e) {
      if (e instanceof DiensteFehler) throw e;
      throw new DiensteFehler(404, "~/.claude.json nicht gefunden");
    }
    let text: string;
    try { text = await fs.readFile(datei, "utf8"); } catch { throw new DiensteFehler(404, "~/.claude.json nicht gefunden"); }
    const hash = hashVon(text);
    let j: unknown;
    try { j = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new DiensteFehler(409, "~/.claude.json ist gerade nicht lesbar, später erneut versuchen"); }
    if (!istObjekt(j) || !eigen(j, "projects") || !istObjekt(j.projects)) throw new DiensteFehler(409, nichtGeoeffnet);
    const treffer = Object.keys(j.projects).filter(passt);
    if (!treffer.length) throw new DiensteFehler(409, nichtGeoeffnet);
    if (treffer.some((k) => !istObjekt((j as { projects: Record<string, unknown> }).projects[k]))) throw new DiensteFehler(409, "Der Projekteintrag in ~/.claude.json ist kein Objekt");

    let neuText: string;
    try {
      const plan = planer(text, passt, "disabledMcpServers", neueListe);
      if (!plan.length) return false;
      neuText = wendeAn(text, plan);
    } catch (e) {
      if (e instanceof SpannenFehler) throw new DiensteFehler(409, `~/.claude.json lässt sich nicht sicher ändern: ${e.message}`);
      throw e;
    }
    if (!pflichtpruefung(text, neuText, passt, neueListe)) throw new DiensteFehler(409, "~/.claude.json lässt sich nicht sicher ändern: Prüfung des neuen Texts fehlgeschlagen");

    const tmp = `${datei}.hq-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmp, neuText, { encoding: "utf8", mode: 0o600 });
      if (ersatz.vorUmbenennen) await ersatz.vorUmbenennen();
      // Sicherung zuerst, dann Nachlesen, Vergleich und Umbenennen direkt hintereinander
      await sichere(datei, text, Date.now());
      await kuerzeSicherungen(datei, 5).catch(() => {});
      let jetzt: string | null = null;
      try { jetzt = await fs.readFile(datei, "utf8"); } catch {}
      if (jetzt === null || hashVon(jetzt) !== hash) { await fs.rm(tmp, { force: true }); continue; }
      await (ersatz.umbenennen ?? fs.rename)(tmp, datei);
      return true;
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      if (GESPERRT_CODES.has((e as NodeJS.ErrnoException)?.code ?? "")) {
        gesperrt = true;
        await warte(Math.min(50 * 2 ** versuch, 400));
        continue;
      }
      throw e;
    }
  }
  throw new DiensteFehler(409, gesperrt
    ? "~/.claude.json ist gerade gesperrt (vermutlich schreibt Claude darin), bitte gleich erneut versuchen"
    : "~/.claude.json ändert sich laufend, bitte erneut versuchen");
}

// ---------- Aufruf von claude ----------

async function echterLauf(args: string[], o: { stdin?: string; timeoutMs: number; cwd?: string }): Promise<LaufErgebnis> {
  const kandidat = (await claudeKandidaten())[0];
  if (!kandidat) return { code: null, stdout: "", stderr: "claude wurde nicht gefunden" };
  const cwd = o.cwd ?? wurzeln().hq;
  if (!o.cwd) await fs.mkdir(cwd, { recursive: true });
  const env = { ...shellUmgebung(process.env), FORCE_COLOR: "0", NO_COLOR: "1" };
  return new Promise((fertig) => {
    let abgelaufen = false;
    let uhr: NodeJS.Timeout | undefined;
    const k = execFile(kandidat.pfad, args, { cwd, env, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (fehler, stdout, stderr) => {
      if (uhr) clearTimeout(uhr);
      const code = fehler ? (typeof (fehler as NodeJS.ErrnoException).code === "number" ? ((fehler as NodeJS.ErrnoException).code as unknown as number) : null) : 0;
      fertig({ code, stdout: String(stdout ?? ""), stderr: fehler && code === null ? `${stderr ?? ""}\n${abgelaufen ? "Zeitüberschreitung" : fehler.message}` : String(stderr ?? "") });
    });
    // Zeitgrenze selbst: unter Windows den Prozessbaum des eigenen Kindes beenden, sonst bleiben stdio-Server verwaist
    uhr = setTimeout(() => {
      abgelaufen = true;
      if (process.platform === "win32" && k.pid) {
        execFile("taskkill", ["/T", "/F", "/PID", String(k.pid)], { windowsHide: true }, () => { k.kill(); });
      } else {
        k.kill("SIGKILL");
      }
    }, o.timeoutMs);
    k.stdin?.on("error", () => {});
    k.stdin?.end(o.stdin ?? "");
  });
}

// ---------- Routen ----------

// ---------- Ablage des letzten Statuslaufs ----------

interface StatusSatz { zeit: number; zeilen: Map<string, StatusZeile> }
const STATUS_WERTE = new Set<string>(["verbunden", "anmeldung", "fehler", "wartet", "aus", "ungeprueft"]);

// Lesen verzeiht: was nicht passt, fällt weg. In der Datei stehen nur Namen, Zustand und der schon bereinigte Kurztext.
function satzAus(roh: unknown): StatusSatz | null {
  if (!istObjekt(roh) || typeof roh.zeit !== "number" || !Number.isFinite(roh.zeit) || !Array.isArray(roh.zeilen)) return null;
  const zeilen = new Map<string, StatusZeile>();
  for (const z of roh.zeilen.slice(0, 500)) {
    if (!istObjekt(z) || typeof z.name !== "string" || !z.name || z.name.length > 200 || typeof z.wert !== "string" || !STATUS_WERTE.has(z.wert)) continue;
    zeilen.set(z.name, { name: z.name, wert: z.wert as DienstStatusWert, text: typeof z.text === "string" ? bereinige(z.text, [], 200) : null });
  }
  return { zeit: roh.zeit, zeilen };
}
async function leseAblage(datei: string): Promise<{ global: StatusSatz | null; projekte: Map<string, StatusSatz> }> {
  const projekte = new Map<string, StatusSatz>();
  try {
    const j: unknown = JSON.parse((await fs.readFile(datei, "utf8")).replace(/^\uFEFF/, ""));
    if (!istObjekt(j)) return { global: null, projekte };
    if (istObjekt(j.projekte)) for (const [k, v] of Object.entries(j.projekte).slice(0, 200)) { const s = satzAus(v); if (s) projekte.set(normSchluessel(k), s); }
    return { global: satzAus(j.global), projekte };
  } catch { return { global: null, projekte }; }
}
async function schreibeAblage(datei: string, global: StatusSatz | null, projekte: Map<string, StatusSatz>) {
  const roh = (s: StatusSatz) => ({ zeit: s.zeit, zeilen: [...s.zeilen.values()] });
  const inhalt = { global: global ? roh(global) : null, projekte: Object.fromEntries([...projekte].map(([k, v]) => [k, roh(v)])) };
  await fs.mkdir(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.hq-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(inhalt, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, datei);
  } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
}

// Höchstens so viele Projektläufe gleichzeitig: jeder baut echte Verbindungen zu allen Diensten auf
const PROJEKTLAEUFE_GLEICHZEITIG = 2;

export async function diensteRouten(app: FastifyInstance, o: { ersatz?: DiensteErsatz } = {}) {
  const lauf = o.ersatz?.lauf ?? echterLauf;
  // Letzter Lauf im HQ-Ordner (eigene Dienste, Konnektoren) und je Projektordner (Dienste nur dieses Projekts).
  // Beides liegt in dienste-status.json, damit der Stand einen Neustart übersteht.
  let statusDaten: StatusSatz | null = null;
  const projektStatus = new Map<string, StatusSatz>();
  let statusLauf: Promise<void> | null = null;
  let fortschritt: { fertig: number; gesamt: number } | null = null;
  const ablage = () => path.join(wurzeln().hq, "dienste-status.json");
  {
    const g = await leseAblage(ablage());
    statusDaten = g.global;
    for (const [k, v] of g.projekte) projektStatus.set(k, v);
  }
  const speichere = () => schreibeAblage(ablage(), statusDaten, projektStatus).catch(() => {});

  const fehler = (reply: FastifyReply, e: unknown) => {
    if (e instanceof DiensteFehler) return reply.code(e.status).send({ fehler: e.message });
    return reply.code(500).send({ fehler: bereinige((e as Error)?.message ?? "Unbekannter Fehler") });
  };

  async function liste(): Promise<DiensteAntwort> {
    const [j, projekte, kaputt] = await leseZustand().then(async (z) => [z.j, await bekannteProjekte(z.j), z.kaputt] as const);
    const roh: Roh[] = [];
    if (istObjekt(j.mcpServers)) for (const [n, c] of Object.entries(j.mcpServers)) { const r = ausEintrag(n, c, "eigen", null); if (r) roh.push(r); }

    const gesehen = new Set<string>();
    const aus = new Map<string, Map<string, string>>(); // Dienstname -> normalisierter Projektschlüssel -> Pfad
    const bekannt = new Map(projekte.map((p) => [normSchluessel(p.pfad), p.pfad]));
    if (istObjekt(j.projects)) {
      for (const [k, v] of Object.entries(j.projects)) {
        if (!istObjekt(v)) continue;
        const nk = normSchluessel(k);
        if (istObjekt(v.mcpServers)) {
          for (const [n, c] of Object.entries(v.mcpServers)) {
            if (gesehen.has(`${nk}\0${n}`)) continue;
            gesehen.add(`${nk}\0${n}`);
            const r = ausEintrag(n, c, "lokal", bekannt.get(nk) ?? k);
            if (r) roh.push(r);
          }
        }
        for (const n of alsListe(v.disabledMcpServers)) {
          if (!aus.has(n)) aus.set(n, new Map());
          if (!aus.get(n)!.has(nk)) aus.get(n)!.set(nk, bekannt.get(nk) ?? k);
        }
      }
    }
    // Projekte mit Servern aus einer .mcp.json, die dort noch nicht bestätigt sind: kein Statuslauf, er könnte fremde Befehle starten
    const unbestaetigt = new Set<string>();
    const bestaetigt = (nk: string, name: string) => istObjekt(j.projects) && Object.entries(j.projects).some(([k, v]) =>
      normSchluessel(k) === nk && istObjekt(v) && (v.enableAllProjectMcpServers === true || alsListe(v.enabledMcpjsonServers).includes(name)));
    for (const p of projekte) {
      try {
        const d = JSON.parse(await fs.readFile(path.join(p.pfad, ".mcp.json"), "utf8"));
        if (istObjekt(d) && istObjekt(d.mcpServers)) for (const [n, c] of Object.entries(d.mcpServers)) {
          const r = ausEintrag(n, c, "projektdatei", p.pfad);
          if (r) roh.push(r);
          if (!bestaetigt(normSchluessel(p.pfad), n)) unbestaetigt.add(normSchluessel(p.pfad));
        }
      } catch {}
    }

    const konnektoren = new Map<string, string>();
    for (const n of alsListe(j.claudeAiMcpEverConnected)) konnektoren.set(alsKonnektor(n).toLowerCase(), alsKonnektor(n));
    if (statusDaten) for (const n of statusDaten.zeilen.keys()) if (/^claude\.ai /i.test(n)) konnektoren.set(n.toLowerCase(), n);
    for (const n of konnektoren.values()) roh.push({ name: n, quelle: "claude.ai", projekt: null, art: "http", ziel: "", hatToken: false, entfernbar: false, statusMoeglich: true });

    // Projekte, die ~/.claude.json kennt: nur dort läuft ein Statuslauf, sonst entstünde ein Eintrag für einen nie geöffneten Ordner
    const geoeffnet = new Set<string>();
    if (istObjekt(j.projects)) for (const [k, v] of Object.entries(j.projects)) if (istObjekt(v)) geoeffnet.add(normSchluessel(k));

    const dienste: Dienst[] = roh.map((r) => {
      const ausIn = [...(aus.get(r.name)?.values() ?? [])];
      if (r.projekt !== null) {
        // Dienst nur dieses Projekts: es zählt allein der Lauf in seinem Ordner, nie der Namensvetter aus dem HQ-Lauf.
        // "Disabled" bezieht sich hier auf genau dieses Projekt und wird deshalb gezeigt.
        // Nur in Ordnern, die HQ als Projekt kennt: ein Schlüssel aus ~/.claude.json allein ist kein Startordner
        const nk = normSchluessel(r.projekt);
        const wartet = unbestaetigt.has(nk);
        const moeglich = geoeffnet.has(nk) && bekannt.has(nk) && !wartet;
        const satz = moeglich ? projektStatus.get(normSchluessel(r.projekt)) : undefined;
        const z = satz?.zeilen.get(r.name);
        const status: DienstStatus = z && satz ? { wert: z.wert, text: z.text, zeit: satz.zeit } : { wert: "ungeprueft", text: null, zeit: satz?.zeit ?? null };
        return { ...r, statusMoeglich: moeglich, statusSperre: wartet ? "freigabe" : null, ausIn, status };
      }
      // Der HQ-Lauf gilt für User-Scope und claude.ai (cwd ~/.claude-hq); "Disabled" bezieht sich auf diesen Ordner
      const z = !r.statusMoeglich ? undefined : statusDaten?.zeilen.get(r.name) ?? (r.quelle === "claude.ai" ? [...(statusDaten?.zeilen.values() ?? [])].find((x) => x.name.toLowerCase() === r.name.toLowerCase()) : undefined);
      const status: DienstStatus = z && statusDaten && z.wert !== "aus" ? { wert: z.wert, text: z.text, zeit: statusDaten.zeit } : { wert: "ungeprueft", text: null, zeit: z && statusDaten ? statusDaten.zeit : null };
      return { ...r, ausIn, status };
    });
    return { dienste, projekte, statusZeit: statusDaten?.zeit ?? null, statusLaeuft: statusLauf !== null, statusFortschritt: fortschritt, konfigFehler: kaputt ? NICHT_LESBAR : null };
  }

  const alsSatz = (r: LaufErgebnis): StatusSatz | null => {
    const zeilen = parseStatus(r.stdout);
    if (!zeilen.length && r.code !== 0) return null;
    return { zeit: Date.now(), zeilen: new Map(zeilen.map((z) => [z.name, { ...z, text: z.text ? bereinige(z.text, [], 200) : null }])) };
  };

  // Erst der Lauf im HQ-Ordner (scheitert er, scheitert die Prüfung), dann je Projekt mit eigenen Diensten einer in dessen Ordner.
  // Ein gescheiterter Projektlauf lässt den alten Stand dieses Projekts stehen und hält die anderen nicht auf.
  async function pruefeAlles() {
    const r = await lauf(["mcp", "list"], { timeoutMs: 60_000 });
    const satz = alsSatz(r);
    if (!satz) throw new DiensteFehler(502, fehlMeldung("claude mcp list ist fehlgeschlagen", r.stderr));
    statusDaten = satz;

    const ordner = new Map<string, string>();
    for (const d of (await liste()).dienste) if (d.projekt !== null && d.statusMoeglich) ordner.set(normSchluessel(d.projekt), d.projekt);
    // Stände von Projekten, die keine eigenen Dienste mehr haben, fallen weg
    for (const k of [...projektStatus.keys()]) if (!ordner.has(k)) projektStatus.delete(k);
    const offen = [...ordner];
    fortschritt = offen.length ? { fertig: 0, gesamt: offen.length } : null;
    const arbeiter = async () => {
      for (let n = offen.shift(); n; n = offen.shift()) {
        const [schluessel, pfad] = n;
        try {
          if ((await fs.stat(pfad)).isDirectory()) {
            const s = alsSatz(await lauf(["mcp", "list"], { timeoutMs: 60_000, cwd: pfad }));
            if (s) projektStatus.set(schluessel, s);
          }
        } catch {}
        if (fortschritt) fortschritt = { ...fortschritt, fertig: fortschritt.fertig + 1 };
      }
    };
    try { await Promise.all(Array.from({ length: PROJEKTLAEUFE_GLEICHZEITIG }, arbeiter)); }
    finally { fortschritt = null; await speichere(); }
  }

  app.get("/api/dienste", async (_req, reply) => {
    try { return await liste(); } catch (e) { return fehler(reply, e); }
  });

  // Nur ein Lauf gleichzeitig: ein zweiter Aufruf hängt sich an den laufenden
  app.post("/api/dienste/status", async (_req, reply) => {
    try {
      if (!statusLauf) {
        const p: Promise<void> = pruefeAlles().finally(() => { if (statusLauf === p) statusLauf = null; });
        statusLauf = p;
      }
      await statusLauf;
      return await liste();
    } catch (e) { return fehler(reply, e); }
  });

  app.post("/api/dienste", async (req, reply) => {
    let geheimnisse: string[] = [];
    try {
      const neu = pruefeNeu(req.body);
      geheimnisse = neu.geheimnisse;
      await verlangeLesbar();
      const j = await leseJson();
      if (eigen(j.mcpServers, neu.name)) throw new DiensteFehler(409, "Diesen Namen gibt es schon");
      const r = await lauf(["mcp", "add-json", neu.name, "-", "--scope", "user"], { stdin: JSON.stringify(neu.json), timeoutMs: 30_000 });
      if (r.code !== 0) throw new DiensteFehler(502, fehlMeldung("claude mcp add-json ist fehlgeschlagen", r.stderr || r.stdout, geheimnisse));
      statusDaten?.zeilen.delete(neu.name);
      await speichere();
      return { ok: true };
    } catch (e) {
      if (e instanceof DiensteFehler) return reply.code(e.status).send({ fehler: bereinige(e.message, geheimnisse) });
      return reply.code(500).send({ fehler: bereinige((e as Error)?.message ?? "Unbekannter Fehler", geheimnisse) });
    }
  });

  app.delete("/api/dienste/:name", async (req, reply) => {
    try {
      const name = (req.params as { name: string }).name;
      if (!DIENST_NAME_MUSTER.test(name) || GESPERRT.has(name)) throw new DiensteFehler(400, "Ungültiger Name");
      await verlangeLesbar();
      const j = await leseJson();
      if (!eigen(j.mcpServers, name)) throw new DiensteFehler(404, "Nur eigene Dienste lassen sich hier entfernen");
      const r = await lauf(["mcp", "remove", name, "--scope", "user"], { timeoutMs: 30_000 });
      if (r.code !== 0) throw new DiensteFehler(502, fehlMeldung("claude mcp remove ist fehlgeschlagen", r.stderr || r.stdout));
      statusDaten?.zeilen.delete(name);
      await speichere();
      return { ok: true };
    } catch (e) { return fehler(reply, e); }
  });

  app.put("/api/dienste/projekt", async (req, reply) => {
    try {
      const b = req.body;
      if (!istObjekt(b) || typeof b.projekt !== "string" || typeof b.name !== "string" || typeof b.aktiv !== "boolean") throw new DiensteFehler(400, "Angaben fehlen");
      const { projekt, name, aktiv } = b as { projekt: string; name: string; aktiv: boolean };
      if (!name || name.length > 100 || GESPERRT.has(name) || /[\u0000-\u001f]/.test(name)) throw new DiensteFehler(400, "Ungültiger Dienstname");
      if (!path.isAbsolute(projekt) || projekt.includes("\0") || projekt.length > 1000) throw new DiensteFehler(400, "Projekt muss ein absoluter Pfad sein");
      const projekte = await bekannteProjekte(await leseJson());
      if (!projekte.some((p) => normSchluessel(p.pfad) === normSchluessel(projekt))) throw new DiensteFehler(400, "Das ist kein bekannter Projektordner");
      await verlangeLesbar();
      const bekannt = (await liste()).dienste.some((d) => d.name === name);
      if (!bekannt) throw new DiensteFehler(404, "Diesen Dienst kennt HQ nicht");
      const geaendert = await exklusiv(() => schalteProjekt(projekt, name, aktiv, o.ersatz));
      return { ok: true, geaendert };
    } catch (e) { return fehler(reply, e); }
  });
}
