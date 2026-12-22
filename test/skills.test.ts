import fs from "node:fs/promises";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { skillRouten } from "../server/skills.ts";
import { gesamtstand } from "../server/stand.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let app: FastifyInstance;

const SETTINGS = '{\n  "model": "opus",\n  "permissions": {\n    "allow": ["Bash(ls)"]\n  },\n  "skillOverrides": {\n    "alt": "off"\n  }\n}\n';
const settings = () => path.join(w.claude, "settings.json");
const lies = () => fs.readFile(settings(), "utf8");
const post = (payload: unknown) => app.inject({ method: "POST", url: "/api/skills/zustand", payload: payload as object });

async function skill(name: string, ordner = path.join(w.claude, "skills")) {
  await fs.mkdir(path.join(ordner, name), { recursive: true });
  await fs.writeFile(path.join(ordner, name, "SKILL.md"), `---\nname: ${name}\ndescription: Beschreibung von ${name}\n---\n\nText\n`);
}

beforeEach(async () => {
  w = await tempWurzeln();
  for (const n of ["alt", "eins", "zwei", "drei"]) await skill(n);
  await skill("fremd", path.join(w.claude, "skills", "synced", "konto"));
  await fs.writeFile(settings(), SETTINGS);
  app = Fastify();
  await skillRouten(app);
});
afterEach(async () => { await app.close(); await w.aufraeumen(); });

describe("Skill-Zustand", () => {
  it("setzt zwei Namen in einem Vorgang auf off und lässt den Rest zeichengleich", async () => {
    const r = await post({ namen: ["eins", "zwei"], zustand: "off" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ zustaende: { eins: "off", zwei: "off" } });
    expect(await lies()).toBe(SETTINGS.replace('"alt": "off"', '"alt": "off",\n    "eins": "off",\n    "zwei": "off"'));
  });

  it("on entfernt den Eintrag; fehlt er schon, ist das kein Fehler", async () => {
    const r = await post({ namen: ["alt", "eins"], zustand: "on" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ zustaende: { alt: "on", eins: "on" } });
    const j = JSON.parse(await lies());
    expect(j.skillOverrides).toEqual({});
    expect(j.model).toBe("opus");
    expect(j.permissions).toEqual({ allow: ["Bash(ls)"] });
  });

  it("user-invocable-only wird geschrieben, ohne settings.json entsteht sie", async () => {
    await fs.rm(settings());
    const r = await post({ namen: ["drei", "fremd"], zustand: "user-invocable-only" });
    expect(r.json()).toEqual({ zustaende: { drei: "user-invocable-only", fremd: "user-invocable-only" } });
    expect(JSON.parse(await lies())).toEqual({ skillOverrides: { drei: "user-invocable-only", fremd: "user-invocable-only" } });
  });

  it("409 mit Namensliste, wenn settings.local.json einen eigenen Wert hat; nichts wird geschrieben", async () => {
    await fs.writeFile(path.join(w.claude, "settings.local.json"), '{"skillOverrides":{"zwei":"name-only"}}');
    const r = await post({ namen: ["eins", "zwei"], zustand: "off" });
    expect(r.statusCode).toBe(409);
    expect(r.json().namen).toEqual(["zwei"]);
    expect(await lies()).toBe(SETTINGS);
  });

  it("400 bei unbekanntem Skill, leerer Liste und unbekanntem Zustand", async () => {
    const r = await post({ namen: ["eins", "gibtsnicht"], zustand: "off" });
    expect(r.statusCode).toBe(400);
    expect(r.json().namen).toEqual(["gibtsnicht"]);
    expect((await post({ namen: [], zustand: "off" })).statusCode).toBe(400);
    expect((await post({ namen: ["eins"], zustand: "kaputt" })).statusCode).toBe(400);
    expect((await post({ namen: "eins", zustand: "off" })).statusCode).toBe(400);
    expect(await lies()).toBe(SETTINGS);
  });

  it("kaputte settings.json wird nicht angefasst (409)", async () => {
    await fs.writeFile(settings(), "{ kaputt");
    expect((await post({ namen: ["eins"], zustand: "off" })).statusCode).toBe(409);
    expect(await lies()).toBe("{ kaputt");
  });

  it("skillOverrides, das kein Objekt ist, gibt 409 und schreibt nichts", async () => {
    for (const wert of ['"off"', "[]", "null", "3"]) {
      const roh = `{\n  "model": "opus",\n  "skillOverrides": ${wert}\n}\n`;
      await fs.writeFile(settings(), roh);
      const r = await post({ namen: ["eins"], zustand: "off" });
      expect(r.statusCode).toBe(409);
      // Die Prüfung in skills.ts greift zuerst; json-spanne.ts würde es als zweite Sperre ebenfalls ablehnen
      expect(r.json().fehler).toMatch(/^skillOverrides in settings\.json ist kein Objekt/);
      expect(await lies()).toBe(roh);
    }
  });

  it("eine leere settings.json (auch nur Leerraum oder BOM) gilt wie eine fehlende", async () => {
    for (const roh of ["", "  \n\t\n", "\uFEFF"]) {
      await fs.writeFile(settings(), roh);
      const r = await post({ namen: ["eins", "zwei"], zustand: "off" });
      expect(r.statusCode).toBe(200);
      expect(JSON.parse(await lies())).toEqual({ skillOverrides: { eins: "off", zwei: "off" } });
    }
    await fs.writeFile(settings(), " \n");
    expect((await post({ namen: ["eins"], zustand: "on" })).statusCode).toBe(200);
    expect(await lies()).toBe(" \n");
  });

  it("der Gesamtstand liefert die Skill-Liste für die Bibliothek", async () => {
    await fs.writeFile(path.join(w.claude, "settings.local.json"), '{"skillOverrides":{"zwei":"off"}}');
    const st = await gesamtstand();
    const f = (n: string) => st.skills.find((x) => x.name === n)!;
    expect(f("alt")).toMatchObject({ eigene: true, zustand: "off", tokensJetzt: 0, lokalGesperrt: false, beschreibung: "Beschreibung von alt" });
    expect(f("alt").tokensVoll).toBeGreaterThan(0);
    expect(f("eins")).toMatchObject({ zustand: "on", lokalGesperrt: false });
    expect(f("eins").tokensJetzt).toBe(f("eins").tokensVoll);
    expect(f("fremd").eigene).toBe(false);
    expect(f("zwei")).toMatchObject({ zustand: "off", lokalGesperrt: true });
  });
});

describe("Skill-Inhalt", () => {
  const ordner = (n: string) => path.join(w.claude, "skills", n);
  const md = (n: string) => path.join(ordner(n), "SKILL.md");
  const inhalt = (pfad: string) => app.inject({ method: "GET", url: "/api/skills/inhalt", query: { pfad } });
  const datei = (pfad: string, d: string) => app.inject({ method: "GET", url: "/api/skills/datei", query: { pfad, datei: d } });

  beforeEach(async () => {
    await fs.writeFile(md("eins"), "---\nname: eins\ndescription: Beschreibung von eins\nallowed-tools: Read, Grep\nmetadata:\n  version: 2\n---\n\n# Eins\n\nAnleitung\n");
    await fs.mkdir(path.join(ordner("eins"), "scripts"), { recursive: true });
    await fs.mkdir(path.join(ordner("eins"), "node_modules", "x"), { recursive: true });
    await fs.writeFile(path.join(ordner("eins"), "scripts", "lauf.py"), "print('hallo')\n");
    await fs.writeFile(path.join(ordner("eins"), "node_modules", "x", "index.js"), "x");
    await fs.writeFile(path.join(ordner("eins"), ".env"), "GEHEIM=1\n");
    await fs.writeFile(path.join(ordner("eins"), "bild.bin"), Buffer.from([1, 2, 0, 3]));
  });

  it("liefert alle Frontmatter-Felder, den Text ohne Frontmatter und die Dateien des Ordners", async () => {
    const r = await inhalt(md("eins"));
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ name: "eins", eigene: true, abgeschnitten: false, text: "\n# Eins\n\nAnleitung\n" });
    expect(j.felder).toEqual([["name", "eins"], ["description", "Beschreibung von eins"], ["allowed-tools", "Read, Grep"], ["metadata.version", "2"]]);
    expect(j.dateien.map((d: { rel: string }) => d.rel)).toEqual(["bild.bin", "SKILL.md", "scripts/lauf.py"]);
  });

  it("kennzeichnet einen synchronisierten Skill als nicht eigenen", async () => {
    const r = await inhalt(path.join(w.claude, "skills", "synced", "konto", "fremd", "SKILL.md"));
    expect(r.json()).toMatchObject({ name: "fremd", eigene: false });
  });

  it("404 für einen Pfad, den das Inventar nicht als Skill kennt", async () => {
    expect((await inhalt(path.join(w.claude, "settings.json"))).statusCode).toBe(404);
    expect((await inhalt(path.join(w.claude, "skills", "gibtsnicht", "SKILL.md"))).statusCode).toBe(404);
    expect((await inhalt("")).statusCode).toBe(400);
  });

  it("liest eine Datei aus dem Skill-Ordner", async () => {
    const r = await datei(md("eins"), "scripts/lauf.py");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ rel: "scripts/lauf.py", groesse: 15, text: "print('hallo')\n", grund: null });
  });

  it("403 beim Ausbruch aus dem Skill-Ordner, auch in den Nachbar-Skill", async () => {
    for (const d of ["../zwei/SKILL.md", "../../settings.json", "scripts/../../zwei/SKILL.md", "."]) {
      const r = await datei(md("eins"), d);
      expect([d, r.statusCode]).toEqual([d, 403]);
    }
  });

  it("400 bei absolutem Pfad", async () => {
    expect((await datei(md("eins"), settings())).statusCode).toBe(400);
  });

  it("403 für .env, und die Liste zeigt sie nicht", async () => {
    expect((await datei(md("eins"), ".env")).statusCode).toBe(403);
    expect((await inhalt(md("eins"))).json().dateien.some((d: { rel: string }) => d.rel === ".env")).toBe(false);
  });

  it("folgt keiner Verknüpfung nach außen", async () => {
    const aussen = path.join(w.basis, "aussen");
    await fs.mkdir(aussen);
    await fs.writeFile(path.join(aussen, "geheim.txt"), "geheim");
    // Junction braucht unter Windows keine Sonderrechte
    await fs.symlink(aussen, path.join(ordner("eins"), "link"), "junction");
    expect((await datei(md("eins"), "link/geheim.txt")).statusCode).toBe(403);
    expect((await inhalt(md("eins"))).json().dateien.some((d: { rel: string }) => d.rel.startsWith("link"))).toBe(false);
  });

  it("liefert Binärdateien und zu große Dateien ohne Inhalt, mit Grund", async () => {
    expect((await datei(md("eins"), "bild.bin")).json()).toEqual({ rel: "bild.bin", groesse: 4, text: null, grund: "binaer" });
    await fs.writeFile(path.join(ordner("eins"), "gross.txt"), "x".repeat(200_001));
    expect((await datei(md("eins"), "gross.txt")).json()).toEqual({ rel: "gross.txt", groesse: 200_001, text: null, grund: "zu-gross" });
  });

  it("schneidet die Dateiliste bei 300 Einträgen ab und sagt es", async () => {
    await fs.mkdir(path.join(ordner("zwei"), "viele"));
    await Promise.all(Array.from({ length: 305 }, (_, i) => fs.writeFile(path.join(ordner("zwei"), "viele", `d${i}.txt`), "")));
    const j = (await inhalt(md("zwei"))).json();
    expect(j.dateien).toHaveLength(300);
    expect(j.abgeschnitten).toBe(true);
  });
});
