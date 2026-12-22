// Zugriffsschutz. Das Terminal ist voller Rechnerzugriff, deshalb:
// nur Loopback, Zufallstoken als httpOnly-Cookie, Host- und Origin-Prüfung gegen DNS-Rebinding und fremde Seiten,
// Dateizugriff nur unter erlaubten Wurzeln, nur .md und .json, nie .env* oder keykanban.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "./pfade.ts";

export const COOKIE = "hq";

export const neuesToken = () => crypto.randomBytes(32).toString("hex");

// Bleibt über Neustarts gleich, damit offene Tabs angemeldet bleiben. Liegt nur für den Benutzer lesbar in ~/.claude-hq.
export async function bleibendesToken(): Promise<string> {
  const datei = path.join(wurzeln().hq, "schluessel");
  try {
    const t = (await fs.readFile(datei, "utf8")).trim();
    if (/^[0-9a-f]{64}$/.test(t)) return t;
  } catch {}
  const t = neuesToken();
  await fs.mkdir(wurzeln().hq, { recursive: true });
  await fs.writeFile(datei, t + "\n", { mode: 0o600 });
  return t;
}

export function tokenStimmt(erwartet: string, gegeben: string | undefined) {
  if (!gegeben) return false;
  const a = Buffer.from(erwartet);
  const b = Buffer.from(gegeben);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function leseCookie(kopf: string | undefined, name = COOKIE) {
  for (const teil of (kopf ?? "").split(";")) {
    const [k, ...v] = teil.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export const cookieSetzen = (token: string, nurHttps = false) =>
  `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 30}${nurHttps ? "; Secure" : ""}`;

// Fernzugriff über `tailscale serve`: genau ein Name im eigenen Tailnet, sonst nichts. HQ lauscht weiter nur auf 127.0.0.1.
export const fernHostAus = (x: unknown): string | null =>
  typeof x === "string" && /^[a-z0-9-]{1,63}\.[a-z0-9-]{1,63}\.ts\.net$/i.test(x) ? x.toLowerCase() : null;
export const istFern = (host: string | undefined, fern: string | null) => !!fern && host?.toLowerCase() === fern;

// Erlaubte Hosts: der Server selbst und der Vite-Entwicklungsserver davor.
export function erlaubteHosts(ports: number[]) {
  return new Set(ports.flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
}
export function hostErlaubt(host: string | undefined, erlaubt: Set<string>) {
  return !!host && erlaubt.has(host.toLowerCase());
}
// Fehlt Origin (direkter Aufruf, gleiche Seite bei GET), ist das in Ordnung; ist er da, muss er passen.
export function originErlaubt(origin: string | undefined, erlaubt: Set<string>) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && erlaubt.has(u.host.toLowerCase());
  } catch {
    return false;
  }
}

export class PfadFehler extends Error {
  constructor(public status: 400 | 403 | 404, nachricht: string) { super(nachricht); }
}

const ENDUNGEN = new Set([".md", ".json"]);
const VERBOTEN = [/^\.env/i, /^keykanban$/i];

const innerhalb = (kind: string, wurzel: string) => {
  const r = path.relative(wurzel, kind);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

// Liefert den echten Pfad (Symlinks aufgelöst) oder wirft PfadFehler.
// Neue Dateien (schreiben) dürfen fehlen, ihr Ordner muss existieren.
export async function pruefePfad(roh: string, modus: "lesen" | "schreiben"): Promise<string> {
  if (typeof roh !== "string" || !roh || roh.includes("\0")) throw new PfadFehler(400, "Pfad fehlt");
  if (!path.isAbsolute(roh)) throw new PfadFehler(400, "Pfad muss absolut sein");
  const w = wurzeln();
  const aufgeloest = path.resolve(roh);
  if (!ENDUNGEN.has(path.extname(aufgeloest).toLowerCase())) throw new PfadFehler(403, "Nur .md und .json");

  let echt: string;
  try {
    echt = await fs.realpath(aufgeloest);
  } catch {
    if (modus === "lesen") throw new PfadFehler(404, "Datei nicht gefunden");
    try {
      echt = path.join(await fs.realpath(path.dirname(aufgeloest)), path.basename(aufgeloest));
    } catch {
      throw new PfadFehler(404, "Ordner nicht gefunden");
    }
  }

  for (const teil of [...aufgeloest.split(path.sep), ...echt.split(path.sep)]) {
    if (VERBOTEN.some((r) => r.test(teil))) throw new PfadFehler(403, "Dieser Pfad ist gesperrt");
  }

  const wurzelnEcht = await Promise.all([w.claude, w.arbeit].map((p) => fs.realpath(p).catch(() => path.resolve(p))));
  const claudeJson = await fs.realpath(w.claudeJson).catch(() => path.resolve(w.claudeJson));
  if (echt === claudeJson) {
    if (modus === "schreiben") throw new PfadFehler(403, "~/.claude.json schreibt Claude selbst, HQ nur lesend");
    return echt;
  }
  if (!wurzelnEcht.some((r) => innerhalb(echt, r))) throw new PfadFehler(403, "Pfad liegt außerhalb der erlaubten Ordner");
  return echt;
}
