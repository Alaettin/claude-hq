// Einstellbare Pfade: Prüfung beim Schreiben, verzeihendes Lesen, Wirkung auf Projekte, Inventar und Dateizugriff.
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { ladePfade } from "../server/einstellungen.ts";
import { ordnerKennung, setzePfade, wurzeln } from "../server/pfade.ts";
import { projektOrdner, archivOrdner } from "../server/projekte.ts";
import { inventar } from "../server/inventar.ts";
import { pruefePfad } from "../server/sicherheit.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let s: Awaited<ReturnType<typeof baueServer>>;
const datei = () => path.join(w.home, ".claude-hq", "einstellungen.json");
const put = (pfade: unknown) => s.app.inject({ method: "PUT", url: "/api/einstellungen/pfade", headers: keks, payload: { pfade } as object });
const get = async () => (await s.app.inject({ url: "/api/einstellungen/pfade", headers: keks })).json();
const ordner = async (...teile: string[]) => { const p = path.join(w.basis, ...teile); await fs.mkdir(p, { recursive: true }); return p; };

beforeEach(async () => {
  w = await tempWurzeln();
  s = await baueServer({ port: 3250, token: TOKEN, devPorts: [] });
});
afterEach(async () => { await s.app.close(); setzePfade({}); await w.aufraeumen(); });

describe("Pfade: Vorgaben", () => {
  it("ohne Datei gelten die Vorgaben und nichts ist als eigen markiert", async () => {
    const j = await get();
    expect(j.felder.claude).toEqual({ wert: path.join(w.home, ".claude"), vorgabe: path.join(w.home, ".claude"), eigen: false, vorhanden: true });
    expect(j.felder.memory.wert).toBe(path.join(w.home, ".claude", "memory"));
    expect(j.listen.projektwurzeln).toEqual({ werte: [{ pfad: path.join(w.arbeit, "Claude"), vorhanden: true }], vorgabe: [path.join(w.arbeit, "Claude")], eigen: false });
    expect(j.listen.einzelprojekte.werte).toEqual([{ pfad: path.join(w.arbeit, "Codex"), vorhanden: false }]);
    expect(j.archivOrdner).toEqual({ wert: "_Archiv", vorgabe: "_Archiv", eigen: false });
    expect(j.outline.wert).toBe("https://outline.adogan.de");
    expect(j.fest.find((f: { name: string }) => f.name.startsWith("Ordner von Claude HQ")).pfad).toBe(path.join(w.home, ".claude-hq"));
  });

  it("abhängige Vorgaben folgen dem geänderten Claude-Ordner", async () => {
    const neu = await ordner("anderes-claude");
    const j = (await put({ claude: neu })).json();
    expect(j.felder.claude).toMatchObject({ wert: neu, eigen: true, vorgabe: path.join(w.home, ".claude") });
    expect(j.felder.memory).toMatchObject({ wert: path.join(neu, "memory"), eigen: false, vorhanden: false });
    expect(wurzeln().transkripte).toBe(path.join(neu, "projects"));
  });
});

describe("Pfade: Schreiben", () => {
  it("setzt nur die genannten Felder, null stellt die Vorgabe wieder her", async () => {
    const a = await ordner("wurzel-a"), b = await ordner("wurzel-b");
    expect((await put({ projektwurzeln: [a, b], archivOrdner: "Ablage" })).statusCode).toBe(200);
    expect((await put({ outline: "https://wiki.example.org/" })).statusCode).toBe(200);
    let j = await get();
    expect(j.listen.projektwurzeln.werte.map((x: { pfad: string }) => x.pfad)).toEqual([a, b]);
    expect(j.archivOrdner).toMatchObject({ wert: "Ablage", eigen: true });
    expect(j.outline).toMatchObject({ wert: "https://wiki.example.org", eigen: true });
    expect(JSON.parse(await fs.readFile(datei(), "utf8")).pfade).toEqual({ projektwurzeln: [a, b], archivOrdner: "Ablage", outline: "https://wiki.example.org" });

    j = (await put({ projektwurzeln: null, archivOrdner: null })).json();
    expect(j.listen.projektwurzeln).toMatchObject({ eigen: false, werte: [{ pfad: path.join(w.arbeit, "Claude"), vorhanden: true }] });
    expect(j.archivOrdner.eigen).toBe(false);
    expect(JSON.parse(await fs.readFile(datei(), "utf8")).pfade).toEqual({ outline: "https://wiki.example.org" });
  });

  it("lässt das Kopfmodell stehen, und das Kopfmodell lässt die Pfade stehen", async () => {
    const a = await ordner("wurzel-a");
    await s.app.inject({ method: "PUT", url: "/api/einstellungen", headers: keks, payload: { modelle: { chat: "opus" } } });
    await put({ projektwurzeln: [a] });
    await s.app.inject({ method: "PUT", url: "/api/einstellungen", headers: keks, payload: { modelle: { terminal: "haiku" } } });
    expect(JSON.parse(await fs.readFile(datei(), "utf8"))).toEqual({ modelle: { chat: "opus", terminal: "haiku", optimieren: "fable" }, pfade: { projektwurzeln: [a] } });
  });

  it("400 und keine Änderung bei ungültigen Pfaden", async () => {
    const gut = await ordner("wurzel-a");
    await put({ projektwurzeln: [gut] });
    const vorher = await fs.readFile(datei(), "utf8");
    const dateiStattOrdner = path.join(w.basis, "datei.txt");
    await fs.writeFile(dateiStattOrdner, "x");
    // Je Fall der Grund, damit eine entfernte Sperre nicht hinter einer anderen Ablehnung verschwindet
    const anderesLaufwerk = process.platform === "win32" ? "Z:\\" : "/";
    const schlecht: [unknown, RegExp][] = [
      [{ arbeit: "relativ/pfad" }, /absoluter Pfad/],
      [{ arbeit: path.join(w.basis, "gibt-es-nicht") }, /gibt es nicht/],
      [{ arbeit: dateiStattOrdner }, /kein Ordner/],
      [{ arbeit: anderesLaufwerk }, /Laufwerk/],
      [{ arbeit: process.platform === "win32" ? path.join(process.env.SystemRoot!, "System32") : "/usr/bin" }, /Systemordner/],
      [{ arbeit: w.home }, /Benutzerordner/],
      [{ arbeit: path.dirname(w.home) }, /Benutzerordner/],
      [{ claude: path.join(w.home, ".claude-hq") }, /Ordner von Claude HQ/],
      [{ arbeit: await ordner("keykanban") }, /gesperrt/],
      [{ arbeit: await ordner("x", ".env.d", "y") }, /gesperrt/],
      [{ projektwurzeln: "kein-array" }, /Liste/],
      [{ projektwurzeln: [gut, w.home] }, /Benutzerordner/],
      [{ projektwurzeln: Array.from({ length: 21 }, () => gut) }, /höchstens 20/],
      [{ archivOrdner: "../raus" }, /Archivordners/],
      [{ archivOrdner: "a/b" }, /Archivordners/],
      [{ archivOrdner: "" }, /Archivordners/],
      [{ outline: "http://outline.example.org" }, /https/],
      [{ outline: "https://nutzer:pw@outline.example.org" }, /https/],
      [{ outline: "https://outline.example.org/?q=1" }, /https/],
      [{ outline: "javascript:alert(1)" }, /https/],
      [{ unbekannt: gut }, /Unbekannter Pfad/],
      [{ claudeJson: gut }, /Unbekannter Pfad/],
      [{ hq: gut }, /Unbekannter Pfad/],
    ];
    for (const [p, muster] of schlecht) {
      const r = await put(p);
      expect([JSON.stringify(p), r.statusCode]).toEqual([JSON.stringify(p), 400]);
      expect(r.json().fehler).toMatch(muster);
    }
    expect((await s.app.inject({ method: "PUT", url: "/api/einstellungen/pfade", headers: keks, payload: { pfade: {}, extra: 1 } })).statusCode).toBe(400);
    expect(await fs.readFile(datei(), "utf8")).toBe(vorher);
    expect(wurzeln().projektwurzeln).toEqual([gut]);
  });

  it("ein ungültiges Feld verwirft auch die gültigen derselben Anfrage", async () => {
    const gut = await ordner("wurzel-a");
    expect((await put({ projektwurzeln: [gut], outline: "http://unsicher.example.org" })).statusCode).toBe(400);
    expect(wurzeln().projektwurzeln).toEqual([path.join(w.arbeit, "Claude")]);
  });

  it("der Ordner für freie Chats darf fehlen, sein Elternordner nicht", async () => {
    const eltern = await ordner("frei-eltern");
    expect((await put({ frei: path.join(eltern, "neu") })).statusCode).toBe(200);
    expect(wurzeln().frei).toBe(path.join(eltern, "neu"));
    expect((await put({ frei: path.join(w.basis, "fehlt", "neu") })).statusCode).toBe(400);
  });

  it("doppelte Listeneinträge fallen zusammen", async () => {
    const a = await ordner("wurzel-a");
    const j = (await put({ projektwurzeln: [a, a + path.sep, a.toUpperCase()] })).json();
    expect(j.listen.projektwurzeln.werte).toHaveLength(1);
  });
});

describe("Pfade: Lesen verzeiht", () => {
  it("ungültige Einträge in der Datei fallen je Feld weg, gültige bleiben", async () => {
    const gut = await ordner("wurzel-a");
    await fs.mkdir(path.dirname(datei()), { recursive: true });
    await fs.writeFile(datei(), JSON.stringify({ pfade: {
      arbeit: w.home, claude: 7, memory: "relativ", projektwurzeln: [gut, path.parse(w.basis).root, 3], einzelprojekte: "x",
      archivOrdner: "../x", outline: "http://x.example.org", fremd: gut,
    } }));
    await ladePfade();
    const x = wurzeln();
    expect(x.arbeit).toBe(w.arbeit);
    expect(x.claude).toBe(path.join(w.home, ".claude"));
    expect(x.memory).toBe(path.join(w.home, ".claude", "memory"));
    expect(x.projektwurzeln).toEqual([gut]);
    expect(x.einzelprojekte).toEqual([path.join(w.arbeit, "Codex")]);
    expect(x.archivOrdner).toBe("_Archiv");
    expect(x.outline).toBe("https://outline.adogan.de");
  });

  it("kaputte Datei: Vorgaben", async () => {
    await fs.mkdir(path.dirname(datei()), { recursive: true });
    await fs.writeFile(datei(), "{ kaputt");
    await ladePfade();
    expect(wurzeln().projektwurzeln).toEqual([path.join(w.arbeit, "Claude")]);
  });

  it("gesetzte Pfade gelten nur für den Home-Ordner, für den sie gesetzt wurden", async () => {
    const gut = await ordner("wurzel-a");
    await put({ projektwurzeln: [gut] });
    const zweite = await tempWurzeln();
    try {
      expect(wurzeln().projektwurzeln).toEqual([path.join(zweite.arbeit, "Claude")]);
    } finally { await zweite.aufraeumen(); }
    expect(wurzeln().projektwurzeln).toEqual([gut]);
  });
});

describe("Pfade: Wirkung", () => {
  it("Projekte kommen aus allen Projektwurzeln und den Einzelprojekten, ohne Archivordner und freien Ordner", async () => {
    const a = await ordner("wurzel-a"), b = await ordner("wurzel-b"), einzeln = await ordner("solo");
    for (const p of [[a, "eins"], [a, "Ablage", "alt"], [a, "_frei"], [a, ".versteckt"], [b, "zwei"], [b, "Ablage", "uralt"]]) await fs.mkdir(path.join(...p), { recursive: true });
    await put({ projektwurzeln: [a, b], einzelprojekte: [einzeln, path.join(a, "eins")], archivOrdner: "Ablage", frei: path.join(a, "_frei") });
    expect((await projektOrdner()).map((o) => o.name).sort()).toEqual(["eins", "solo", "zwei"]);
    expect((await archivOrdner()).map((o) => o.name).sort()).toEqual(["alt", "uralt"]);
  });

  it("der Gesamtstand folgt der Änderung sofort (Cache verworfen)", async () => {
    const stand = async () => (await s.app.inject({ url: "/api/stand", headers: keks })).json();
    expect((await stand()).projekte.map((p: { name: string }) => p.name)).toEqual(["projekt"]);
    const a = await ordner("wurzel-a");
    await fs.mkdir(path.join(a, "neues"));
    await put({ projektwurzeln: [a], einzelprojekte: [] });
    const st = await stand();
    expect(st.projekte.map((p: { name: string }) => p.name)).toEqual(["neues"]);
    expect(st.pfade).toMatchObject({ projektwurzeln: [a], einzelprojekte: [], archivOrdner: "_Archiv" });
  });

  it("das Inventar findet CLAUDE.md in einer Wurzel außerhalb des Arbeitsordners, mit Kurzname", async () => {
    const a = await ordner("draussen", "Sammlung");
    await fs.mkdir(path.join(a, "eins"));
    await fs.writeFile(path.join(a, "eins", "CLAUDE.md"), "# Eins\n");
    await fs.writeFile(path.join(w.arbeit, "Claude", "projekt", "CLAUDE.md"), "# Projekt\n");
    await put({ projektwurzeln: [path.join(w.arbeit, "Claude"), a] });
    const regeln = (await inventar()).filter((d) => d.gruppe === "projekte").map((d) => d.projekt).sort();
    expect(regeln).toEqual(["Claude/projekt", "Sammlung/eins"]);
    expect(ordnerKennung(path.join(a, "eins"))).toBe("Sammlung/eins");
  });

  it("Dateizugriff: eine neue Wurzel ist erlaubt, nach dem Zurücksetzen wieder gesperrt", async () => {
    const a = await ordner("draussen", "Sammlung");
    const md = path.join(a, "CLAUDE.md");
    await fs.writeFile(md, "x");
    await expect(pruefePfad(md, "lesen")).rejects.toMatchObject({ status: 403 });
    await put({ projektwurzeln: [a] });
    expect(await pruefePfad(md, "lesen")).toBe(await fs.realpath(md));
    // Der Nachbarordner der Wurzel bleibt gesperrt
    const nachbar = path.join(w.basis, "draussen", "CLAUDE.md");
    await fs.writeFile(nachbar, "x");
    await expect(pruefePfad(nachbar, "lesen")).rejects.toMatchObject({ status: 403 });
    await put({ projektwurzeln: null });
    await expect(pruefePfad(md, "lesen")).rejects.toMatchObject({ status: 403 });
  });

  it("ein Chat startet in einer neuen Projektwurzel, außerhalb nicht", async () => {
    const a = await ordner("draussen", "Sammlung");
    await fs.mkdir(path.join(a, "eins"));
    const start = (o: string) => s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "powershell", ordner: o } });
    expect((await start(path.join(a, "eins"))).statusCode).toBe(403);
    await put({ projektwurzeln: [a] });
    const r = await start(path.join(a, "eins"));
    expect(r.statusCode).toBe(200);
    await s.app.inject({ method: "DELETE", url: `/api/terminals/${r.json().id}`, headers: keks });
    expect((await start(path.join(w.basis, "draussen"))).statusCode).toBe(403);
  });
});

describe("Pfade: Umwege an der Sperre vorbei", () => {
  const win = process.platform === "win32";
  const verknuepfung = async (ziel: string, ...teile: string[]) => { const p = path.join(w.basis, ...teile); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.symlink(ziel, p, "junction"); return p; };

  it.runIf(win)("Netz- und Gerätepfade und alternative Datenströme werden abgelehnt", async () => {
    const gut = await ordner("draussen");
    const faelle: [string, RegExp][] = [
      ["\\\\?\\" + w.home, /Netz- oder Gerätepfad/],
      ["\\\\.\\" + w.home, /Netz- oder Gerätepfad/],
      ["\\\\localhost\\C$\\Users", /Netz- oder Gerätepfad/],
      ["\\\\?\\" + gut, /Netz- oder Gerätepfad/],
      [gut + "::$INDEX_ALLOCATION", /Doppelpunkt/],
    ];
    for (const [p, muster] of faelle) {
      const r = await put({ einzelprojekte: [p] });
      expect([p, r.statusCode]).toEqual([p, 400]);
      expect(r.json().fehler).toMatch(muster);
    }
  });

  it("eine Verknüpfung auf den Benutzerordner wird beim Schreiben abgelehnt", async () => {
    const link = await verknuepfung(w.home, "arbeit", "link");
    const r = await put({ einzelprojekte: [link] });
    expect(r.statusCode).toBe(400);
    expect(r.json().fehler).toMatch(/Verknüpfung/);
    expect(wurzeln().einzelprojekte).not.toContain(link);
  });

  it("aus einer manipulierten Einstellungsdatei fällt die Verknüpfung beim Lesen weg", async () => {
    const link = await verknuepfung(w.home, "draussen", "link");
    const gut = await ordner("draussen", "echt");
    await fs.mkdir(path.dirname(datei()), { recursive: true });
    await fs.writeFile(datei(), JSON.stringify({ pfade: { einzelprojekte: [link, gut], claude: link } }));
    await ladePfade();
    expect(wurzeln().einzelprojekte).toEqual([gut]);
    expect(wurzeln().claude).toBe(path.join(w.home, ".claude"));
  });

  it("auch eine schon gesetzte Wurzel gibt über eine Verknüpfung weder Benutzerordner noch HQ-Ordner frei", async () => {
    const link = await verknuepfung(w.home, "draussen", "link");
    const gut = await ordner("draussen", "echt");
    await fs.writeFile(path.join(gut, "CLAUDE.md"), "x");
    await fs.writeFile(path.join(w.home, "geheim.json"), "{}");
    await fs.mkdir(path.join(w.home, ".claude-hq"), { recursive: true });
    // Am Schreibweg vorbei gesetzt: so wirkt eine Verknüpfung, die erst nach dem Speichern umgebogen wurde
    setzePfade({ einzelprojekte: [link, gut] });
    await expect(pruefePfad(path.join(w.home, "geheim.json"), "lesen")).rejects.toMatchObject({ status: 403 });
    await expect(pruefePfad(path.join(link, "geheim.json"), "lesen")).rejects.toMatchObject({ status: 403 });
    await expect(pruefePfad(path.join(w.home, ".claude-hq", "einstellungen.json"), "schreiben")).rejects.toMatchObject({ status: 403 });
    // Kontrolle: die echte Wurzel daneben bleibt erlaubt
    expect(await pruefePfad(path.join(gut, "CLAUDE.md"), "lesen")).toBe(await fs.realpath(path.join(gut, "CLAUDE.md")));
    const start = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "powershell", ordner: w.home } });
    expect(start.statusCode).toBe(403);
  });

  it("das Inventar betritt keinen gesperrten Ordner", async () => {
    const p = await ordner("arbeit", "Claude", "keykanban");
    await fs.writeFile(path.join(p, "CLAUDE.md"), "# geheim");
    const kontrolle = await ordner("arbeit", "Claude", "offen");
    await fs.writeFile(path.join(kontrolle, "CLAUDE.md"), "# offen");
    const pfade = (await inventar()).map((d) => d.pfad);
    expect(pfade).toContain(path.join(kontrolle, "CLAUDE.md"));
    expect(pfade).not.toContain(path.join(p, "CLAUDE.md"));
  });
});
