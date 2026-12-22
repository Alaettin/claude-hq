// Projektkarten: alle Ordner unter Arbeit/Claude plus Codex, mit Git-Stand und Bezug zu Memory und Akte.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ordnerKennung, wurzeln } from "./pfade.ts";
import { leseFrontmatter } from "./frontmatter.ts";
import type { Datei } from "./inventar.ts";
import { archivierteProjekte } from "./archiv-liste.ts";

const ausfuehren = promisify(execFile);

export interface Projekt {
  name: string;
  pfad: string;
  git: { zweig: string; geaendert: number; letzterCommit: string | null; letzterCommitZeit: number | null; voraus: number | null; repo: string | null } | null;
  claudeMd: boolean;
  agentsMd: boolean;
  memory: { datei: string; beschreibung: string } | null;
  akte: string | null;
  geaendert: number;
  // Im Archivordner Arbeit/Claude/_Archiv oder per Merker in HQ archiviert (der Ordner bleibt, wo er ist)
  archiviert: boolean;
}


async function git(pfad: string): Promise<Projekt["git"]> {
  try {
    await fs.stat(path.join(pfad, ".git"));
  } catch {
    return null;
  }
  const lauf = async (...args: string[]) => {
    try {
      return (await ausfuehren("git", ["-C", pfad, ...args], { timeout: 8_000, windowsHide: true })).stdout.trim();
    } catch {
      return null;
    }
  };
  const [zweig, status, log, voraus, remote] = await Promise.all([
    lauf("rev-parse", "--abbrev-ref", "HEAD"),
    lauf("status", "--porcelain"),
    lauf("log", "-1", "--format=%s%x1f%ct"),
    lauf("rev-list", "--count", "@{u}..HEAD"),
    lauf("remote", "get-url", "origin"),
  ]);
  const [betreff, zeit] = log ? log.split("\x1f") : [null, null];
  return {
    zweig: zweig ?? "?",
    geaendert: status ? status.split("\n").filter(Boolean).length : 0,
    letzterCommit: betreff,
    letzterCommitZeit: zeit ? Number(zeit) * 1000 : null,
    voraus: voraus === null ? null : Number(voraus),
    repo: remote ? repoSeite(remote) : null,
  };
}

// Webseite zum Remote: SSH-Form (git@host:pfad) wird https, Zugangsdaten (Token in der URL) fallen weg, ".git" auch.
export function repoSeite(remote: string): string | null {
  const t = remote.trim();
  const ssh = /^(?:ssh:\/\/)?[\w.-]+@([\w.-]+)(?::\d+)?[:/](.+)$/.exec(t);
  let u: URL;
  try {
    u = new URL(ssh ? `https://${ssh[1]}/${ssh[2]}` : t);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const pfad = u.pathname.replace(/\.git$/, "").replace(/\/+$/, "");
  if (!pfad || pfad === "/") return null;
  return `${u.protocol}//${u.host}${pfad}`;
}

// Ordnet eine Memory-Datei (project_*.md) einem Ordner zu. Viele Dateien erwähnen fremde Ordner nebenbei,
// deshalb zählt der stärkste Bezug: Dateiname, dann der volle Repo-Pfad, dann eine bloße Erwähnung.
// Eine bloße Nebenerwähnung (1 Punkt) reicht nicht.
export function memoryFuer<M extends { datei: string; text: string; beschreibung?: string }>(ordnerName: string, memory: M[]): M | null {
  const n = ordnerName.toLowerCase();
  const nameTeil = `project_${n.replace(/[^a-z0-9]+/g, "_")}`;
  const maske = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const e = maske(n);
  // Nur der Repo-Ordner selbst zählt, kein Unterordner darin; "sales" trifft nicht "salesreporting"
  const repoPfad = new RegExp(`claude[\\\\/]${e}(?![\\w\\\\/-])`);
  const erwaehnt = new RegExp(`[\\\\/\`]${e}(?![\\w-])`);
  // In der Beschreibung genau so geschrieben: "sales" ist nicht "Sales Reporting"
  const beschrieben = new RegExp(`(?<![\\w-])${maske(ordnerName)}(?!\\w)`);
  let bestes: M | null = null;
  let punkte = 1;
  for (const m of memory) {
    const t = m.text.toLowerCase();
    let p = 0;
    if (m.datei.toLowerCase().replace(/\.md$/, "") === nameTeil) p += 8;
    if (repoPfad.test(t)) p += 4;
    if (beschrieben.test(m.beschreibung ?? "")) p += 2;
    if (erwaehnt.test(t)) p += 1;
    if (p > punkte) { bestes = m; punkte = p; }
  }
  return bestes;
}

// Akten heißen "<NN> <Name>". Gesucht wird kurz hinter dem Wort "Akte"; Bereichsnamen wie "01 Projekte" zählen nicht.
const BEREICHE = new Set(["Projekte", "Privat", "Arbeit", "Areas", "Ressourcen", "Archiv", "Inbox", "Vorlagen"]);
export function akteAus(text: string): string | null {
  for (const t of text.matchAll(/Akte/g)) {
    const stueck = text.slice(t.index + 4, t.index + 140).split("\n")[0];
    for (const k of stueck.matchAll(/\b(\d{2}) ([\p{L}][\p{L}\d-]*(?: [\p{Lu}\d][\p{L}\d-]*)*)/gu)) {
      if (!BEREICHE.has(k[2])) return `${k[1]} ${k[2]}`;
    }
  }
  return null;
}

const gleicherOrdner = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// Bekannte Projektordner (ohne Git und Stat), auch für Prüfungen "ist das ein Projekt von HQ":
// jeder Unterordner einer Projektwurzel, dazu die einzeln genannten Projektordner. Der erste Fund eines Pfads zählt.
export async function projektOrdner(): Promise<{ name: string; pfad: string }[]> {
  const w = wurzeln();
  const aus: { name: string; pfad: string }[] = [];
  const dazu = (name: string, pfad: string) => { if (!aus.some((o) => gleicherOrdner(o.pfad, pfad))) aus.push({ name, pfad }); };
  for (const basis of w.projektwurzeln) {
    let eintraege: import("node:fs").Dirent[] = [];
    try { eintraege = await fs.readdir(basis, { withFileTypes: true }); } catch {}
    for (const e of eintraege) {
      const pfad = path.join(basis, e.name);
      // Der Ordner für freie Chats und der Archivordner sind keine Projekte
      if (e.isDirectory() && !e.name.startsWith(".") && e.name !== w.archivOrdner && !gleicherOrdner(pfad, w.frei)) dazu(e.name, pfad);
    }
  }
  for (const pfad of w.einzelprojekte) dazu(path.basename(pfad), pfad);
  return aus;
}

// Ordner im Archivordner einer Projektwurzel (Vorgabe Arbeit/Claude/_Archiv): gelten als archivierte Projekte und werden nicht verschoben.
export async function archivOrdner(): Promise<{ name: string; pfad: string }[]> {
  const w = wurzeln();
  const aus: { name: string; pfad: string }[] = [];
  for (const wurzel of w.projektwurzeln) {
    const basis = path.join(wurzel, w.archivOrdner);
    try {
      for (const e of await fs.readdir(basis, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith(".")) aus.push({ name: e.name, pfad: path.join(basis, e.name) });
    } catch {}
  }
  return aus;
}

// Memory-Dateien, aus denen memoryFuer die Zuordnung zu einem Projekt bestimmt
export async function projektMemory(inventar: Pick<Datei, "gruppe" | "name" | "pfad">[]) {
  return Promise.all(
    inventar.filter((d) => d.gruppe === "memory" && d.name.startsWith("project_")).map(async (d) => {
      const text = await fs.readFile(d.pfad, "utf8").catch(() => "");
      return { datei: d.name, pfad: d.pfad, text, beschreibung: leseFrontmatter(text).felder.description ?? "" };
    })
  );
}

export async function projekte(inventar: Datei[]): Promise<Projekt[]> {
  const w = wurzeln();
  const [aktiv, imArchiv, gemerkt, memoryDateien] = await Promise.all([projektOrdner(), archivOrdner(), archivierteProjekte(), projektMemory(inventar)]);
  // Gleicher Name im Archivordner und aktiv: die aktive Karte gewinnt
  const namen = new Set(aktiv.map((o) => o.name));
  const ordner = [
    ...aktiv.map((o) => ({ ...o, archiviert: gemerkt.has(o.name) })),
    ...imArchiv.filter((o) => !namen.has(o.name)).map((o) => ({ ...o, archiviert: true })),
  ];

  const liste = await Promise.all(ordner.map(async (o): Promise<Projekt | null> => {
    let st;
    try { st = await fs.stat(o.pfad); } catch { return null; }
    const rel = ordnerKennung(o.pfad, w);
    const m = memoryFuer(o.name, memoryDateien);
    const akte = m ? akteAus(m.text) : null;
    return {
      name: o.name,
      pfad: o.pfad,
      git: await git(o.pfad),
      claudeMd: inventar.some((d) => d.gruppe === "projekte" && d.art === "CLAUDE.md" && d.projekt === rel),
      agentsMd: inventar.some((d) => d.gruppe === "projekte" && d.art === "AGENTS.md" && d.projekt === rel),
      memory: m ? { datei: m.datei, beschreibung: m.beschreibung } : null,
      akte,
      geaendert: st.mtimeMs,
      archiviert: o.archiviert,
    };
  }));
  return liste.filter((p): p is Projekt => !!p).sort((a, b) => (b.git?.letzterCommitZeit ?? b.geaendert) - (a.git?.letzterCommitZeit ?? a.geaendert));
}
