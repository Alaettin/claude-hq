// Diktat: eine Aufnahme aus dem Browser wird auf diesem Rechner in Text umgewandelt (ffmpeg, dann whisper.cpp), nichts verlässt ihn.
// whisper-cli startet je Aufnahme und gibt den Grafikspeicher danach frei. Einrichten: npm run diktat:einrichten
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { wurzeln } from "./pfade.ts";
import { DIKTAT_MAX_S, type DiktatStand } from "../web/src/terminal/diktat-typen.ts";

export interface Lauf { datei: string; args: string[]; signal: AbortSignal; zeitlimitMs: number }
/** Startet ein Programm und liefert seinen Exitcode; wirft bei Abbruch, Zeitlimit und Startfehler */
export type Starter = (l: Lauf) => Promise<number>;
/** Ersatz für Tests: Programmstart und die Pfade der Programme und Modelle */
export interface DiktatErsatz { starte?: Starter; teile?: () => DiktatTeile; temp?: string }
export interface DiktatTeile { ffmpeg: string | null; whisper: string; modell: string; stille: string }

/** Eigener Ordner statt %TEMP%: dort dürfen auch andere Programme schreiben, und nur diesen kann HQ gefahrlos leeren */
const tempOrdner = () => path.join(wurzeln().hq, "diktat-temp");
/** So viele Aufnahmen dürfen zugleich offen sein, jede hält bis zu 8 MB im Speicher */
const OFFEN_MAX = 4;
const FFMPEG_LIMIT_MS = 60_000;
const WHISPER_LIMIT_MS = 10 * 60_000;
const ERLAUBTE_ENV = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"];

export class DiktatFehler extends Error {
  constructor(public status: number, nachricht: string) { super(nachricht); }
}

/** Format für ffmpeg aus den ersten Bytes; der Content-Type vom Browser zählt nicht */
export function audioFormat(b: Buffer): "matroska" | "ogg" | "mov" | null {
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x1a45dfa3) return "matroska";
  if (b.toString("latin1", 0, 4) === "OggS") return "ogg";
  if (b.toString("latin1", 4, 8) === "ftyp") return "mov";
  return null;
}

function imPfad(name: string): string | null {
  for (const o of (process.env.PATH ?? "").split(path.delimiter)) {
    if (path.isAbsolute(o) && existsSync(path.join(o, name))) return path.join(o, name);
  }
  return null;
}

function echteTeile(): DiktatTeile {
  const o = path.join(wurzeln().hq, "whisper");
  return {
    ffmpeg: imPfad(process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"),
    whisper: path.join(o, "programm", "Release", "whisper-cli.exe"),
    modell: path.join(o, "modell.bin"),
    stille: path.join(o, "stille.bin"),
  };
}

export function diktatStand(t: DiktatTeile): DiktatStand {
  if (![t.whisper, t.modell, t.stille].every((p) => existsSync(p))) return { bereit: false, grund: "Das Diktat ist noch nicht eingerichtet. Am PC im HQ-Ordner einmal „npm run diktat:einrichten“ ausführen." };
  if (!t.ffmpeg) return { bereit: false, grund: "Am PC fehlt ffmpeg, ohne das geht das Diktat nicht." };
  return { bereit: true, grund: null };
}

export const starteEcht: Starter = ({ datei, args, signal, zeitlimitMs }) => new Promise((ok, nein) => {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ERLAUBTE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
  const grenze = AbortSignal.timeout(zeitlimitMs);
  // Bei Abbruch erst nach dem Ende des Prozesses melden: vorher hält er seine Dateien noch fest
  let fehler: Error | null = null;
  const kind = spawn(datei, args, { env, stdio: "ignore", windowsHide: true, signal: AbortSignal.any([signal, grenze]) });
  kind.on("error", (e) => { fehler = e; if (kind.pid === undefined) nein(e); });
  kind.on("close", (code) => {
    if (grenze.aborted) nein(new DiktatFehler(504, "Die Umwandlung hat zu lange gedauert"));
    else if (fehler) nein(fehler);
    else ok(code ?? -1);
  });
});

export async function wandleUm(audio: Buffer, t: DiktatTeile, signal: AbortSignal, starte: Starter = starteEcht, temp = tempOrdner()): Promise<string> {
  const format = audioFormat(audio);
  if (!format) throw new DiktatFehler(415, "Dieses Audioformat kennt das Diktat nicht");
  await fs.mkdir(temp, { recursive: true });
  const ordner = await fs.mkdtemp(path.join(temp, "lauf-"));
  try {
    const roh = path.join(ordner, "aufnahme");
    const wav = path.join(ordner, "aufnahme.wav");
    const text = path.join(ordner, "text");
    await fs.writeFile(roh, audio);
    // Format und Protokoll fest: eine untergeschobene Datei kann ffmpeg weder raten noch etwas nachladen lassen
    const f = await starte({
      datei: t.ffmpeg!, signal, zeitlimitMs: FFMPEG_LIMIT_MS,
      args: ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", "-codec_whitelist", "opus,aac", "-f", format, "-i", roh,
        "-map", "0:a:0", "-t", String(DIKTAT_MAX_S), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", wav],
    });
    if (f !== 0) throw new DiktatFehler(422, "Die Aufnahme ließ sich nicht lesen");
    // Stille-Erkennung, sonst erfindet Whisper zu Stille ganze Sätze. Ergebnis über eine Datei: die Konsole verfälscht Umlaute
    const args = ["-m", t.modell, "-f", wav, "-l", "de", "-nt", "-np", "-sns", "--vad", "-vm", t.stille, "-otxt", "-of", text];
    let w = await starte({ datei: t.whisper, args, signal, zeitlimitMs: WHISPER_LIMIT_MS });
    // Grafikspeicher voll (Blender, ComfyUI): einmal auf der CPU, langsamer, aber es kommt an
    if (w !== 0) w = await starte({ datei: t.whisper, args: [...args, "-ng"], signal, zeitlimitMs: WHISPER_LIMIT_MS });
    if (w !== 0) throw new DiktatFehler(500, "Whisper ist abgebrochen");
    const roher = await fs.readFile(`${text}.txt`, "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return ""; throw e; });
    return roher.replace(/\s+/g, " ").trim();
  } finally { await fs.rm(ordner, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

export async function diktatRouten(app: FastifyInstance, o: { ersatz?: DiktatErsatz } = {}) {
  const teile = o.ersatz?.teile ?? echteTeile;
  // Immer nur eine Umwandlung: zwei Modelle zugleich passen nicht sicher in den Grafikspeicher
  let schlange: Promise<unknown> = Promise.resolve();
  let offen = 0;
  // Reste eines harten Endes (Fenster geschlossen) löschen. Erst wenn der Port wirklich uns gehört, sonst träfe es eine laufende Instanz
  app.addHook("onListen", async () => {
    schlange = fs.rm(o.ersatz?.temp ?? tempOrdner(), { recursive: true, force: true, maxRetries: 5 }).catch((e) => console.error("Diktat-Reste nicht gelöscht:", (e as Error).message));
    await schlange;
  });

  app.addContentTypeParser(/^audio\/(webm|ogg|mp4)(;|$)/, { parseAs: "buffer" }, (_req, body, fertig) => fertig(null, body));
  app.get("/api/diktat", async (): Promise<DiktatStand> => diktatStand(teile()));
  app.post("/api/diktat", async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) return reply.code(415).send({ fehler: "Dieses Audioformat kennt das Diktat nicht" });
    const audio = req.body;
    const t = teile();
    const stand = diktatStand(t);
    if (!stand.bereit) return reply.code(503).send({ fehler: stand.grund });
    if (offen >= OFFEN_MAX) return reply.code(429).send({ fehler: "Es warten schon mehrere Aufnahmen" });
    offen++;
    const abbruch = new AbortController();
    reply.raw.on("close", () => { if (!reply.raw.writableFinished) abbruch.abort(); });
    const lauf = schlange.then(() => { abbruch.signal.throwIfAborted(); return wandleUm(audio, t, abbruch.signal, o.ersatz?.starte, o.ersatz?.temp); });
    schlange = lauf.catch(() => {});
    try { return { text: await lauf }; } catch (e) {
      if (e instanceof DiktatFehler) return reply.code(e.status).send({ fehler: e.message });
      if (!abbruch.signal.aborted) console.error("Diktat fehlgeschlagen:", (e as Error)?.message ?? e);
      return reply.code(500).send({ fehler: "Das Diktat ist fehlgeschlagen" });
    } finally { offen--; }
  });
}
