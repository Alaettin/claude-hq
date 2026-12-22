// Zugriffsschutz. Das Terminal ist voller Rechnerzugriff, deshalb:
// nur Loopback, Zufallstoken als httpOnly-Cookie, Host- und Origin-Prüfung gegen DNS-Rebinding und fremde Seiten,
// Dateizugriff nur unter erlaubten Wurzeln, nur .md und .json, nie .env* oder keykanban.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { drin, erlaubteOrdner, wurzeln } from "./pfade.ts";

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
export const VERBOTEN = [/^\.env/i, /^keykanban$/i];

// Ordner des Betriebssystems und der installierten Programme: nie ein Ort, an dem HQ arbeitet
const systemOrdner = (): string[] => process.platform === "win32"
  ? ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].map((k) => process.env[k]).filter((x): x is string => !!x && path.isAbsolute(x))
  : ["/etc", "/bin", "/sbin", "/usr", "/boot", "/sys", "/proc", "/dev", "/System", "/Library"];

/**
 * Darf dieser Ordner eine Wurzel sein (Projektort, Claude-Ordner)? Liefert den Grund oder null.
 * Gilt für die Eingabe und für den echten Pfad dahinter: eine Verknüpfung auf den Benutzerordner ist der Benutzerordner.
 */
export function ortGesperrt(voll: string, w: ReturnType<typeof wurzeln> = wurzeln()): string | null {
  // Netzpfade und Gerätepfade (\\server\x, \\?\C:\..., \\.\...) vergleicht path.relative nicht mit dem Laufwerk: nie zulassen
  if (/^[\\/]{2}/.test(voll)) return "darf kein Netz- oder Gerätepfad sein";
  // Doppelpunkt hinter dem Laufwerk meint einen alternativen Datenstrom (ordner::$INDEX_ALLOCATION)
  if (process.platform === "win32" && voll.indexOf(":", 2) !== -1) return "darf keinen Doppelpunkt enthalten";
  if (path.parse(voll).root === voll) return "darf kein Laufwerk sein";
  // Der Home-Ordner und alles darüber würde das ganze Benutzerprofil freigeben
  if (drin(w.home, voll)) return "darf nicht der Benutzerordner oder ein Ordner darüber sein";
  if (drin(voll, w.hq)) return "darf nicht im Ordner von Claude HQ liegen";
  if (systemOrdner().some((s) => drin(voll, s))) return "darf kein Systemordner sein";
  if (voll.split(/[\\/]/).some((teil) => VERBOTEN.some((r) => r.test(teil)))) return "ist gesperrt";
  return null;
}

/** Echte Pfade der erlaubten Ordner. Eine Wurzel, deren echter Pfad gesperrt ist (Verknüpfung, manipulierte Einstellung), fällt weg. */
export async function freigegebeneOrdner(w: ReturnType<typeof wurzeln> = wurzeln()): Promise<string[]> {
  const echt = await Promise.all(erlaubteOrdner(w).map((p) => fs.realpath(p).catch(() => path.resolve(p))));
  return echt.filter((p) => ortGesperrt(p, w) === null);
}

export const innerhalb = (kind: string, wurzel: string) => {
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

  const wurzelnEcht = await freigegebeneOrdner(w);
  const claudeJson = await fs.realpath(w.claudeJson).catch(() => path.resolve(w.claudeJson));
  if (echt === claudeJson) {
    if (modus === "schreiben") throw new PfadFehler(403, "~/.claude.json schreibt Claude selbst, HQ nur lesend");
    return echt;
  }
  if (!wurzelnEcht.some((r) => innerhalb(echt, r))) throw new PfadFehler(403, "Pfad liegt außerhalb der erlaubten Ordner");
  return echt;
}
