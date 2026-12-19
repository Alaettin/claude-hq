import fs from "node:fs/promises";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArchivAbsturz, archivRouten, type ArchivErsatz } from "../server/archiv.ts";
import { CLAUDE_MD_ZEILE, MEMORY_VERWEIS } from "../server/archiv-liste.ts";
import { projekte } from "../server/projekte.ts";
import { inventar } from "../server/inventar.ts";
import { kontextringe, pruefeKontext } from "../server/befunde/kontext.ts";
import { neuerKontext } from "../server/befunde/typen.ts";
import { alleBefunde } from "../server/befunde/index.ts";
import { planePfadSetzen, wendeAn } from "../server/json-spanne.ts";
import type { ArchivAntwort, ArchivEintrag, ArchivVorschau } from "../web/src/archiv-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let app: FastifyInstance;
let ersatz: ArchivErsatz;

const MEMORY = [
  "# Project Memory",
  "",
  "## Plattformen & Apps",
  "- [Alpha](project_alpha.md): Alpha-Projekt, Akte `01 Alpha`",
  "- [Beta](project_beta.md): Beta, nutzt Daten aus alpha",
  "- [Merkliste X](reference_merkliste_x.md): Fallen",
  "",
  "## User Preferences",
  "- **NEVER push** ohne Ansage",
  "",
].join("\n");
const MERKLISTE_X = "---\nname: merkliste-x\ndescription: Fallen\nmetadata:\n  type: reference\n---\n\n# Merkliste X\n\n- [Tief](feedback_tief.md): nur hier verlinkt\n- [Andere](feedback_andere.md): bleibt\n";
const CLAUDE_MD = "# Arbeitsweise\n\n## Wo was hingehört\n\n- **Outline** ist die Quelle.\n- **Repo** nur Code.\n\n## Projektstart\n\n1. Briefing\n";
const SETTINGS = '{\n  "model": "opus",\n  "permissions": {\n    "allow": ["Bash(ls)"]\n  }\n}\n';
const fm = (name: string, beschreibung: string, typ = "project") => `---\nname: ${name}\ndescription: ${beschreibung}\nmetadata:\n  type: ${typ}\n---\n\n`;

const mem = (n: string) => path.join(w.claude, "memory", n);
const lies = (p: string) => fs.readFile(p, "utf8");
const gibtEs = (p: string) => fs.access(p).then(() => true, () => false);

async function grundbestand(crlf = false) {
  const c = (t: string) => (crlf ? t.replace(/\n/g, "\r\n") : t);
  await fs.writeFile(mem("MEMORY.md"), c(MEMORY));
  await fs.writeFile(mem("project_alpha.md"), fm("alpha", "Alpha-Projekt") + "Repo in `C:\\Arbeit\\Claude\\alpha`. Akte `01 Alpha`.\n");
  // Fremde Notiz: erwähnt alpha nur nebenbei
  await fs.writeFile(mem("project_beta.md"), fm("beta", "Beta-Projekt") + "Holt Daten aus /alpha und sonst nichts.\n");
  await fs.writeFile(mem("reference_merkliste_x.md"), c(MERKLISTE_X));
  await fs.writeFile(mem("feedback_tief.md"), fm("tief", "Tief verlinkt", "feedback") + "Inhalt\n");
  await fs.writeFile(mem("feedback_andere.md"), fm("andere", "Andere", "feedback") + "Inhalt\n");
  await fs.writeFile(path.join(w.claude, "CLAUDE.md"), CLAUDE_MD);
  await fs.writeFile(path.join(w.claude, "settings.json"), SETTINGS);
  await fs.mkdir(path.join(w.claude, "skills", "meinskill"), { recursive: true });
  await fs.writeFile(path.join(w.claude, "skills", "meinskill", "SKILL.md"), "---\nname: mein-skill\ndescription: Macht etwas Nützliches mit einer etwas längeren Beschreibung\n---\n\nText\n");
  await fs.mkdir(path.join(w.claude, "agents"), { recursive: true });
  await fs.writeFile(path.join(w.claude, "agents", "umsetzer.md"), "---\nname: umsetzer\ndescription: Baut\n---\n\nRolle\n");
  await fs.mkdir(path.join(w.claude, "plans"), { recursive: true });
  await fs.writeFile(path.join(w.claude, "plans", "plan-a.md"), "# Plan A\n");
  await fs.mkdir(path.join(w.arbeit, "Claude", "alpha"), { recursive: true });
  await fs.mkdir(path.join(w.arbeit, "Claude", "beta"), { recursive: true });
  await fs.mkdir(path.join(w.arbeit, "Claude", "_Archiv", "altprojekt"), { recursive: true });
}

// Alle Dateien unter den Temp-Wurzeln samt Inhalt, ohne die Sicherungen von HQ (die entstehen bei jedem Schreiben)
async function bestand(): Promise<Record<string, string>> {
  const aus: Record<string, string> = {};
  const laufe = async (o: string) => {
    for (const e of await fs.readdir(o, { withFileTypes: true })) {
      const p = path.join(o, e.name);
      if (e.isDirectory()) { if (e.name !== "sicherungen") { aus[path.relative(w.basis, p) + "/"] = ""; await laufe(p); } }
      else aus[path.relative(w.basis, p)] = await lies(p);
    }
  };
  await laufe(w.basis);
  return aus;
}

const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });
const vorschau = async (art: string, id: string): Promise<ArchivVorschau> => (await app.inject({ url: `/api/archiv/vorschau?art=${art}&id=${encodeURIComponent(id)}` })).json();
// Wie die Seite: erst Vorschau, dann mit ihrem Stand archivieren
async function archivPost(art: string, id: string) {
  return post("/api/archiv", { art, id, stand: (await vorschau(art, id)).stand });
}
async function archiviere(art: string, id: string): Promise<ArchivEintrag> {
  const r = await archivPost(art, id);
  expect(r.statusCode, r.body).toBe(200);
  return r.json().eintrag;
}
async function zurueck(id: string) {
  const r = await post("/api/archiv/zurueck", { id });
  expect(r.statusCode, r.body).toBe(200);
}

beforeEach(async () => {
  w = await tempWurzeln();
  ersatz = {};
  app = Fastify();
  await archivRouten(app, { ersatz: new Proxy({}, { get: (_t, k) => ersatz[k as keyof ArchivErsatz] }) as ArchivErsatz });
});
afterEach(async () => {
  await app.close();
  await w.aufraeumen();
});

describe("Memory archivieren", () => {
  it.each([["LF", false], ["CRLF", true]])("Zeile wandert unter denselben Abschnitt und kommt an dieselbe Stelle zurück (%s)", async (_n, crlf) => {
    await grundbestand(crlf);
    const eol = crlf ? "\r\n" : "\n";
    const vorher = await lies(mem("MEMORY.md"));
    const e = await archiviere("memory", "project_beta.md");
    expect(await gibtEs(mem("project_beta.md"))).toBe(false);
    expect(await gibtEs(mem("archiv/project_beta.md"))).toBe(true);
    const index = await lies(mem("MEMORY.md"));
    expect(index).not.toContain("project_beta.md");
    // Verweis weit oben, vor der ersten "## "-Überschrift, damit er nie hinter die Ladegrenze rutscht
    const mitVerweis = (t: string) => t.replace(`${eol}## Plattformen`, `${eol}${MEMORY_VERWEIS}${eol}## Plattformen`);
    expect(index.startsWith(`# Project Memory${eol}${eol}${MEMORY_VERWEIS}${eol}## Plattformen & Apps${eol}`)).toBe(true);
    if (crlf) expect(index.replace(/\r\n/g, "")).not.toContain("\n");
    const archiv = await lies(mem("archiv/ARCHIV.md"));
    expect(archiv).toContain(`## Plattformen & Apps${eol}- [Beta](project_beta.md): Beta, nutzt Daten aus alpha${eol}`);
    expect(e.indexzeilen).toEqual([{ datei: "MEMORY.md", abschnitt: "## Plattformen & Apps", vorgaenger: "- [Alpha](project_alpha.md): Alpha-Projekt, Akte `01 Alpha`", nachfolger: "- [Merkliste X](reference_merkliste_x.md): Fallen", zeile: "- [Beta](project_beta.md): Beta, nutzt Daten aus alpha" }]);
    expect(e.ersparnis).toBeGreaterThan(0);

    await zurueck(e.id);
    expect(await gibtEs(mem("project_beta.md"))).toBe(true);
    expect(await gibtEs(mem("archiv/project_beta.md"))).toBe(false);
    // Bytegleich bis auf den einmaligen Verweis, der stehen bleibt
    expect(await lies(mem("MEMORY.md"))).toBe(mitVerweis(vorher));
    expect(await lies(mem("archiv/ARCHIV.md"))).not.toContain("project_beta.md");
    expect(JSON.parse(await lies(path.join(w.home, ".claude-hq", "archiv.json"))).eintraege).toEqual([]);
  });

  it("mit vorhandenem Verweis ist MEMORY.md nach Hin und Zurück bytegleich", async () => {
    await grundbestand();
    const mitVerweis = MEMORY + MEMORY_VERWEIS + "\n";
    await fs.writeFile(mem("MEMORY.md"), mitVerweis);
    const e = await archiviere("memory", "project_alpha.md");
    expect((await lies(mem("MEMORY.md"))).split(MEMORY_VERWEIS).length).toBe(2);
    await zurueck(e.id);
    expect(await lies(mem("MEMORY.md"))).toBe(mitVerweis);
  });

  it("Eintrag nur in einer Merkliste: dort entfernt, mit Herkunft in ARCHIV.md, und wieder eingefügt", async () => {
    await grundbestand();
    const e = await archiviere("memory", "feedback_tief.md");
    expect(await lies(mem("reference_merkliste_x.md"))).not.toContain("feedback_tief.md");
    expect(await lies(mem("reference_merkliste_x.md"))).toContain("feedback_andere.md");
    expect(await lies(mem("archiv/ARCHIV.md"))).toContain("## Merkliste X\n- [Tief](feedback_tief.md): nur hier verlinkt (aus reference_merkliste_x.md)\n");
    expect(e.indexzeilen.map((z) => z.datei)).toEqual(["reference_merkliste_x.md"]);
    // Kein Memory-Befund über die archivierte Datei
    const inv = await inventar();
    expect(inv.some((d) => d.name === "feedback_tief.md")).toBe(false);
    const befunde = await alleBefunde(neuerKontext(inv, await projekte(inv)));
    expect(befunde.filter((b) => b.id.includes("feedback_tief") || b.id.includes("ARCHIV"))).toEqual([]);
    await zurueck(e.id);
    expect(await lies(mem("reference_merkliste_x.md"))).toBe(MERKLISTE_X);
  });

  it("belegter Zielname gibt 409 und ändert nichts", async () => {
    await grundbestand();
    await fs.mkdir(mem("archiv"));
    await fs.writeFile(mem("archiv/project_beta.md"), "alt");
    const vorher = await bestand();
    const r = await post("/api/archiv", { art: "memory", id: "project_beta.md" });
    expect(r.statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
  });
});

describe("Projekt archivieren", () => {
  it("nimmt nur seine eigenen Memory-Einträge mit, setzt den Merker, Ordner bleibt", async () => {
    await grundbestand();
    const e = await archiviere("projekt", "alpha");
    expect(e.dateien.map((d) => path.basename(d.von))).toEqual(["project_alpha.md"]);
    expect(await gibtEs(mem("project_beta.md"))).toBe(true);
    expect(await lies(mem("MEMORY.md"))).toContain("project_beta.md");
    expect(await lies(mem("MEMORY.md"))).not.toContain("project_alpha.md");
    expect(await gibtEs(path.join(w.arbeit, "Claude", "alpha"))).toBe(true);
    const karten = await projekte(await inventar());
    expect(karten.find((p) => p.name === "alpha")?.archiviert).toBe(true);
    expect(karten.find((p) => p.name === "beta")?.archiviert).toBe(false);
    expect((await post("/api/archiv", { art: "projekt", id: "alpha" })).statusCode).toBe(409);
    await zurueck(e.id);
    expect(await gibtEs(mem("project_alpha.md"))).toBe(true);
    expect((await projekte(await inventar())).find((p) => p.name === "alpha")?.archiviert).toBe(false);
  });

  it("ohne Memory-Eintrag nur Merker, Ersparnis 0 und ehrlich ausgewiesen", async () => {
    await grundbestand();
    await fs.mkdir(path.join(w.arbeit, "Claude", "leer"));
    const v: ArchivVorschau = (await app.inject({ url: "/api/archiv/vorschau?art=projekt&id=leer" })).json();
    expect(v.ersparnis).toBe(0);
    expect(v.dateien).toEqual([]);
    expect(v.hinweise.join(" ")).toMatch(/nur den Merker/);
    const e = await archiviere("projekt", "leer");
    expect(e.ersparnis).toBe(0);
    expect((await projekte([])).find((p) => p.name === "leer")?.archiviert).toBe(true);
  });

  it("_Archiv ist keine Projektkarte, seine Unterordner erscheinen archiviert", async () => {
    await grundbestand();
    const karten = await projekte([]);
    expect(karten.map((p) => p.name)).not.toContain("_Archiv");
    expect(karten.find((p) => p.name === "altprojekt")?.archiviert).toBe(true);
    expect(await gibtEs(path.join(w.arbeit, "Claude", "_Archiv", "altprojekt"))).toBe(true);
  });
});

describe("Skill archivieren", () => {
  const settings = () => path.join(w.claude, "settings.json");

  it("ohne skillOverrides: legt es an, Rest bytegleich, Wiederherstellen entfernt es wieder ganz", async () => {
    await grundbestand();
    const e = await archiviere("skill", "mein-skill");
    const neu = await lies(settings());
    expect(JSON.parse(neu)).toEqual({ ...JSON.parse(SETTINGS), skillOverrides: { "mein-skill": "off" } });
    // Nur eingefügt, nichts sonst verändert
    expect(neu.startsWith(SETTINGS.slice(0, SETTINGS.lastIndexOf("}") - 1))).toBe(true);
    expect(e.ersparnis).toBeGreaterThan(0);
    const inv = await inventar();
    expect(inv.find((d) => d.gruppe === "skills")).toMatchObject({ archiviert: true, skillZustand: "off" });
    await zurueck(e.id);
    expect(await lies(settings())).toBe(SETTINGS);
  });

  it("erstes Archivieren nur eines Skills: die CLAUDE.md-Zeile verweist auf nichts Totes", async () => {
    await grundbestand();
    await archiviere("skill", "mein-skill");
    expect(await gibtEs(path.join(w.claude, "archiv"))).toBe(false);
    const inv = await inventar();
    const befunde = await alleBefunde(neuerKontext(inv, await projekte(inv)));
    expect(befunde.filter((b) => b.id.startsWith("verweis-") || b.id.startsWith("memory-index-tot")).map((b) => b.titel)).toEqual([]);
  });

  it("mit fremdem Override: der bleibt, eigener Eintrag kommt und geht, Rest bytegleich", async () => {
    await grundbestand();
    const mit = '{\n  "skillOverrides": {\n    "fremd": "name-only"\n  },\n  "model": "opus"\n}\n';
    await fs.writeFile(settings(), mit);
    const e = await archiviere("skill", "mein-skill");
    expect(JSON.parse(await lies(settings())).skillOverrides).toEqual({ fremd: "name-only", "mein-skill": "off" });
    await zurueck(e.id);
    expect(await lies(settings())).toBe(mit);
  });

  it("vom Nutzer angelegtes leeres skillOverrides bleibt nach dem Wiederherstellen stehen", async () => {
    await grundbestand();
    const leer = '{\n  "skillOverrides": {},\n  "model": "opus"\n}\n';
    await fs.writeFile(settings(), leer);
    const e = await archiviere("skill", "mein-skill");
    await zurueck(e.id);
    expect(JSON.parse(await lies(settings()))).toEqual({ skillOverrides: {}, model: "opus" });
  });

  it("ungültiges JSON, schon aus, Eintrag in settings.local.json: 409 ohne Änderung", async () => {
    await grundbestand();
    await fs.writeFile(settings(), "{ kaputt");
    let vorher = await bestand();
    expect((await post("/api/archiv", { art: "skill", id: "mein-skill" })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);

    await fs.writeFile(settings(), '{"skillOverrides":{"mein-skill":"off"}}');
    vorher = await bestand();
    expect((await post("/api/archiv", { art: "skill", id: "mein-skill" })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);

    await fs.writeFile(settings(), SETTINGS);
    await fs.writeFile(path.join(w.claude, "settings.local.json"), '{"skillOverrides":{"mein-skill":"on"}}');
    vorher = await bestand();
    expect((await post("/api/archiv", { art: "skill", id: "mein-skill" })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
  });
});

describe("Agent und Plan", () => {
  it("werden verschoben und zurückgelegt", async () => {
    await grundbestand();
    const a = await archiviere("agent", "umsetzer");
    expect(a.ersparnis).toBeNull();
    expect(await gibtEs(path.join(w.claude, "archiv", "agents", "umsetzer.md"))).toBe(true);
    expect(await gibtEs(path.join(w.claude, "agents", "umsetzer.md"))).toBe(false);
    const p = await archiviere("plan", "plan-a.md");
    expect(p.ersparnis).toBe(0);
    expect(await gibtEs(path.join(w.claude, "plans", "archiv", "plan-a.md"))).toBe(true);
    await zurueck(a.id);
    await zurueck(p.id);
    expect(await lies(path.join(w.claude, "agents", "umsetzer.md"))).toContain("Rolle");
    expect(await lies(path.join(w.claude, "plans", "plan-a.md"))).toBe("# Plan A\n");
  });

  it("belegter Zielname gibt 409 ohne Änderung, auch beim Wiederherstellen", async () => {
    await grundbestand();
    await fs.mkdir(path.join(w.claude, "plans", "archiv"));
    await fs.writeFile(path.join(w.claude, "plans", "archiv", "plan-a.md"), "anders");
    let vorher = await bestand();
    expect((await post("/api/archiv", { art: "plan", id: "plan-a.md" })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);

    const a = await archiviere("agent", "umsetzer");
    await fs.writeFile(path.join(w.claude, "agents", "umsetzer.md"), "neu angelegt");
    vorher = await bestand();
    expect((await post("/api/archiv/zurueck", { id: a.id })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
  });
});

describe("Fehler mitten im Vorgang", () => {
  it("bei jedem Schritt: kein halber Zustand (Archivieren und Wiederherstellen)", async () => {
    await grundbestand();
    // Schritte eines Durchlaufs aufzeichnen
    const schritte: string[] = [];
    ersatz = { vorSchritt: (s) => { schritte.push(s); } };
    const e = await archiviere("projekt", "alpha");
    await zurueck(e.id);
    const nArchiv = schritte.indexOf("merkliste") + 1;
    expect(nArchiv).toBeGreaterThanOrEqual(5);
    await fs.rm(path.join(w.home, ".claude-hq", "archiv.json"));
    await fs.rm(mem("archiv"), { recursive: true });
    await fs.writeFile(mem("MEMORY.md"), MEMORY);
    await fs.writeFile(path.join(w.claude, "CLAUDE.md"), CLAUDE_MD);
    const ausgang = await bestand();

    for (let i = 0; i < nArchiv; i++) {
      let n = 0;
      ersatz = { vorSchritt: () => { if (n++ === i) throw new Error("Absturz"); } };
      const r = await archivPost("projekt", "alpha");
      expect(r.statusCode, `Schritt ${i}: ${r.body}`).toBe(500);
      expect(await bestand(), `Schritt ${i}`).toEqual(ausgang);
    }

    ersatz = {};
    const e2 = await archiviere("projekt", "alpha");
    const archiviert = await bestand();
    const nZurueck = schritte.length - nArchiv;
    for (let i = 0; i < nZurueck; i++) {
      let n = 0;
      ersatz = { vorSchritt: () => { if (n++ === i) throw new Error("Absturz"); } };
      expect((await post("/api/archiv/zurueck", { id: e2.id })).statusCode).toBe(500);
      expect(await bestand(), `Zurück, Schritt ${i}`).toEqual(archiviert);
    }
  });

  it("rename wirft beim Verschieben: alles bleibt, wie es war", async () => {
    await grundbestand();
    const vorher = await bestand();
    ersatz = { umbenennen: async () => { throw Object.assign(new Error("gesperrt"), { code: "ENOSPC" }); } };
    expect((await archivPost("memory", "project_beta.md")).statusCode).toBe(500);
    expect(await bestand()).toEqual(vorher);
  });

  it("rename ist kurz gesperrt (EBUSY): Wiederholung klappt", async () => {
    await grundbestand();
    let n = 0;
    ersatz = { umbenennen: async (a, b) => { if (n++ < 2) throw Object.assign(new Error("busy"), { code: "EBUSY" }); await fs.rename(a, b); } };
    await archiviere("agent", "umsetzer");
    expect(n).toBe(3);
  });
});

describe("CLAUDE.md und MEMORY.md wissen vom Archiv", () => {
  it("Zeilen kommen genau einmal, an die richtige Stelle, und bleiben nach dem Wiederherstellen", async () => {
    await grundbestand();
    const v: ArchivVorschau = (await app.inject({ url: "/api/archiv/vorschau?art=plan&id=plan-a.md" })).json();
    expect(v.claudeMdNeu).toBe(CLAUDE_MD_ZEILE);
    expect(v.memoryVerweisNeu).toBe(MEMORY_VERWEIS);
    const a = await archiviere("plan", "plan-a.md");
    const cm = await lies(path.join(w.claude, "CLAUDE.md"));
    expect(cm).toBe(CLAUDE_MD.replace("- **Repo** nur Code.\n", `- **Repo** nur Code.\n${CLAUDE_MD_ZEILE}\n`));
    expect(CLAUDE_MD_ZEILE).not.toMatch(/[\u2013\u2014]/);
    const v2: ArchivVorschau = (await app.inject({ url: "/api/archiv/vorschau?art=memory&id=project_beta.md" })).json();
    expect(v2.claudeMdNeu).toBeNull();
    expect(v2.memoryVerweisNeu).toBeNull();
    const b = await archiviere("memory", "project_beta.md");
    await zurueck(a.id);
    await zurueck(b.id);
    const zaehle = (t: string, s: string) => t.split(s).length - 1;
    expect(zaehle(await lies(path.join(w.claude, "CLAUDE.md")), CLAUDE_MD_ZEILE)).toBe(1);
    expect(zaehle(await lies(mem("MEMORY.md")), MEMORY_VERWEIS)).toBe(1);
  });

  it("Vorschau schreibt nichts", async () => {
    await grundbestand();
    const vorher = await bestand();
    for (const [art, id] of [["memory", "project_beta.md"], ["projekt", "alpha"], ["skill", "mein-skill"], ["agent", "umsetzer"], ["plan", "plan-a.md"]]) {
      const r = await app.inject({ url: `/api/archiv/vorschau?art=${art}&id=${encodeURIComponent(id)}` });
      expect(r.statusCode, r.body).toBe(200);
    }
    const v: ArchivVorschau = (await app.inject({ url: "/api/archiv/vorschau?art=skill&id=mein-skill" })).json();
    expect(v.settings).toEqual({ skill: "mein-skill", vorher: null, nachher: "off" });
    expect(await bestand()).toEqual(vorher);
  });
});

describe("Ids von außen", () => {
  it.each([
    ["memory", "..", 400], ["memory", "../MEMORY.md", 400], ["memory", "a/b.md", 400], ["memory", "a\\b.md", 400],
    ["memory", "C:\\Users\\x\\.claude\\CLAUDE.md", 400], ["plan", "/etc/passwd", 400], ["projekt", "..", 400],
    ["agent", "C:x", 400], ["memory", "unbekannt.md", 404], ["projekt", "gibtsnicht", 404], ["skill", "gibtsnicht", 404],
    ["memory", "MEMORY.md", 400], ["quatsch", "x", 400],
  ])("%s %s gibt %i und ändert nichts", async (art, id, status) => {
    await grundbestand();
    const vorher = await bestand();
    expect((await post("/api/archiv", { art, id })).statusCode).toBe(status);
    expect((await app.inject({ url: `/api/archiv/vorschau?art=${art}&id=${encodeURIComponent(id)}` })).statusCode).toBe(status);
    expect(await bestand()).toEqual(vorher);
  });

  it("Wiederherstellen mit fremder Id oder manipuliertem Merker", async () => {
    await grundbestand();
    expect((await post("/api/archiv/zurueck", { id: "../x" })).statusCode).toBe(400);
    expect((await post("/api/archiv/zurueck", { id: "0123456789ab" })).statusCode).toBe(404);
    const e = await archiviere("plan", "plan-a.md");
    const datei = path.join(w.home, ".claude-hq", "archiv.json");
    const m = JSON.parse(await lies(datei));
    m.eintraege[0].dateien[0].von = path.join(w.basis, "aussen.md");
    await fs.writeFile(datei, JSON.stringify(m));
    const vorher = await bestand();
    expect((await post("/api/archiv/zurueck", { id: e.id })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
  });
});

describe("Startkontext", () => {
  it("Posten summieren sich auf die Ringwerte von kontextringe, Vorschläge für alte Projekte", async () => {
    await grundbestand();
    await fs.writeFile(path.join(w.arbeit, "CLAUDE.md"), "Regeln für alles unter Arbeit\n");
    await fs.mkdir(path.join(w.arbeit, "Codex"), { recursive: true });
    await fs.writeFile(path.join(w.arbeit, "Codex", "CLAUDE.md"), "Codex-Regeln\n");
    const alt = new Date(Date.now() - 100 * 86_400_000);
    await fs.utimes(path.join(w.arbeit, "Claude", "alpha"), alt, alt);
    await archiviere("skill", "mein-skill");
    // Zweiter Skill bleibt an
    await fs.mkdir(path.join(w.claude, "skills", "zwei"), { recursive: true });
    await fs.writeFile(path.join(w.claude, "skills", "zwei", "SKILL.md"), "---\ndescription: Zweiter Skill\n---\n");

    const r = await app.inject({ url: "/api/archiv" });
    expect(r.statusCode, r.body).toBe(200);
    const a: ArchivAntwort = r.json();
    const sk = a.startkontext;
    const inv = await inventar();
    const ringe = await kontextringe(neuerKontext(inv, await projekte(inv)));
    const summe = (x: { tokens: number }[]) => x.reduce((s, p) => s + p.tokens, 0);
    expect([sk.global.tokens, sk.memory.tokens, sk.projekt.tokens, sk.skills.tokens]).toEqual(ringe.map((x) => x.tokens));
    expect(summe(sk.global.posten)).toBe(sk.global.tokens);
    expect(summe(sk.memory.abschnitte)).toBe(sk.memory.tokens);
    expect(summe(sk.projekt.posten)).toBe(sk.projekt.tokens);
    expect(summe(sk.skills.posten)).toBe(sk.skills.tokens);
    expect(sk.gesamt).toBe(summe(ringe));
    expect(sk.memory.tokens).toBeGreaterThan(0);
    expect(sk.projekt.posten.length).toBe(2);
    expect(sk.skills.posten.find((s) => s.name === "mein-skill")).toMatchObject({ tokens: 0, zustand: "off" });
    expect(sk.skills.posten.find((s) => s.name === "zwei")!.tokens).toBeGreaterThan(0);
    const alphaZeile = sk.memory.abschnitte.flatMap((x) => x.zeilen).find((z) => z.datei === "project_alpha.md");
    expect(alphaZeile).toMatchObject({ projekt: "alpha", geladen: true });
    expect(a.eintraege.map((e) => e.art)).toEqual(["skill"]);
    expect(a.vorschlaege.map((v) => v.projekt)).toEqual(["alpha"]);
    expect(a.vorschlaege[0].ersparnis).toBeGreaterThan(0);
    expect(a.vorschlaege[0].zeilen).toBe(1);
  });

  it("Ersparnis zählt hinter der Ladegrenze nur, was geladen wird", async () => {
    await grundbestand();
    const fuell = Array.from({ length: 230 }, (_, i) => `- Zeile ${i}`).join("\n");
    await fs.writeFile(mem("MEMORY.md"), fuell + "\n## Spät\n- [Beta](project_beta.md): ganz hinten\n");
    const v: ArchivVorschau = (await app.inject({ url: "/api/archiv/vorschau?art=memory&id=project_beta.md" })).json();
    expect(v.ersparnis).toBe(0);
    expect(v.indexzeilen.length).toBe(1);
  });
});

// ---------- Nachbesserungen nach dem Gutachten ----------

const merklistePfad = () => path.join(w.home, ".claude-hq", "archiv.json");
const leseListe = async () => JSON.parse(await lies(merklistePfad()));
// Bestand ohne ~/.claude-hq (Merkliste mit Zufalls-Id und Datum)
const ohneHq = (b: Record<string, string>) => Object.fromEntries(Object.entries(b).filter(([k]) => !k.includes(".claude-hq")));
async function frisch() {
  await w.aufraeumen();
  w = await tempWurzeln();
  await grundbestand();
}
const laden = async (): Promise<ArchivAntwort> => {
  const r = await app.inject({ url: "/api/archiv" });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const absturzBei = (i: number) => { let n = 0; ersatz = { vorSchritt: () => { if (n++ === i) throw new ArchivAbsturz("Absturz"); } }; };
const tag = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
const ohneEinzelnesLf = (t: string) => !/(?<!\r)\n/.test(t);

describe("W3: Journal und Abgleich nach einem Absturz", () => {
  it("Absturz bei jedem Schritt von Archivieren und Wiederherstellen: der Abgleich nimmt zurück oder vollendet", async () => {
    await grundbestand();
    const ausgang = ohneHq(await bestand());
    const schritte: string[] = [];
    ersatz = { vorSchritt: (s) => { schritte.push(s); } };
    const e = await archiviere("projekt", "alpha");
    const archiviert = ohneHq(await bestand());
    const nArchiv = schritte.indexOf("merkliste") + 1;
    await zurueck(e.id);
    const wiederhergestellt = ohneHq(await bestand());
    const nZurueck = schritte.length - nArchiv;
    expect(schritte[0]).toBe("journal");
    expect(schritte[nArchiv]).toBe("journal");
    expect(nArchiv).toBeGreaterThanOrEqual(6);

    for (let i = 0; i < nArchiv; i++) {
      await frisch();
      absturzBei(i);
      expect((await archivPost("projekt", "alpha")).statusCode, `Schritt ${i}`).toBe(500);
      ersatz = {};
      const a = await laden();
      if (i === nArchiv - 1) {
        // Alles erledigt, nur die Merkliste fehlte: vollendet
        expect(ohneHq(await bestand()), `Schritt ${i}`).toEqual(archiviert);
        expect(a.eintraege.map((x) => [x.name, x.lage])).toEqual([["alpha", "archiviert"]]);
      } else {
        expect(ohneHq(await bestand()), `Schritt ${i}`).toEqual(ausgang);
        expect(a.eintraege, `Schritt ${i}`).toEqual([]);
      }
      if (await gibtEs(merklistePfad())) expect((await leseListe()).eintraege.every((x: { journal?: unknown }) => !x.journal)).toBe(true);
      // Danach geht alles normal weiter
      if (i < nArchiv - 1) await archiviere("projekt", "alpha");
    }

    for (let i = 0; i < nZurueck; i++) {
      await frisch();
      const e2 = await archiviere("projekt", "alpha");
      absturzBei(i);
      expect((await post("/api/archiv/zurueck", { id: e2.id })).statusCode, `Zurück, Schritt ${i}`).toBe(500);
      ersatz = {};
      const a = await laden();
      if (i === nZurueck - 1) {
        expect(ohneHq(await bestand()), `Zurück, Schritt ${i}`).toEqual(wiederhergestellt);
        expect(a.eintraege).toEqual([]);
      } else {
        expect(ohneHq(await bestand()), `Zurück, Schritt ${i}`).toEqual(archiviert);
        expect(a.eintraege.map((x) => [x.id, x.lage])).toEqual([[e2.id, "archiviert"]]);
        await zurueck(e2.id);
      }
    }
  });

  it("unklarer Stand nach Absturz: HQ ändert nichts, nur Merker verwerfen geht", async () => {
    await grundbestand();
    const schritte: string[] = [];
    ersatz = { vorSchritt: (s) => { schritte.push(s); } };
    await archiviere("memory", "project_beta.md");
    await frisch();
    // Absturz direkt nach dem Schreiben von MEMORY.md, danach ändert Claude MEMORY.md
    absturzBei(schritte.indexOf("schreiben MEMORY.md") + 1);
    expect((await archivPost("memory", "project_beta.md")).statusCode).toBe(500);
    ersatz = {};
    await fs.appendFile(mem("MEMORY.md"), "- [Neu](feedback_neu.md): von Claude\n");
    const vorher = await bestand();
    const a = await laden();
    expect(a.eintraege).toHaveLength(1);
    expect(a.eintraege[0]).toMatchObject({ lage: "unklar", name: "project_beta.md" });
    expect(a.eintraege[0].hinweis).toMatch(/MEMORY\.md/);
    expect(await bestand()).toEqual(vorher);
    expect((await post("/api/archiv/zurueck", { id: a.eintraege[0].id })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
    expect((await post("/api/archiv/verwerfen", { id: a.eintraege[0].id })).statusCode).toBe(200);
    expect((await laden()).eintraege).toEqual([]);
    expect(ohneHq(await bestand())).toEqual(ohneHq(vorher));
  });

  it("Namenskonflikt beim Wiederherstellen: unter neuem Namen zurücklegen, danach lässt sich die neue Datei archivieren", async () => {
    await grundbestand();
    const e = await archiviere("memory", "project_beta.md");
    await fs.writeFile(mem("project_beta.md"), "neu von Claude\n");
    const vorher = await bestand();
    // Archivieren der neuen Datei scheitert, solange die alte im Archiv liegt
    expect((await archivPost("memory", "project_beta.md")).statusCode).toBe(409);
    const r = await post("/api/archiv/zurueck", { id: e.id });
    expect(r.statusCode).toBe(409);
    const neuName = `project_beta-archiv-${tag(e.datum)}.md`;
    expect(r.json()).toMatchObject({ code: "namenskonflikt", vorschlag: neuName });
    expect(await bestand()).toEqual(vorher);

    const r2 = await post("/api/archiv/zurueck", { id: e.id, neuerName: true });
    expect(r2.statusCode, r2.body).toBe(200);
    expect(r2.json().hinweis).toContain(neuName);
    expect(await lies(mem("project_beta.md"))).toBe("neu von Claude\n");
    expect(await lies(mem(neuName))).toContain("Beta-Projekt");
    expect(await gibtEs(mem("archiv/project_beta.md"))).toBe(false);
    const index = await lies(mem("MEMORY.md"));
    expect(index).toContain(`- [Beta](${neuName}): Beta, nutzt Daten aus alpha\n- [Merkliste X]`);
    expect((await laden()).eintraege).toEqual([]);
    await archiviere("memory", "project_beta.md");
  });

  it("Merker verwerfen: nur der Eintrag geht, die Datei bleibt im Archiv", async () => {
    await grundbestand();
    const e = await archiviere("plan", "plan-a.md");
    const vorher = ohneHq(await bestand());
    expect((await post("/api/archiv/verwerfen", { id: e.id })).statusCode).toBe(200);
    expect((await leseListe()).eintraege).toEqual([]);
    expect(ohneHq(await bestand())).toEqual(vorher);
    expect(await gibtEs(path.join(w.claude, "plans", "archiv", "plan-a.md"))).toBe(true);
    expect((await post("/api/archiv/verwerfen", { id: e.id })).statusCode).toBe(404);
    expect((await post("/api/archiv/verwerfen", { id: "../x" })).statusCode).toBe(400);
  });
});

describe("W4: settings.json mit BOM", () => {
  it("Skill hin und zurück, das BOM bleibt", async () => {
    await grundbestand();
    const settings = path.join(w.claude, "settings.json");
    await fs.writeFile(settings, "\uFEFF" + SETTINGS);
    const e = await archiviere("skill", "mein-skill");
    const neu = await lies(settings);
    expect(neu.startsWith("\uFEFF{")).toBe(true);
    expect(JSON.parse(neu.slice(1)).skillOverrides).toEqual({ "mein-skill": "off" });
    await zurueck(e.id);
    expect(await lies(settings)).toBe("\uFEFF" + SETTINGS);
  });
});

describe("K2: Vorschau und Archivieren gehören zusammen", () => {
  it("geänderter Stand gibt 409 ohne Änderung, mit neuer Vorschau geht es", async () => {
    await grundbestand();
    const v = await vorschau("memory", "project_beta.md");
    expect(v.stand).toMatch(/^[0-9a-f]{64}$/);
    await fs.appendFile(mem("MEMORY.md"), "- [Neu](feedback_neu.md): später dazugekommen\n");
    const vorher = await bestand();
    const r = await post("/api/archiv", { art: "memory", id: "project_beta.md", stand: v.stand });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: "stand-geaendert", fehler: "Der Stand hat sich geändert, bitte Vorschau neu laden" });
    expect(await bestand()).toEqual(vorher);
    expect((await post("/api/archiv", { art: "memory", id: "project_beta.md" })).statusCode).toBe(400);
    expect(await bestand()).toEqual(vorher);
    await archiviere("memory", "project_beta.md");
  });
});

describe("K3: Zeilenenden", () => {
  it("CRLF-Dateien ohne Schlusszeilenende bekommen keine LF-Zeile, hin und zurück", async () => {
    await grundbestand();
    await fs.writeFile(mem("MEMORY.md"), "# Project Memory\r\n- [Beta](project_beta.md): b");
    await fs.writeFile(path.join(w.claude, "CLAUDE.md"), "# Arbeitsweise\r\n\r\nNur ein Absatz.");
    const e = await archiviere("memory", "project_beta.md");
    const dateien = [mem("MEMORY.md"), path.join(w.claude, "CLAUDE.md"), mem("archiv/ARCHIV.md")];
    for (const d of dateien) expect(ohneEinzelnesLf(await lies(d)), d).toBe(true);
    expect(await lies(mem("MEMORY.md"))).toBe(`# Project Memory\r\n${MEMORY_VERWEIS}`);
    expect(await lies(path.join(w.claude, "CLAUDE.md"))).toBe(`# Arbeitsweise\r\n\r\nNur ein Absatz.\r\n${CLAUDE_MD_ZEILE}\r\n`);
    await zurueck(e.id);
    for (const d of dateien) expect(ohneEinzelnesLf(await lies(d)), d).toBe(true);
    expect(await lies(mem("MEMORY.md"))).toBe(`# Project Memory\r\n- [Beta](project_beta.md): b\r\n${MEMORY_VERWEIS}`);
  });
});

describe("K4: CLAUDE.md-Zeile in die Aufzählung", () => {
  it("hinter den letzten Punkt samt Fortsetzungszeilen, vor die freien Absätze", async () => {
    await grundbestand();
    const echtWie = [
      "# Arbeitsweise", "", "## Wo was hingehört", "",
      "- **Outline** (`outline.adogan.de`): Inhalte, Projektakten, Entscheidungen. Zugriff über den MCP-Konnektor",
      "  auf diese private Instanz.",
      "- **Projekte, Areas und Ressourcen** sind nummerierte Dokumente:",
      "  `01 Projekte` → `01 Privat` oder `02 Arbeit`.",
      "  Ab drei gleichartigen Unternotizen ein Zwischendokument.",
      "- **`~/.claude/`**: Verhalten, diese Regeln und Memory. Kurz halten,",
      "  auf Outline verweisen statt doppeln.",
      "", "**In „Outline Arbeit“ wird nie geschrieben**, auch nicht in die Inbox.",
      "", "Bei jeder Aufgabe an Notizen zuerst `02 Areas` lesen. Das Dokument ist der Index.",
      "", "## Projektstart", "", "1. Briefing", "",
    ].join("\n");
    await fs.writeFile(path.join(w.claude, "CLAUDE.md"), echtWie);
    await archiviere("plan", "plan-a.md");
    expect(await lies(path.join(w.claude, "CLAUDE.md"))).toBe(echtWie.replace("  auf Outline verweisen statt doppeln.\n", `  auf Outline verweisen statt doppeln.\n${CLAUDE_MD_ZEILE}\n`));
  });

  it("ohne Aufzählung mit Leerzeile davor ans Abschnittsende", async () => {
    await grundbestand();
    await fs.writeFile(path.join(w.claude, "CLAUDE.md"), "## Wo was hingehört\n\nNur Fließtext.\n\n## Weiter\n");
    await archiviere("plan", "plan-a.md");
    expect(await lies(path.join(w.claude, "CLAUDE.md"))).toBe(`## Wo was hingehört\n\nNur Fließtext.\n\n${CLAUDE_MD_ZEILE}\n\n## Weiter\n`);
  });
});

describe("K5 und K6: Ladegrenze von MEMORY.md", () => {
  const fuell = (n: number) => Array.from({ length: n }, (_, i) => `- Zeile ${i}`);

  it("Verweis landet auch in langer Datei oben, zurückgelegter Abschnitt nicht hinter der Grenze", async () => {
    await grundbestand();
    await fs.writeFile(mem("MEMORY.md"), ["# Project Memory", "", "## Plattformen & Apps", "- [Beta](project_beta.md): b", "", "## Viel", ...fuell(250), ""].join("\n"));
    const e = await archiviere("memory", "project_beta.md");
    let zeilen = (await lies(mem("MEMORY.md"))).split("\n");
    expect(zeilen.indexOf(MEMORY_VERWEIS)).toBe(2);
    // Den Abschnitt gibt es inzwischen nicht mehr
    await fs.writeFile(mem("MEMORY.md"), zeilen.filter((z) => z !== "## Plattformen & Apps").join("\n"));
    await zurueck(e.id);
    zeilen = (await lies(mem("MEMORY.md"))).split("\n");
    const i = zeilen.indexOf("- [Beta](project_beta.md): b");
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(200);
    expect(zeilen[i - 1]).toBe("## Plattformen & Apps");
  });

  it("Vorschau nennt nachrückende und herausfallende Zeilen", async () => {
    await grundbestand();
    await fs.writeFile(mem("MEMORY.md"), ["# Project Memory", MEMORY_VERWEIS, "## A", "- [Beta](project_beta.md): b", ...fuell(230), ""].join("\n"));
    const v = await vorschau("memory", "project_beta.md");
    expect(v.grenze).toEqual({ nachruecken: ["- Zeile 196"], verdraengt: [] });
    // Ohne Verweis: eine Zeile raus, eine rein, an der Grenze bewegt sich nichts
    await fs.writeFile(mem("MEMORY.md"), ["# Project Memory", "## A", "- [Beta](project_beta.md): b", ...fuell(230), ""].join("\n"));
    expect((await vorschau("memory", "project_beta.md")).grenze).toBeNull();
    // Kurze Datei: nichts an der Grenze
    await grundbestand();
    expect((await vorschau("memory", "project_beta.md")).grenze).toBeNull();
  });

  it("Summe der Vorschläge nur, wenn der Index nicht abgeschnitten wird", async () => {
    await grundbestand();
    const alt = new Date(Date.now() - 100 * 86_400_000);
    await fs.utimes(path.join(w.arbeit, "Claude", "alpha"), alt, alt);
    await fs.utimes(path.join(w.arbeit, "Claude", "beta"), alt, alt);
    let a = await laden();
    expect(a.vorschlaege.map((v) => v.projekt).sort()).toEqual(["alpha", "beta"]);
    expect(a.vorschlagSumme).toBeGreaterThan(0);
    await fs.appendFile(mem("MEMORY.md"), fuell(220).join("\n") + "\n");
    a = await laden();
    expect(a.vorschlaege.length).toBe(2);
    expect(a.vorschlagSumme).toBeNull();
  });
});

describe("K7: Zeilen zählen", () => {
  const befund = async () => {
    const inv = await inventar();
    return (await pruefeKontext(neuerKontext(inv, await projekte(inv)))).map((b) => b.id);
  };
  it.each([
    ["200 Zeilen mit Schlusszeilenende", 200, "\n", 200, false],
    ["200 Zeilen ohne Schlusszeilenende", 200, "", 200, false],
    ["200 Zeilen CRLF mit Schlusszeilenende", 200, "\r\n", 200, false],
    ["201 Zeilen mit Schlusszeilenende", 201, "\n", 201, true],
  ])("%s", async (_n, anzahl, ende, zeilen, abgeschnitten) => {
    await grundbestand();
    const eol = ende === "\r\n" ? "\r\n" : "\n";
    await fs.writeFile(mem("MEMORY.md"), Array.from({ length: anzahl }, (_, i) => `- z${i}`).join(eol) + ende);
    expect((await befund()).includes("kontext-index-abgeschnitten")).toBe(abgeschnitten);
    expect((await laden()).startkontext.memory.auslastung?.zeilen).toBe(zeilen);
  });
});

describe("K8: Skill wurde inzwischen anders eingestellt", () => {
  it("Laden kennzeichnet ihn, Wiederherstellen lässt die Einstellung stehen und entfernt nur den Merker", async () => {
    await grundbestand();
    const settings = path.join(w.claude, "settings.json");
    const e = await archiviere("skill", "mein-skill");
    const vomNutzer = (await lies(settings)).replace('"mein-skill":"off"', '"mein-skill":"name-only"').replace('"mein-skill": "off"', '"mein-skill": "name-only"');
    expect(vomNutzer).toContain("name-only");
    await fs.writeFile(settings, vomNutzer);
    const a = await laden();
    expect(a.eintraege[0]).toMatchObject({ id: e.id, lage: "aufgehoben" });
    expect(a.eintraege[0].hinweis).toMatch(/Nicht mehr archiviert/);
    const r = await post("/api/archiv/zurueck", { id: e.id });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().hinweis).toBe("Der Skill wurde inzwischen anders eingestellt, Einstellung bleibt.");
    expect(await lies(settings)).toBe(vomNutzer);
    expect((await leseListe()).eintraege).toEqual([]);
  });
});

describe("K9: Groß-/Kleinschreibung", () => {
  it.runIf(process.platform === "win32")("anders geschriebene Id nutzt den echten Dateinamen, nichts wird umbenannt", async () => {
    await grundbestand();
    const e = await archiviere("memory", "Project_Beta.md");
    expect(e.name).toBe("project_beta.md");
    expect(await fs.readdir(mem("archiv"))).toContain("project_beta.md");
    expect(await lies(mem("MEMORY.md"))).not.toContain("project_beta.md");
    await zurueck(e.id);
    expect(await fs.readdir(mem(""))).toContain("project_beta.md");
    const p = await archiviere("plan", "PLAN-A.md");
    expect(await fs.readdir(path.join(w.claude, "plans", "archiv"))).toEqual(["plan-a.md"]);
    await zurueck(p.id);
  });
});

describe("K10: Archivordner als Junction", () => {
  it("Archivieren und Wiederherstellen über eine Junction geben 409 und ändern nichts", async () => {
    await grundbestand();
    const aussen = path.join(w.basis, "aussen");
    await fs.mkdir(aussen);
    await fs.symlink(aussen, mem("archiv"), "junction");
    const index = await lies(mem("MEMORY.md"));
    expect((await archivPost("memory", "project_beta.md")).statusCode).toBe(409);
    expect((await app.inject({ url: "/api/archiv/vorschau?art=memory&id=project_beta.md" })).statusCode).toBe(409);
    expect(await fs.readdir(aussen)).toEqual([]);
    expect(await gibtEs(mem("project_beta.md"))).toBe(true);
    expect(await lies(mem("MEMORY.md"))).toBe(index);

    const p = await archiviere("plan", "plan-a.md");
    const aussen2 = path.join(w.basis, "aussen2");
    await fs.mkdir(aussen2);
    await fs.rename(path.join(w.claude, "plans", "archiv", "plan-a.md"), path.join(aussen2, "plan-a.md"));
    await fs.rmdir(path.join(w.claude, "plans", "archiv"));
    await fs.symlink(aussen2, path.join(w.claude, "plans", "archiv"), "junction");
    expect((await post("/api/archiv/zurueck", { id: p.id })).statusCode).toBe(409);
    expect(await fs.readdir(aussen2)).toEqual(["plan-a.md"]);
    expect(await gibtEs(path.join(w.claude, "plans", "plan-a.md"))).toBe(false);
    await fs.unlink(mem("archiv"));
    await fs.unlink(path.join(w.claude, "plans", "archiv"));
  });
});

describe("K11: manipulierte Merkliste", () => {
  it("ungültige Einträge erscheinen als unklar statt 500 und lassen sich verwerfen", async () => {
    await grundbestand();
    const e = await archiviere("plan", "plan-a.md");
    const m = await leseListe();
    const gut = m.eintraege[0];
    m.eintraege.push({ ...gut, id: "aaaaaaaaaaaa", dateien: "x" }, { ...gut, id: "bbbbbbbbbbbb", art: "skill", skillVorher: "evil" }, { ...gut, id: "cccccccccccc", indexzeilen: [{ datei: 1 }] });
    await fs.writeFile(merklistePfad(), JSON.stringify(m));
    const a = await laden();
    expect(a.eintraege.map((x) => [x.id, x.lage]).sort()).toEqual([[e.id, "archiviert"], ["kaputt-0", "unklar"], ["kaputt-1", "unklar"], ["kaputt-2", "unklar"]]);
    expect(a.eintraege.find((x) => x.id === "kaputt-1")?.hinweis).toMatch(/skillVorher/);
    expect((await post("/api/archiv/zurueck", { id: "bbbbbbbbbbbb" })).statusCode).toBe(404);
    expect((await post("/api/archiv/verwerfen", { id: "kaputt-1" })).statusCode).toBe(200);
    const rest = (await leseListe()).eintraege.map((x: { id: string }) => x.id).sort();
    expect(rest).toEqual(["aaaaaaaaaaaa", "cccccccccccc", e.id].sort());
    await zurueck(e.id);
  });

  it("Indexzeile, die nicht auf die zurückgelegte Datei verweist, und unbekannter Skillname: 409 ohne Änderung", async () => {
    await grundbestand();
    const e = await archiviere("memory", "project_beta.md");
    for (const zeile of ["- [Alpha](project_alpha.md): fremd", "Freitext mit [Beta](project_beta.md)", "- [Beta](../project_beta.md): b"]) {
      const m = await leseListe();
      m.eintraege[0].indexzeilen[0].zeile = zeile;
      await fs.writeFile(merklistePfad(), JSON.stringify(m));
      const vorher = await bestand();
      expect((await post("/api/archiv/zurueck", { id: e.id })).statusCode, zeile).toBe(409);
      expect(await bestand()).toEqual(vorher);
    }
    const s = await archiviere("skill", "mein-skill");
    const m = await leseListe();
    m.eintraege.find((x: { id: string }) => x.id === s.id).name = "fremder-skill";
    await fs.writeFile(merklistePfad(), JSON.stringify(m));
    const vorher = await bestand();
    expect((await post("/api/archiv/zurueck", { id: s.id })).statusCode).toBe(409);
    expect(await bestand()).toEqual(vorher);
  });
});

describe("planePfadSetzen", () => {
  it("setzt, fügt ein und entfernt, ohne anderes anzufassen", () => {
    const t = '{\n  "a": 1,\n  "b": {"x": 1}\n}';
    expect(wendeAn(t, planePfadSetzen(t, ["c", "d"], "off"))).toBe('{\n  "a": 1,\n  "b": {"x": 1},\n  "c": {"d":"off"}\n}');
    expect(wendeAn(t, planePfadSetzen(t, ["b", "y"], 2))).toBe('{\n  "a": 1,\n  "b": {"x": 1,"y": 2}\n}');
    expect(wendeAn(t, planePfadSetzen(t, ["a"], undefined))).toBe('{\n  "b": {"x": 1}\n}');
    expect(wendeAn(t, planePfadSetzen(t, ["b"], undefined))).toBe('{\n  "a": 1\n}');
    expect(wendeAn(t, planePfadSetzen(t, ["b", "x"], undefined))).toBe('{\n  "a": 1,\n  "b": {}\n}');
    expect(planePfadSetzen(t, ["a"], 1)).toEqual([]);
    expect(planePfadSetzen(t, ["z"], undefined)).toEqual([]);
    expect(wendeAn("{}", planePfadSetzen("{}", ["k"], "v"))).toBe('{"k": "v"}');
  });
});
