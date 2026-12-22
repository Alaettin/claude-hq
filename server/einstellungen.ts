// Einstellungen von Claude HQ: welches Modell Chat, Terminal und Optimierung als Kopf nehmen.
// Ablage: einstellungen.json im HQ-Ordner. Lesen verzeiht alles (je Feld die Vorgabe), Schreiben ist streng.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { wurzeln } from "./pfade.ts";
import { fernHostAus } from "./sicherheit.ts";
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

async function leseRoh(): Promise<Record<string, unknown>> {
  try {
    const roh: unknown = JSON.parse((await fs.readFile(datei(), "utf8")).replace(/^\uFEFF/, ""));
    return istObjekt(roh) ? roh : {};
  } catch { return {}; }
}

export async function leseEinstellungen(): Promise<Einstellungen> {
  return ausRoh(await leseRoh());
}

/** Name für den Fernzugriff über Tailscale (`fernHost`). Nur von Hand in der Datei setzbar, keine Route schreibt ihn; gilt ab dem nächsten Start. */
export async function leseFernHost(): Promise<string | null> {
  return fernHostAus((await leseRoh()).fernHost);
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
    const aktuell = ausRoh(roh);
    // Der Fernzugriff steht in derselben Datei und bleibt unberührt
    const fernHost = fernHostAus(roh.fernHost);
    const ergebnis: Einstellungen = { modelle: { ...aktuell.modelle, ...neu } };
    const ziel = datei();
    await fs.mkdir(path.dirname(ziel), { recursive: true });
    const tmp = `${ziel}.hq-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify({ ...ergebnis, ...(fernHost ? { fernHost } : {}) }, null, 2) + "\n", "utf8");
      await mitWiederholung(() => fs.rename(tmp, ziel));
    } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
    return ergebnis;
  });
  sperre = lauf.catch(() => {});
  return await lauf;
}

export async function einstellungenRouten(app: FastifyInstance) {
  const fehler = (reply: FastifyReply, e: unknown) =>
    e instanceof EinstellungFehler ? reply.code(400).send({ fehler: e.message }) : reply.code(500).send({ fehler: (e as Error)?.message ?? "Unbekannter Fehler" });
  app.get("/api/einstellungen", async () => leseEinstellungen());
  app.put("/api/einstellungen", async (req, reply) => {
    try { return await schreibeEinstellungen(req.body ?? {}); } catch (e) { return fehler(reply, e); }
  });
}
