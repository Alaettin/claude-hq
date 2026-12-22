// Einstellungen von Claude HQ: welches Modell Chat, Terminal und Optimierung als Kopf nehmen, und wo HQ seine Ordner sucht.
// Ablage: einstellungen.json im HQ-Ordner. Lesen verzeiht alles (je Feld die Vorgabe), Schreiben ist streng.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { PFAD_FELDER, PFAD_LISTEN, setzePfade, wurzeln, wurzelnAus, type PfadVorgaben } from "./pfade.ts";
import { fernHostAus, ortGesperrt } from "./sicherheit.ts";
import { mitWiederholung } from "./archiv.ts";
import { CHAT_MODELLE } from "../web/src/terminal/chat-typen.ts";
import type { ChatModell } from "../web/src/terminal/chat-typen.ts";

export const EINSTELLUNG_SCHLUESSEL = ["chat", "terminal", "optimieren"] as const;
export type EinstellungSchluessel = (typeof EINSTELLUNG_SCHLUESSEL)[number];
export interface Einstellungen { modelle: Record<EinstellungSchluessel, ChatModell> }

export class EinstellungFehler extends Error {}

const VORGABE: ChatModell = "fable";
const istModell = (x: unknown): x is ChatModell => (CHAT_MODELLE as readonly string[]).includes(x as string);
const istObjekt = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const datei = () => path.join(wurzeln().hq, "einstellungen.json");

function ausRoh(roh: unknown): Einstellungen {
  const m = istObjekt(roh) && istObjekt(roh.modelle) ? roh.modelle : {};
  const wert = (k: EinstellungSchluessel) => (istModell(m[k]) ? m[k] : VORGABE);
  return { modelle: { chat: wert("chat"), terminal: wert("terminal"), optimieren: wert("optimieren") } };
}

// Rohinhalt der Datei; alles, was kein JSON-Objekt ist, gilt als leer
async function leseRoh(): Promise<Record<string, unknown>> {
  try {
    const j: unknown = JSON.parse((await fs.readFile(datei(), "utf8")).replace(/^\uFEFF/, ""));
    return istObjekt(j) ? j : {};
  } catch { return {}; }
}

export async function leseEinstellungen(): Promise<Einstellungen> {
  return ausRoh(await leseRoh());
}

/** Name für den Fernzugriff über Tailscale (`fernHost`). Nur von Hand in der Datei setzbar, keine Route schreibt ihn; gilt ab dem nächsten Start. */
export async function leseFernHost(): Promise<string | null> {
  return fernHostAus((await leseRoh()).fernHost);
}

async function schreibeRoh(inhalt: Record<string, unknown>) {
  const ziel = datei();
  await fs.mkdir(path.dirname(ziel), { recursive: true });
  const tmp = `${ziel}.hq-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(inhalt, null, 2) + "\n", "utf8");
    await mitWiederholung(() => fs.rename(tmp, ziel));
  } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
}

// Schreibzugriffe laufen im Prozess hintereinander; ein Fehler blockiert die Kette nicht
let sperre: Promise<unknown> = Promise.resolve();

export async function schreibeEinstellungen(teil: unknown): Promise<Einstellungen> {
  // Prüfen vor dem Einreihen, damit eine ungültige Eingabe nichts anfasst
  if (!istObjekt(teil) || Object.keys(teil).some((k) => k !== "modelle")) throw new EinstellungFehler("Nur der Schlüssel „modelle“ ist erlaubt");
  const m = teil.modelle;
  if (!istObjekt(m)) throw new EinstellungFehler("„modelle“ muss ein Objekt sein");
  const neu: Partial<Record<EinstellungSchluessel, ChatModell>> = {};
  for (const [k, v] of Object.entries(m)) {
    if (!(EINSTELLUNG_SCHLUESSEL as readonly string[]).includes(k)) throw new EinstellungFehler(`Unbekannte Einstellung „${k}“, erlaubt sind ${EINSTELLUNG_SCHLUESSEL.join(", ")}`);
    if (!istModell(v)) throw new EinstellungFehler(`Ungültiges Modell für „${k}“, erlaubt sind ${CHAT_MODELLE.join(", ")}`);
    neu[k as EinstellungSchluessel] = v;
  }
  const lauf = sperre.then(async () => {
    const roh = await leseRoh();
    const ergebnis: Einstellungen = { modelle: { ...ausRoh(roh).modelle, ...neu } };
    // Pfade und Fernzugriff stehen in derselben Datei und bleiben unberührt
    const pfade = pfadeAusRoh(roh.pfade);
    const fernHost = fernHostAus(roh.fernHost);
    await schreibeRoh({ ...ergebnis, ...(Object.keys(pfade).length ? { pfade } : {}), ...(fernHost ? { fernHost } : {}) });
    return ergebnis;
  });
  sperre = lauf.catch(() => {});
  return await lauf;
}

// ---------- Pfade ----------

export type PfadFeld = (typeof PFAD_FELDER)[number];
export type PfadListe = (typeof PFAD_LISTEN)[number];
export const PFAD_LISTE_MAX = 20;

export interface PfadZeile { wert: string; vorgabe: string; eigen: boolean; vorhanden: boolean }
export interface PfadListenZeile { werte: { pfad: string; vorhanden: boolean }[]; vorgabe: string[]; eigen: boolean }
export interface TextZeile { wert: string; vorgabe: string; eigen: boolean }
export interface PfadAntwort {
  felder: Record<PfadFeld, PfadZeile>;
  listen: Record<PfadListe, PfadListenZeile>;
  archivOrdner: TextZeile;
  outline: TextZeile;
  // Abgeleitet oder fest, nur zur Anzeige
  fest: { name: string; pfad: string; vorhanden: boolean }[];
}

const gibtEs = (p: string) => fs.stat(p).then(() => true, () => false);

// Prüfung ohne Dateisystem: gilt beim Lesen der Datei und beim Schreiben. Liefert den Grund oder null.
function strukturFehler(p: unknown): string | null {
  if (typeof p !== "string" || !p.trim() || p.length > 500 || p.includes("\0")) return "ist kein Pfad";
  if (!path.isAbsolute(p)) return "muss ein absoluter Pfad sein";
  return ortGesperrt(path.resolve(p));
}

// Mit Dateisystem: Führt der Ordner über eine Verknüpfung (Junction, Symlink) an einen gesperrten Ort? Fehlt er, entscheidet die Eingabe.
async function echtGesperrt(voll: string): Promise<string | null> {
  const echt = await fs.realpath(voll).catch(() => null);
  return echt === null ? null : ortGesperrt(echt);
}

const ARCHIV_NAME = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,39}$/;
function outlineAus(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 300) return null;
  try {
    const u = new URL(x.trim());
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch { return null; }
}

// Lesen verzeiht: jedes Feld für sich, Ungültiges fällt weg und es gilt die Vorgabe
function pfadeAusRoh(roh: unknown): PfadVorgaben {
  if (!istObjekt(roh)) return {};
  const aus: PfadVorgaben = {};
  for (const k of PFAD_FELDER) if (strukturFehler(roh[k]) === null) aus[k] = path.resolve(roh[k] as string);
  for (const k of PFAD_LISTEN) {
    const v = roh[k];
    if (Array.isArray(v) && v.length <= PFAD_LISTE_MAX) aus[k] = [...new Set(v.filter((p) => strukturFehler(p) === null).map((p) => path.resolve(p as string)))];
  }
  if (typeof roh.archivOrdner === "string" && ARCHIV_NAME.test(roh.archivOrdner) && !/[ .]$/.test(roh.archivOrdner)) aus.archivOrdner = roh.archivOrdner;
  const o = outlineAus(roh.outline);
  if (o) aus.outline = o;
  return aus;
}

export async function lesePfade(): Promise<PfadVorgaben> {
  const aus = pfadeAusRoh((await leseRoh()).pfade);
  // Auch der echte Pfad muss bestehen: eine Verknüpfung auf den Benutzerordner fällt beim Lesen weg
  for (const k of PFAD_FELDER) if (aus[k] !== undefined && await echtGesperrt(aus[k]!)) delete aus[k];
  for (const k of PFAD_LISTEN) {
    const v = aus[k];
    if (!v) continue;
    const gut: string[] = [];
    for (const p of v) if (!(await echtGesperrt(p))) gut.push(p);
    aus[k] = gut;
  }
  return aus;
}

/** Beim Start: gespeicherte Pfade laden und wirksam machen */
export async function ladePfade(): Promise<void> {
  setzePfade(await lesePfade());
}

const NAMEN: Record<PfadFeld | PfadListe, string> = {
  claude: "Claude-Ordner", memory: "Memory-Ordner", skills: "Skills-Ordner", plaene: "Ordner für Pläne", arbeit: "Arbeitsordner",
  frei: "Ordner für freie Chats", startordner: "Startordner", projektwurzeln: "Projektwurzeln", einzelprojekte: "Einzelne Projektordner",
};

async function pruefeOrdner(name: string, p: unknown, mussBestehen: boolean): Promise<string> {
  const grund = strukturFehler(p);
  if (grund) throw new EinstellungFehler(`${name}: ${typeof p === "string" && p ? p : "die Eingabe"} ${grund}`);
  const voll = path.resolve(p as string);
  // Der Ordner für freie Chats entsteht beim ersten Chat, dort muss nur der Ordner darüber bestehen
  const st = await fs.stat(mussBestehen ? voll : path.dirname(voll)).catch(() => null);
  if (!st?.isDirectory()) throw new EinstellungFehler(`${name}: ${mussBestehen ? voll : path.dirname(voll)} gibt es nicht oder ist kein Ordner`);
  const echt = await echtGesperrt(voll);
  if (echt) throw new EinstellungFehler(`${name}: ${voll} führt über eine Verknüpfung an einen Ort, der ${echt.replace(/^darf /, "").replace(/^ist /, "")}`.replace(/Ort, der (kein|nicht|keinen)/, "Ort, der $1") + " (gesperrt)");
  return voll;
}

export async function pfadAntwort(): Promise<PfadAntwort> {
  const eigen = await lesePfade();
  const w = wurzelnAus(eigen);
  const ohne = (k: keyof PfadVorgaben) => { const v = { ...eigen }; delete v[k]; return wurzelnAus(v); };
  const felder = {} as PfadAntwort["felder"];
  for (const k of PFAD_FELDER) felder[k] = { wert: w[k], vorgabe: ohne(k)[k], eigen: eigen[k] !== undefined, vorhanden: await gibtEs(w[k]) };
  const listen = {} as PfadAntwort["listen"];
  for (const k of PFAD_LISTEN) {
    listen[k] = { werte: await Promise.all(w[k].map(async (pfad) => ({ pfad, vorhanden: await gibtEs(pfad) }))), vorgabe: ohne(k)[k], eigen: eigen[k] !== undefined };
  }
  const fest: [string, string][] = [
    ["Globale Regeln (CLAUDE.md)", path.join(w.claude, "CLAUDE.md")],
    ["Memory-Index (MEMORY.md)", path.join(w.memory, "MEMORY.md")],
    ["Einstellungen von Claude Code", path.join(w.claude, "settings.json")],
    ["Rollen (agents)", path.join(w.claude, "agents")],
    ["Transkripte der Sitzungen", w.transkripte],
    ["Register laufender Sitzungen", w.sitzungsRegister],
    ["MCP und Zustand (.claude.json)", w.claudeJson],
    ["Ordner von Claude HQ", w.hq],
  ];
  return {
    felder, listen,
    archivOrdner: { wert: w.archivOrdner, vorgabe: ohne("archivOrdner").archivOrdner, eigen: eigen.archivOrdner !== undefined },
    outline: { wert: w.outline, vorgabe: ohne("outline").outline, eigen: eigen.outline !== undefined },
    fest: await Promise.all(fest.map(async ([name, pfad]) => ({ name, pfad, vorhanden: await gibtEs(pfad) }))),
  };
}

/** Setzt einzelne Pfade; null stellt die Vorgabe wieder her. Alles wird geprüft, bevor etwas geschrieben wird. */
export async function schreibePfade(teil: unknown): Promise<PfadAntwort> {
  if (!istObjekt(teil) || Object.keys(teil).some((k) => k !== "pfade") || !istObjekt(teil.pfade)) throw new EinstellungFehler("Erwartet wird ein Objekt „pfade“");
  const eingabe = teil.pfade;
  const erlaubt = new Set<string>([...PFAD_FELDER, ...PFAD_LISTEN, "archivOrdner", "outline"]);
  for (const k of Object.keys(eingabe)) if (!erlaubt.has(k)) throw new EinstellungFehler(`Unbekannter Pfad „${k}“`);

  const neu: PfadVorgaben = {};
  const weg = new Set<keyof PfadVorgaben>();
  for (const k of PFAD_FELDER) {
    if (!Object.hasOwn(eingabe, k)) continue;
    if (eingabe[k] === null) weg.add(k); else neu[k] = await pruefeOrdner(NAMEN[k], eingabe[k], k !== "frei");
  }
  for (const k of PFAD_LISTEN) {
    if (!Object.hasOwn(eingabe, k)) continue;
    const v = eingabe[k];
    if (v === null) { weg.add(k); continue; }
    if (!Array.isArray(v) || v.length > PFAD_LISTE_MAX) throw new EinstellungFehler(`${NAMEN[k]}: erwartet wird eine Liste mit höchstens ${PFAD_LISTE_MAX} Ordnern`);
    const liste: string[] = [];
    for (const p of v) { const voll = await pruefeOrdner(NAMEN[k], p, true); if (!liste.some((x) => x.toLowerCase() === voll.toLowerCase())) liste.push(voll); }
    neu[k] = liste;
  }
  if (Object.hasOwn(eingabe, "archivOrdner")) {
    const v = eingabe.archivOrdner;
    if (v === null) weg.add("archivOrdner");
    else if (typeof v !== "string" || !ARCHIV_NAME.test(v) || /[ .]$/.test(v)) throw new EinstellungFehler("Name des Archivordners: nur Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich und Unterstrich, höchstens 40 Zeichen");
    else neu.archivOrdner = v;
  }
  if (Object.hasOwn(eingabe, "outline")) {
    const v = eingabe.outline;
    if (v === null) weg.add("outline");
    else { const o = outlineAus(v); if (!o) throw new EinstellungFehler("Outline-Adresse: erwartet wird eine https-Adresse ohne Zugangsdaten und ohne Abfrage"); neu.outline = o; }
  }

  const lauf = sperre.then(async () => {
    const roh = await leseRoh();
    const pfade: PfadVorgaben = { ...pfadeAusRoh(roh.pfade), ...neu };
    for (const k of weg) delete pfade[k];
    const rest: Record<string, unknown> = { ...roh, modelle: ausRoh(roh).modelle };
    delete rest.pfade;
    await schreibeRoh(Object.keys(pfade).length ? { ...rest, pfade } : rest);
    setzePfade(pfade);
  });
  sperre = lauf.catch(() => {});
  await lauf;
  return pfadAntwort();
}

export async function einstellungenRouten(app: FastifyInstance, o: { nachAenderung?: () => void } = {}) {
  const fehler = (reply: FastifyReply, e: unknown) =>
    e instanceof EinstellungFehler ? reply.code(400).send({ fehler: e.message }) : reply.code(500).send({ fehler: (e as Error)?.message ?? "Unbekannter Fehler" });
  app.get("/api/einstellungen", async () => leseEinstellungen());
  app.put("/api/einstellungen", async (req, reply) => {
    try { return await schreibeEinstellungen(req.body ?? {}); } catch (e) { return fehler(reply, e); }
  });
  app.get("/api/einstellungen/pfade", async (_req, reply) => {
    try { return await pfadAntwort(); } catch (e) { return fehler(reply, e); }
  });
  app.put("/api/einstellungen/pfade", async (req, reply) => {
    try {
      const r = await schreibePfade(req.body ?? {});
      // Projekte, Dateien und Befunde hängen an den Pfaden: der Gesamtstand wird neu eingelesen
      o.nachAenderung?.();
      return r;
    } catch (e) { return fehler(reply, e); }
  });
}
