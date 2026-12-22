// Findet alle Dateien, mit denen Claude arbeitet, und ordnet sie in Gruppen.
import fs from "node:fs/promises";
import path from "node:path";
import { ordnerKennung, wurzeln, tokens } from "./pfade.ts";
import { leseFrontmatter } from "./frontmatter.ts";
import { VERBOTEN } from "./sicherheit.ts";
import type { SkillZustand } from "../web/src/archiv-typen.ts";

export type Gruppe = "global" | "team" | "memory" | "projekte" | "skills" | "plaene";

export interface Datei {
  pfad: string;
  name: string;
  gruppe: Gruppe;
  art: string;
  projekt?: string;
  groesse: number;
  tokens: number;
  geaendert: number;
  beschreibung?: string;
  memoryTyp?: string;
  imIndex?: boolean;
  nurLesen: boolean;
  laedtBeiStart: boolean;
  // Archiviert: bei Skills Zustand "off" in skillOverrides. Archivierte Memory-Dateien, Agents und Pläne liegen in
  // Unterordnern und stehen gar nicht im Inventar.
  archiviert: boolean;
  skillZustand?: SkillZustand;
}

const UEBERSPRINGEN = new Set(["node_modules", ".git", "dist", "build", ".next", ".expo", "android", "ios", ".venv", "venv", "__pycache__", "target", "coverage", ".turbo", ".cache"]);
const PROJEKT_DATEIEN = new Set(["CLAUDE.md", "AGENTS.md", "CLAUDE.local.md"]);

async function lies(pfad: string) {
  try { return await fs.readFile(pfad, "utf8"); } catch { return null; }
}
async function stat(pfad: string) {
  try { return await fs.stat(pfad); } catch { return null; }
}

async function datei(pfad: string, teil: Omit<Datei, "pfad" | "name" | "groesse" | "tokens" | "geaendert" | "archiviert"> & { archiviert?: boolean }, text?: string | null): Promise<Datei | null> {
  const st = await stat(pfad);
  if (!st?.isFile()) return null;
  const inhalt = text ?? (await lies(pfad)) ?? "";
  return { pfad, name: path.basename(pfad), groesse: st.size, tokens: tokens(inhalt.length), geaendert: st.mtimeMs, archiviert: false, ...teil };
}

const ZUSTAENDE = new Set<string>(["on", "name-only", "user-invocable-only", "off"]);
// skillOverrides aus settings.json und settings.local.json; die lokale Datei hat Vorrang
export async function skillOverrides(claudeOrdner: string): Promise<{ user: Record<string, string>; lokal: Record<string, string> }> {
  const aus = async (n: string) => {
    try {
      const j = JSON.parse(((await lies(path.join(claudeOrdner, n))) ?? "").replace(/^\uFEFF/, "")) as { skillOverrides?: unknown };
      const o = j?.skillOverrides;
      if (!o || typeof o !== "object" || Array.isArray(o)) return {};
      return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch { return {}; }
  };
  const [user, lokal] = await Promise.all([aus("settings.json"), aus("settings.local.json")]);
  return { user, lokal };
}
export function skillZustand(o: { user: Record<string, string>; lokal: Record<string, string> }, name: string): SkillZustand {
  const v = Object.hasOwn(o.lokal, name) ? o.lokal[name] : Object.hasOwn(o.user, name) ? o.user[name] : "on";
  return (ZUSTAENDE.has(v) ? v : "on") as SkillZustand;
}

// MEMORY.md verlinkt die Dateien als [Titel](datei.md).
export function indexVerweise(index: string) {
  return new Set([...index.matchAll(/\]\(([^)\s]+\.md)\)/g)].map((m) => m[1]));
}

// Der Index ist mehrstufig: Merklisten im Index verlinken weitere Dateien. Erreichbar ist alles,
// was vom Index aus über Links zu finden ist.
export async function erreichbar(ordner: string, index: string) {
  const gesehen = new Set<string>();
  const offen = [...indexVerweise(index)];
  while (offen.length) {
    const n = offen.pop()!;
    if (gesehen.has(n) || /[\\/]|\.\./.test(n)) continue;
    gesehen.add(n);
    const text = await lies(path.join(ordner, n));
    if (text) for (const weiter of indexVerweise(text)) if (!gesehen.has(weiter)) offen.push(weiter);
  }
  return gesehen;
}

async function memory(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  let namen: string[] = [];
  try { namen = await fs.readdir(w.memory); } catch { return []; }
  const index = (await lies(path.join(w.memory, "MEMORY.md"))) ?? "";
  const verlinkt = await erreichbar(w.memory, index);
  const liste = await Promise.all(
    namen.filter((n) => n.endsWith(".md")).map(async (n) => {
      const pfad = path.join(w.memory, n);
      const text = await lies(pfad);
      if (n === "MEMORY.md") return datei(pfad, { gruppe: "memory", art: "Index", nurLesen: false, laedtBeiStart: true, beschreibung: "Index aller Memory-Dateien, wird bei jedem Start geladen" }, text);
      const fm = leseFrontmatter(text ?? "");
      return datei(pfad, {
        gruppe: "memory",
        art: "Memory",
        memoryTyp: fm.felder["metadata.type"] || fm.felder.type || "ohne Typ",
        beschreibung: fm.felder.description,
        imIndex: verlinkt.has(n),
        nurLesen: false,
        laedtBeiStart: false,
      }, text);
    })
  );
  return liste.filter((d): d is Datei => !!d);
}

async function global(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  const kandidaten: [string, string, string, boolean, boolean][] = [
    [path.join(w.claude, "CLAUDE.md"), "Globale Regeln", "Gilt in jedem Projekt, wird bei jedem Start geladen", false, true],
    [path.join(w.claude, "settings.json"), "Einstellungen", "Berechtigungen, Hooks, Modell und weitere Einstellungen", false, false],
    [path.join(w.claude, "settings.local.json"), "Einstellungen lokal", "Lokale Ergänzungen zu settings.json", false, false],
    [path.join(w.claude, "keybindings.json"), "Tastenkürzel", "Eigene Tastenbelegung", false, false],
    [w.claudeJson, "MCP und Zustand", "MCP-Server und interner Zustand; Claude schreibt hier laufend, deshalb nur lesbar", true, false],
  ];
  const liste = await Promise.all(kandidaten.map(([p, art, beschreibung, nurLesen, laedt]) =>
    datei(p, { gruppe: "global", art, beschreibung, nurLesen, laedtBeiStart: laedt })));
  return liste.filter((d): d is Datei => !!d);
}

export async function skills(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  const ergebnis: Datei[] = [];
  const overrides = await skillOverrides(w.claude);
  const sammle = async (ordner: string, nurLesen: boolean) => {
    let namen: string[] = [];
    try { namen = await fs.readdir(ordner); } catch { return; }
    for (const n of namen) {
      if (n.startsWith(".") || n === "synced") continue;
      const pfad = path.join(ordner, n, "SKILL.md");
      const text = await lies(pfad);
      if (text === null) continue;
      const fm = leseFrontmatter(text);
      const name = fm.felder.name || n;
      const zustand = skillZustand(overrides, name);
      const d = await datei(pfad, {
        gruppe: "skills", art: nurLesen ? "Skill (synchronisiert)" : "Skill", projekt: name,
        beschreibung: fm.felder.description, nurLesen, laedtBeiStart: false, skillZustand: zustand, archiviert: zustand === "off",
      }, text);
      if (d) ergebnis.push(d);
    }
  };
  await sammle(w.skills, false);
  try {
    for (const konto of await fs.readdir(path.join(w.skills, "synced"))) {
      if (!konto.startsWith(".")) await sammle(path.join(w.skills, "synced", konto), true);
    }
  } catch {}
  return ergebnis;
}

async function plaene(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  let namen: string[] = [];
  try { namen = await fs.readdir(w.plaene); } catch { return []; }
  const liste = await Promise.all(namen.filter((n) => n.endsWith(".md")).map(async (n) => {
    const pfad = path.join(w.plaene, n);
    const text = await lies(pfad);
    const titel = /^#\s+(.+)$/m.exec(text ?? "")?.[1]?.replace(/^Plan:\s*/, "");
    return datei(pfad, { gruppe: "plaene", art: "Plan", beschreibung: titel, nurLesen: false, laedtBeiStart: false }, text);
  }));
  return liste.filter((d): d is Datei => !!d);
}

// Läuft den Arbeitsordner bis Tiefe 4 ab und sammelt CLAUDE.md, AGENTS.md und .claude/-Dateien.
// Projektwurzeln und einzelne Projektordner außerhalb davon kommen mit derselben Tiefe je Projekt dazu.
async function projekte(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  const ergebnis: Datei[] = [];
  const projektName = (ordner: string) => ordnerKennung(ordner, w);
  const gesehen = new Set<string>();
  const laufe = async (ordner: string, tiefe: number) => {
    // Überlappen sich die Wurzeln, wird jeder Ordner nur einmal gelesen
    const merk = path.resolve(ordner).toLowerCase();
    if (gesehen.has(merk)) return;
    gesehen.add(merk);
    let eintraege: import("node:fs").Dirent[] = [];
    try { eintraege = await fs.readdir(ordner, { withFileTypes: true }); } catch { return; }
    for (const e of eintraege) {
      const pfad = path.join(ordner, e.name);
      if (e.isFile() && PROJEKT_DATEIEN.has(e.name)) {
        const d = await datei(pfad, { gruppe: "projekte", art: e.name, projekt: projektName(ordner), nurLesen: false, laedtBeiStart: false });
        if (d) ergebnis.push(d);
      } else if (e.isDirectory() && e.name === ".claude") {
        for (const unter of ["settings.json", "settings.local.json"]) {
          const d = await datei(path.join(pfad, unter), { gruppe: "projekte", art: `.claude/${unter}`, projekt: projektName(ordner), nurLesen: false, laedtBeiStart: false });
          if (d) ergebnis.push(d);
        }
        for (const art of ["commands", "agents"]) {
          try {
            for (const n of await fs.readdir(path.join(pfad, art))) {
              if (!n.endsWith(".md")) continue;
              const d = await datei(path.join(pfad, art, n), { gruppe: "projekte", art: `.claude/${art}`, projekt: projektName(ordner), nurLesen: false, laedtBeiStart: false });
              if (d) ergebnis.push(d);
            }
          } catch {}
        }
      } else if (e.isDirectory() && tiefe < 4 && !UEBERSPRINGEN.has(e.name) && !e.name.startsWith(".") && !VERBOTEN.some((r) => r.test(e.name))) {
        await laufe(pfad, tiefe + 1);
      }
    }
  };
  await laufe(w.arbeit, 0);
  // Tiefe wie unter dem Arbeitsordner: Wurzel entspricht "Arbeit/Claude" (1), ein Einzelprojekt "Arbeit/Claude/x" (2)
  for (const r of w.projektwurzeln) await laufe(r, 1);
  for (const r of w.einzelprojekte) await laufe(r, 2);
  return ergebnis;
}

// Stammteam: Rollen in ~/.claude/agents, Beschreibung aus dem Frontmatter
export async function team(w: ReturnType<typeof wurzeln>): Promise<Datei[]> {
  const ordner = path.join(w.claude, "agents");
  let namen: string[] = [];
  try { namen = await fs.readdir(ordner); } catch { return []; }
  const liste = await Promise.all(namen.filter((n) => n.endsWith(".md")).map(async (n) => {
    const pfad = path.join(ordner, n);
    const text = (await lies(pfad)) ?? "";
    const fm = leseFrontmatter(text);
    return datei(pfad, { gruppe: "team", art: "Rolle", projekt: fm.felder.name || n.slice(0, -3), beschreibung: fm.felder.description, nurLesen: false, laedtBeiStart: false }, text);
  }));
  return liste.filter((d): d is Datei => !!d);
}

export async function inventar(): Promise<Datei[]> {
  const w = wurzeln();
  const teile = await Promise.all([global(w), team(w), memory(w), projekte(w), skills(w), plaene(w)]);
  return teile.flat();
}
