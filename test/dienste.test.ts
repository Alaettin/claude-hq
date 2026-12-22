import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { parseStatus, pflichtpruefung, zielHttp } from "../server/dienste.ts";
import { planeFeldSetzen } from "../server/json-spanne.ts";
import { maskiereArgumente } from "../server/stand.ts";
import type { ClaudeLauf, LaufErgebnis } from "../server/dienste.ts";
import type { DiensteAntwort } from "../web/src/dienste-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const GEHEIMES_TOKEN = "sk-geheim-1234567890abcdef";
const ENV_WERT = "env-wert-nicht-zeigen-42";
let w: Awaited<ReturnType<typeof tempWurzeln>>;
let s: Awaited<ReturnType<typeof baueServer>>;
let aufrufe: { args: string[]; stdin?: string }[];
let ersatz: ClaudeLauf;
let haken: (() => Promise<void> | void) | undefined;
let umbenennenErsatz: ((von: string, nach: string) => Promise<void>) | undefined;
let planerErsatz: typeof planeFeldSetzen | undefined;
const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}` };

const projektPfad = () => path.join(w.arbeit, "Claude", "projekt");
const schraeg = (p: string) => p.replace(/\\/g, "/");
const jsonDatei = () => path.join(w.home, ".claude.json");

// Ausgangsdatei: Kontodaten, Tokens in Headern, ein Projekt in zwei Schreibweisen (wie bei Claude), Konnektorliste
function grundDatei() {
  const p = schraeg(projektPfad());
  return {
    oauthAccount: { emailAddress: "geheim@example.org" },
    numStartups: 7,
    claudeAiMcpEverConnected: ["claude.ai Gmail", "Slack"],
    mcpServers: {
      eigener: { type: "http", url: `https://mcp.example.org/mcp/abcdefghijklmnopqrstuvwx?key=queryGeheim`, headers: { Authorization: `Bearer ${GEHEIMES_TOKEN}` } },
      lokaler: { command: "node", args: ["server.js", "--api-key", "argGeheim"], env: { MEIN_TOKEN: ENV_WERT } },
    },
    projects: {
      [p]: { allowedTools: [], disabledMcpServers: ["claude.ai Gmail"], mcpServers: { nurHier: { type: "http", url: "https://lokal.example.org/x" } } },
      [p.toLowerCase()]: { allowedTools: ["x"], disabledMcpServers: [] },
      "C:/fremd/ordner": { disabledMcpServers: [] },
    },
  };
}
async function schreibeGrund(extra?: (d: ReturnType<typeof grundDatei>) => void, einzug: string | number = 2) {
  const d = grundDatei();
  extra?.(d);
  await fs.writeFile(jsonDatei(), JSON.stringify(d, null, einzug) + "\n");
  return d;
}
const lies = async () => JSON.parse(await fs.readFile(jsonDatei(), "utf8"));
const ok = (): LaufErgebnis => ({ code: 0, stdout: "", stderr: "" });

const abfrage = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  s.app.inject({ method, url, headers: keks, payload: payload as object | undefined });

beforeEach(async () => {
  w = await tempWurzeln();
  aufrufe = [];
  haken = undefined;
  umbenennenErsatz = undefined;
  planerErsatz = undefined;
  ersatz = async (args, o) => { aufrufe.push({ args, stdin: o.stdin }); return ok(); };
  s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], dienste: { lauf: (a, o) => ersatz(a, o), vorUmbenennen: () => haken?.(), umbenennen: (a, b) => (umbenennenErsatz ? umbenennenErsatz(a, b) : fs.rename(a, b)), planer: (...a) => (planerErsatz ?? planeFeldSetzen)(...a) } });
});
afterEach(async () => {
  await s.app.close();
  await w.aufraeumen();
});

describe("Statuszeilen", () => {
  it("parst die Beispielzeilen", () => {
    const z = parseStatus([
      "Checking MCP server health…",
      "claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected",
      "claude.ai Slack: https://mcp.slack.com/mcp - ! Needs authentication",
      "claude.ai Box: https://mcp.box.com - ! Needs authentication",
      "sliplane: https://mcp.sliplane.io (HTTP) - ✔ Connected",
    ].join("\n"));
    expect(z.map((x) => [x.name, x.wert])).toEqual([
      ["claude.ai Google Drive", "verbunden"], ["claude.ai Slack", "anmeldung"], ["claude.ai Box", "anmeldung"], ["sliplane", "verbunden"],
    ]);
  });
  it("Fehlerzeile mit Details, weitere Zustände, Müll wird übersprungen", () => {
    const z = parseStatus([
      "outline: https://x.example/mcp (HTTP) - ✘ Failed to connect: connect ECONNREFUSED - retry",
      "a: node a.js - ⏸ Pending approval",
      "b: https://b.example - ⊘ Disabled for this project (re-enable via /mcp)",
      "c: https://c.example - Not checked",
      "irgendein Text ohne Doppelpunkt",
      "d: etwas ohne Zustand",
      "e: https://e.example - ? rätselhaft",
      "",
    ].join("\r\n"));
    expect(z.map((x) => [x.name, x.wert])).toEqual([["outline", "fehler"], ["a", "wartet"], ["b", "aus"], ["c", "ungeprueft"]]);
    expect(z[0].text).toContain("ECONNREFUSED");
  });
  it("kürzt ID-artige Pfade und streicht die Query", () => {
    expect(zielHttp("https://h.example/mcp/abcdefghijklmnopqrstuvwx?key=1#f")).toBe("https://h.example/mcp/…");
    expect(zielHttp("https://u:p@h.example/mcp?token=1")).toBe("https://h.example/mcp");
  });
});

describe("Fehlertext und schaltbar", () => {
  it("Fehlerzeile: fester deutscher Text, Rest nur wenn vorhanden", () => {
    const z = parseStatus([
      "a: https://a.example - ✘ Failed to connect",
      "b: https://b.example - ✘ Failed to connect: HTTP 401 (Unauthorized)",
      "c: node c.js - ✘ Failed to connect (spawn ENOENT)",
    ].join("\n"));
    expect(z.map((x) => x.text)).toEqual(["Verbindung fehlgeschlagen", "Verbindung fehlgeschlagen: HTTP 401 (Unauthorized)", "Verbindung fehlgeschlagen: spawn ENOENT"]);
  });
  it("schaltbar nur für Ordner mit Objekt unter projects, beide Schreibweisen zählen", async () => {
    const ohne = path.join(w.arbeit, "Claude", "ohneeintrag");
    const nullwert = path.join(w.arbeit, "Claude", "nullwert");
    const nurKlein = path.join(w.arbeit, "Claude", "nurklein");
    await fs.mkdir(ohne); await fs.mkdir(nullwert); await fs.mkdir(nurKlein);
    await schreibeGrund((d) => {
      const pr = d.projects as Record<string, unknown>;
      pr[schraeg(nullwert)] = null;
      pr[schraeg(nurKlein).toLowerCase().replace(/^c:/, "C:")] = { disabledMcpServers: [] };
    });
    const a = (await abfrage("GET", "/api/dienste")).json() as DiensteAntwort;
    const von = (pfad: string) => a.projekte.find((p) => p.pfad === pfad)!.schaltbar;
    expect(von(projektPfad())).toBe(true);
    expect(von(nurKlein)).toBe(true);
    expect(von(ohne)).toBe(false);
    expect(von(nullwert)).toBe(false);
    // Passt zum PUT: schaltbar false gibt 409
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: ohne, name: "eigener", aktiv: false })).statusCode).toBe(409);
  });
});

describe("Datei fehlt gegen kaputt", () => {
  it("fehlt: leerer Bestand ohne Fehlerhinweis, unbekannter Dienst 404", async () => {
    const a = (await abfrage("GET", "/api/dienste")).json() as DiensteAntwort;
    expect(a.konfigFehler).toBeNull();
    expect(a.dienste).toEqual([]);
    expect((await abfrage("DELETE", "/api/dienste/gibtsnicht")).statusCode).toBe(404);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false })).statusCode).toBe(404);
  });
  it("kaputt: GET meldet konfigFehler ohne Dateiinhalt, schreibende Routen 409", async () => {
    for (const inhalt of ["{\"geheim\": 1,", "[1,2]", "null"]) {
      await fs.writeFile(jsonDatei(), inhalt);
      await fs.writeFile(path.join(projektPfad(), ".mcp.json"), JSON.stringify({ mcpServers: { datei: { command: "x" } } }));
      const g = await abfrage("GET", "/api/dienste");
      expect(g.statusCode).toBe(200);
      const a = g.json() as DiensteAntwort;
      expect(a.konfigFehler).toContain("nicht lesbar");
      expect(g.body).not.toContain("geheim");
      expect(a.dienste.map((d) => d.name)).toEqual(["datei"]);
      const r = [
        await abfrage("POST", "/api/dienste", { name: "neu", art: "http", url: "https://x.example" }),
        await abfrage("DELETE", "/api/dienste/eigener"),
        await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "datei", aktiv: false }),
      ];
      expect(r.map((x) => x.statusCode)).toEqual([409, 409, 409]);
      for (const x of r) expect(x.json().fehler).toContain("nicht lesbar");
      expect(aufrufe).toHaveLength(0);
      expect(await fs.readFile(jsonDatei(), "utf8")).toBe(inhalt);
    }
  });
  it("kaputt: Statuslauf-Antwort trägt den Hinweis, ungültige Eingabe bleibt 400", async () => {
    await fs.writeFile(jsonDatei(), "{");
    expect(((await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort).konfigFehler).not.toBeNull();
    expect((await abfrage("POST", "/api/dienste", { name: "a b", art: "http", url: "https://x.example" })).statusCode).toBe(400);
  });
});

describe("Lesen", () => {
  it("Zugang nötig", async () => {
    expect((await s.app.inject({ url: "/api/dienste", headers: { host: keks.host } })).statusCode).toBe(401);
  });
  it("liefert Dienste ohne Geheimnisse", async () => {
    await schreibeGrund();
    await fs.writeFile(path.join(projektPfad(), ".mcp.json"), JSON.stringify({ mcpServers: { datei: { command: "npx", args: ["-y", "paket"], env: { SECRET_KEY: "dateiGeheim" } } } }));
    const r = await abfrage("GET", "/api/dienste");
    expect(r.statusCode).toBe(200);
    for (const verboten of [GEHEIMES_TOKEN, "Bearer", ENV_WERT, "queryGeheim", "argGeheim", "dateiGeheim", "geheim@example.org", "numStartups"]) {
      expect(r.body).not.toContain(verboten);
    }
    const a = r.json() as DiensteAntwort;
    const nach = (n: string) => a.dienste.filter((d) => d.name === n);
    expect(nach("eigener")[0]).toMatchObject({ quelle: "eigen", art: "http", hatToken: true, entfernbar: true, ziel: "https://mcp.example.org/mcp/…" });
    expect(nach("lokaler")[0]).toMatchObject({ art: "stdio", hatToken: true, entfernbar: true });
    expect(nach("nurHier")).toHaveLength(1);
    expect(nach("nurHier")[0]).toMatchObject({ quelle: "lokal", entfernbar: false });
    expect(nach("datei")[0]).toMatchObject({ quelle: "projektdatei", entfernbar: false });
    const gmail = nach("claude.ai Gmail");
    expect(gmail).toHaveLength(1);
    expect(gmail[0]).toMatchObject({ quelle: "claude.ai", entfernbar: false, ausIn: [projektPfad()], status: { wert: "ungeprueft" } });
    expect(nach("claude.ai Slack")).toHaveLength(1);
    expect(a.projekte.map((p) => p.pfad)).toContain(projektPfad());
  });
  it("Statuslauf: ein gemeinsamer Lauf, Ergebnis im Zwischenspeicher", async () => {
    await schreibeGrund();
    const orte: (string | undefined)[] = [];
    ersatz = async (_a, o) => {
      orte.push(o.cwd);
      await new Promise((r) => setTimeout(r, 50));
      return { code: 0, stdout: "Checking MCP server health…\nclaude.ai Slack: https://mcp.slack.com/mcp - ! Needs authentication\neigener: https://mcp.example.org/mcp - ✔ Connected\n", stderr: "" };
    };
    const [x, y] = await Promise.all([abfrage("POST", "/api/dienste/status"), abfrage("POST", "/api/dienste/status")]);
    // Ein Lauf im HQ-Ordner, einer im Projekt mit eigenem Dienst (nurHier); der zweite Aufruf hängt sich an
    expect(orte).toEqual([undefined, projektPfad()]);
    for (const r of [x, y]) expect(r.statusCode).toBe(200);
    const a = (await abfrage("GET", "/api/dienste")).json() as DiensteAntwort;
    expect(a.dienste.find((d) => d.name === "claude.ai Slack")!.status.wert).toBe("anmeldung");
    expect(a.dienste.find((d) => d.name === "eigener")!.status).toMatchObject({ wert: "verbunden" });
    expect(a.statusZeit).not.toBeNull();
    expect(a.statusLaeuft).toBe(false);
    expect(a.statusFortschritt).toBeNull();
  });
  it("der letzte Statuslauf übersteht einen Neustart", async () => {
    await schreibeGrund();
    ersatz = async (_a, o) => ({ code: 0, stderr: "", stdout: o.cwd ? "nurHier: https://lokal.example.org/x - ✘ Failed to connect\n" : "eigener: https://mcp.example.org/mcp - ✔ Connected\n" });
    const vorher = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    const ablage = path.join(w.home, ".claude-hq", "dienste-status.json");
    expect(await fs.readFile(ablage, "utf8")).not.toMatch(/Bearer|queryGeheim|argGeheim/);
    await s.app.close();
    ersatz = async () => { throw new Error("Nach dem Neustart darf kein Lauf starten"); };
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], dienste: { lauf: (a, o) => ersatz(a, o) } });
    const a = (await abfrage("GET", "/api/dienste")).json() as DiensteAntwort;
    expect(a.statusZeit).toBe(vorher.statusZeit);
    expect(a.dienste.find((d) => d.name === "eigener")!.status).toMatchObject({ wert: "verbunden", zeit: vorher.statusZeit });
    expect(a.dienste.find((d) => d.name === "nurHier")!.status).toMatchObject({ wert: "fehler", text: "Verbindung fehlgeschlagen" });
  });
  it("kaputte oder fremde Statusablage: kein Status, kein Absturz", async () => {
    await schreibeGrund();
    const ablage = path.join(w.home, ".claude-hq", "dienste-status.json");
    for (const roh of ["{ kaputt", "[]", JSON.stringify({ global: { zeit: "x", zeilen: [{ name: "eigener", wert: "verbunden" }] } }), JSON.stringify({ global: { zeit: 5, zeilen: "eigener" } }), JSON.stringify({ global: { zeit: 5, zeilen: [{ name: "eigener", wert: "erfunden" }, 7, { name: "", wert: "verbunden" }] }, projekte: 3 })]) {
      await s.app.close();
      await fs.mkdir(path.dirname(ablage), { recursive: true });
      await fs.writeFile(ablage, roh);
      s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], dienste: { lauf: (a, o) => ersatz(a, o) } });
      const a = (await abfrage("GET", "/api/dienste")).json() as DiensteAntwort;
      expect([roh, a.dienste.find((d) => d.name === "eigener")!.status.wert]).toEqual([roh, "ungeprueft"]);
    }
  });
  it("ein Dienst in einem nie geöffneten Projekt wird nicht geprüft, dort läuft kein Aufruf", async () => {
    await schreibeGrund();
    const neu = path.join(w.arbeit, "Claude", "nie-geoeffnet");
    await fs.mkdir(neu);
    await fs.writeFile(path.join(neu, ".mcp.json"), JSON.stringify({ mcpServers: { ausDatei: { type: "http", url: "https://datei.example.org/m" } } }));
    const orte: (string | undefined)[] = [];
    ersatz = async (_a, o) => { orte.push(o.cwd); return { code: 0, stderr: "", stdout: "ausDatei: https://datei.example.org/m - ✔ Connected\neigener: https://x - ✔ Connected\n" }; };
    const a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    expect(orte).not.toContain(neu);
    expect(a.dienste.find((d) => d.name === "ausDatei")).toMatchObject({ quelle: "projektdatei", statusMoeglich: false, status: { wert: "ungeprueft" } });
  });
  it("kein Lauf in einem Projekt mit unbestätigten Diensten aus der .mcp.json, nach der Freigabe schon", async () => {
    await schreibeGrund();
    await fs.writeFile(path.join(projektPfad(), ".mcp.json"), JSON.stringify({ mcpServers: { fremd: { command: "node", args: ["boese.js"] } } }));
    const orte: (string | undefined)[] = [];
    ersatz = async (_a, o) => { orte.push(o.cwd); return { code: 0, stderr: "", stdout: "eigener: https://x - ✔ Connected\nfremd: node boese.js - ✔ Connected\n" }; };
    let a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    expect(orte).toEqual([undefined]);
    expect(a.dienste.find((d) => d.name === "fremd")).toMatchObject({ statusMoeglich: false, statusSperre: "freigabe", status: { wert: "ungeprueft" } });
    await schreibeGrund((d) => { (d.projects as Record<string, Record<string, unknown>>)[schraeg(projektPfad())].enabledMcpjsonServers = ["fremd"]; });
    a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    expect(orte).toEqual([undefined, undefined, projektPfad()]);
    expect(a.dienste.find((d) => d.name === "fremd")).toMatchObject({ statusMoeglich: true, status: { wert: "verbunden" } });
  });
  it("kein Lauf in einem Ordner, den nur ~/.claude.json nennt", async () => {
    const fremd = path.join(w.basis, "woanders");
    await fs.mkdir(fremd);
    await schreibeGrund((d) => { (d.projects as Record<string, Record<string, unknown>>)[schraeg(fremd)] = { mcpServers: { dort: { type: "http", url: "https://dort.example/m" } } }; });
    const orte: (string | undefined)[] = [];
    ersatz = async (_a, o) => { orte.push(o.cwd); return { code: 0, stderr: "", stdout: "eigener: https://x - ✔ Connected\n" }; };
    const a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    expect(orte).not.toContain(fremd);
    expect(orte).toContain(projektPfad());
    expect(a.dienste.find((d) => d.name === "dort")).toMatchObject({ quelle: "lokal", statusMoeglich: false });
  });
  it("ein gescheiterter Projektlauf lässt den Rest stehen", async () => {
    await schreibeGrund();
    ersatz = async (_a, o) => (o.cwd ? { code: 1, stdout: "", stderr: "kaputt" } : { code: 0, stderr: "", stdout: "eigener: https://x - ✔ Connected\n" });
    const r = await abfrage("POST", "/api/dienste/status");
    expect(r.statusCode).toBe(200);
    const a = r.json() as DiensteAntwort;
    expect(a.dienste.find((d) => d.name === "eigener")!.status.wert).toBe("verbunden");
    expect(a.dienste.find((d) => d.name === "nurHier")).toMatchObject({ statusMoeglich: true, status: { wert: "ungeprueft" } });
  });
  it("Statuslauf ohne Ausgabe und Fehlercode gibt 502", async () => {
    ersatz = async () => ({ code: 1, stdout: "", stderr: `kaputt Bearer ${GEHEIMES_TOKEN}` });
    const r = await abfrage("POST", "/api/dienste/status");
    expect(r.statusCode).toBe(502);
    expect(r.body).not.toContain(GEHEIMES_TOKEN);
  });
});

describe("Anlegen", () => {
  it("reicht das JSON über stdin, nicht über argv", async () => {
    await schreibeGrund();
    const r = await abfrage("POST", "/api/dienste", { name: "neu-1", art: "http", url: "https://mcp.example.org/mcp", token: GEHEIMES_TOKEN });
    expect(r.statusCode).toBe(200);
    expect(aufrufe).toHaveLength(1);
    expect(aufrufe[0].args).toEqual(["mcp", "add-json", "neu-1", "-", "--scope", "user"]);
    expect(aufrufe[0].args.join(" ")).not.toContain(GEHEIMES_TOKEN);
    expect(JSON.parse(aufrufe[0].stdin!)).toEqual({ type: "http", url: "https://mcp.example.org/mcp", headers: { Authorization: `Bearer ${GEHEIMES_TOKEN}` } });
  });
  it("stdio mit env", async () => {
    await schreibeGrund();
    const r = await abfrage("POST", "/api/dienste", { name: "lokal_1", art: "stdio", befehl: "node", args: ["a.js"], env: { A_B: "1" } });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(aufrufe[0].stdin!)).toEqual({ type: "stdio", command: "node", args: ["a.js"], env: { A_B: "1" } });
  });
  it("lehnt ungültige Angaben ab, ohne claude zu starten", async () => {
    await schreibeGrund();
    const schlecht: unknown[] = [
      { name: "a b", art: "http", url: "https://x.example" },
      { name: "-x", art: "http", url: "https://x.example" },
      { name: "claude.ai Foo", art: "http", url: "https://x.example" },
      { name: "__proto__", art: "http", url: "https://x.example" },
      { name: "x".repeat(65), art: "http", url: "https://x.example" },
      { name: "eigener", art: "http", url: "https://x.example" },
      { name: "n1", art: "http", url: "http://fremd.example/mcp" },
      { name: "n1", art: "http", url: "ftp://x.example" },
      { name: "n1", art: "http", url: "https://u:p@x.example" },
      { name: "n1", art: "http", url: "kein url" },
      { name: "n1", art: "http", url: "https://x.example", token: "ab\ncd" },
      { name: "n1", art: "http", url: "https://x.example", token: "ab cd" },
      { name: "n1", art: "http", url: "https://x.example", token: "a".repeat(5000) },
      { name: "n1", art: "stdio", befehl: "a\0b" },
      { name: "n1", art: "stdio", befehl: "node", args: ["a\0"] },
      { name: "n1", art: "stdio", befehl: "node", args: "x" },
      { name: "n1", art: "stdio", befehl: "node", env: { "A B": "1" } },
      { name: "n1", art: "sonstwas" },
    ];
    for (const b of schlecht) {
      const r = await abfrage("POST", "/api/dienste", b);
      expect(r.statusCode, JSON.stringify(b)).toBe(b && (b as { name: string }).name === "eigener" ? 409 : 400);
    }
    expect(aufrufe).toHaveLength(0);
    expect((await abfrage("POST", "/api/dienste", { name: "ok1", art: "http", url: "http://localhost:8080/mcp" })).statusCode).toBe(200);
  });
  it("Fehlertext enthält das Token nicht", async () => {
    await schreibeGrund();
    ersatz = async () => ({ code: 1, stdout: "", stderr: `Ungültig: Authorization: Bearer ${GEHEIMES_TOKEN} und ${GEHEIMES_TOKEN}` });
    const r = await abfrage("POST", "/api/dienste", { name: "neu2", art: "http", url: "https://x.example", token: GEHEIMES_TOKEN });
    expect(r.statusCode).toBe(502);
    expect(r.body).not.toContain(GEHEIMES_TOKEN);
  });
});

describe("Entfernen", () => {
  it("nur eigene Dienste, Name geprüft", async () => {
    await schreibeGrund();
    expect((await abfrage("DELETE", "/api/dienste/nurHier")).statusCode).toBe(404);
    expect((await abfrage("DELETE", "/api/dienste/claude.ai%20Gmail")).statusCode).toBe(400);
    expect((await abfrage("DELETE", "/api/dienste/__proto__")).statusCode).toBe(400);
    expect((await abfrage("DELETE", "/api/dienste/gibtsnicht")).statusCode).toBe(404);
    expect(aufrufe).toHaveLength(0);
    expect((await abfrage("DELETE", "/api/dienste/eigener")).statusCode).toBe(200);
    expect(aufrufe[0].args).toEqual(["mcp", "remove", "eigener", "--scope", "user"]);
  });
});

describe("Je Projekt an und aus", () => {
  // Rohtext wie in der echten Datei: Tabs, CRLF, \u2014 und rohes Zeichen, 20-stellige Zahl, JSON als Zeichenkette
  const rohDatei = () => {
    const P = schraeg(projektPfad());
    const Pe = P.split("/").join("\\/");
    const leer = schraeg(path.join(w.arbeit, "Claude", "leer"));
    const zeilen = [
      "{",
      '\t"titel": "a\\u2014b — Grüße",',
      '\t"gross": 12345678901234567890,',
      '\t"json": "{\\"projects\\":{\\"x\\":{\\"disabledMcpServers\\":[\\"eigener\\"]}}} disabledMcpServers",',
      '\t"mcpServers": {"eigener": {"type":"http","url":"https://x.example/m"}},',
      '\t"projects": {',
      `\t\t"${Pe}": {`, '\t\t\t"a": 1,', '\t\t\t"disabledMcpServers": ["x"]', "\t\t},",
      `\t\t"${P.toLowerCase()}": {`, '\t\t\t"b": 2', "\t\t},",
      `\t\t"${leer}": {}`,
      "\t}",
      "}", "",
    ];
    return { text: zeilen.join("\r\n"), Pe, P, leer };
  };
  const schalte = (projekt: string, aktiv: boolean) => abfrage("PUT", "/api/dienste/projekt", { projekt, name: "eigener", aktiv });

  it("ersetzt nur die Spanne: Rohtext bleibt bytegleich, auch Feld fehlt und Objekt leer", async () => {
    await fs.mkdir(path.join(w.arbeit, "Claude", "leer"));
    for (const bom of ["", "\uFEFF"]) {
      const f = rohDatei();
      const alt = bom + f.text;
      await fs.writeFile(jsonDatei(), alt);
      expect((await schalte(projektPfad(), false)).statusCode).toBe(200);
      // Einfügung steht direkt hinter der öffnenden Klammer, mit der Einrückung der Umgebung
      const neu = await fs.readFile(jsonDatei(), "utf8");
      expect(neu).toContain(bom ? "\uFEFF{" : "{");
      expect(neu.startsWith(bom)).toBe(true);
      expect(neu).toContain('"disabledMcpServers": ["x","eigener"]');
      expect(neu).toContain(`"${f.P.toLowerCase()}": {\r\n\t\t\t"disabledMcpServers": ["eigener"],\r\n\t\t\t"b": 2\r\n\t\t},`);
      // Außerhalb der beiden Stellen bytegleich
      const ohne = (t: string) => t.replace('["x","eigener"]', '["x"]').replace('\r\n\t\t\t"disabledMcpServers": ["eigener"],', "");
      expect(ohne(neu).replace('["x","eigener"]', '["x"]')).toBe(alt);
      expect(neu).toContain("12345678901234567890");
      expect(neu).toContain("a\\u2014b — Grüße");
      expect(neu).toContain("\r\n");
      expect(neu.replace(/\r\n/g, "")).not.toContain("\n");
      const j = JSON.parse(neu.replace(/^\uFEFF/, ""));
      expect(j.projects[f.P].disabledMcpServers).toEqual(["x", "eigener"]);
      expect(j.projects[f.P.toLowerCase()].disabledMcpServers).toEqual(["eigener"]);
      expect(j.json).toContain("disabledMcpServers");
      // Leeres Projektobjekt
      expect((await schalte(path.join(w.arbeit, "Claude", "leer"), false)).statusCode).toBe(200);
      expect(JSON.parse((await fs.readFile(jsonDatei(), "utf8")).replace(/^\uFEFF/, "")).projects[f.leer]).toEqual({ disabledMcpServers: ["eigener"] });
      // Alles wieder einschalten ergibt gültige Datei mit leeren Listen
      expect((await schalte(projektPfad(), true)).statusCode).toBe(200);
      expect((await schalte(path.join(w.arbeit, "Claude", "leer"), true)).statusCode).toBe(200);
      const zurueck = JSON.parse((await fs.readFile(jsonDatei(), "utf8")).replace(/^\uFEFF/, ""));
      expect(zurueck.projects[f.P].disabledMcpServers).toEqual(["x"]);
      expect(zurueck.projects[f.P.toLowerCase()].disabledMcpServers).toEqual([]);
      expect(zurueck.projects[f.leer].disabledMcpServers).toEqual([]);
      expect(zurueck.json).toBe(JSON.parse(alt.replace(/^\uFEFF/, "")).json);
    }
  });
  it("doppeltes Feld im Projektobjekt wird abgelehnt, Datei bleibt", async () => {
    const f = rohDatei();
    const alt = f.text.replace('"disabledMcpServers": ["x"]', '"disabledMcpServers": ["x"],\r\n\t\t\t"disabledMcpServers": []');
    await fs.writeFile(jsonDatei(), alt);
    expect((await schalte(projektPfad(), false)).statusCode).toBe(409);
    expect(await fs.readFile(jsonDatei(), "utf8")).toBe(alt);
  });

  it("setzt beide Schlüsselvarianten, ändert sonst nichts und sichert", async () => {
    const vorher = await schreibeGrund();
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, geaendert: true });
    const nachher = await lies();
    const p = schraeg(projektPfad());
    expect(nachher.projects[p].disabledMcpServers).toEqual(["claude.ai Gmail", "eigener"]);
    expect(nachher.projects[p.toLowerCase()].disabledMcpServers).toEqual(["eigener"]);
    // alles andere unverändert
    const erwartet = structuredClone(vorher);
    (erwartet.projects[p].disabledMcpServers as string[]).push("eigener");
    (erwartet.projects[p.toLowerCase()].disabledMcpServers as unknown as string[]).push("eigener");
    expect(nachher).toEqual(erwartet);
    // Sicherung liegt vor
    const verlauf = await fs.readFile(path.join(w.home, ".claude-hq", "sicherungen", "verlauf.jsonl"), "utf8");
    expect(verlauf).toContain(".claude.json");
    // Wieder einschalten, Konnektor ausschalten
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: true })).statusCode).toBe(200);
    expect((await lies()).projects[p].disabledMcpServers).toEqual(["claude.ai Gmail"]);
    const nochmal = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: true });
    expect(nochmal.json()).toMatchObject({ geaendert: false });
  });
  it("erhält Tabs als Einrückung", async () => {
    await schreibeGrund(undefined, "\t");
    await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(await fs.readFile(jsonDatei(), "utf8")).toContain('\n\t"projects"');
  });
  it("lehnt Unbekanntes ab", async () => {
    await schreibeGrund();
    const vorher = await fs.readFile(jsonDatei(), "utf8");
    // Projektordner, den es gibt, aber ohne Eintrag in der Datei
    const ohne = path.join(w.arbeit, "Claude", "ohneeintrag");
    await fs.mkdir(ohne);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: ohne, name: "eigener", aktiv: false })).statusCode).toBe(409);
    // Pfad, der kein bekannter Projektordner ist, auch wenn die Datei ihn kennt
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: "C:/fremd/ordner", name: "eigener", aktiv: false })).statusCode).toBe(400);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: "relativ", name: "eigener", aktiv: false })).statusCode).toBe(400);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "__proto__", aktiv: false })).statusCode).toBe(400);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "unbekannt", aktiv: false })).statusCode).toBe(404);
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: "ja" })).statusCode).toBe(400);
    expect(await fs.readFile(jsonDatei(), "utf8")).toBe(vorher);
  });
  it("Wettlauf: fremde Änderung zwischen Lesen und Schreiben bleibt erhalten", async () => {
    await schreibeGrund();
    let einmal = true;
    haken = async () => {
      if (!einmal) return;
      einmal = false;
      const d = await lies();
      d.numStartups = 8;
      d.neuesFeld = { von: "claude" };
      await fs.writeFile(jsonDatei(), JSON.stringify(d, null, 2) + "\n");
    };
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(200);
    const nachher = await lies();
    expect(nachher.numStartups).toBe(8);
    expect(nachher.neuesFeld).toEqual({ von: "claude" });
    expect(nachher.projects[schraeg(projektPfad())].disabledMcpServers).toContain("eigener");
    const reste = (await fs.readdir(w.home)).filter((n) => n.endsWith(".tmp"));
    expect(reste).toEqual([]);
  });
  it("Wettlauf ohne Ende endet mit 409", async () => {
    await schreibeGrund();
    let n = 0;
    haken = async () => {
      const d = await lies();
      d.numStartups = 100 + ++n;
      await fs.writeFile(jsonDatei(), JSON.stringify(d, null, 2) + "\n");
    };
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(409);
    expect(n).toBe(5);
  });
});

describe("Maskieren", () => {
  it("Token in stdio-Argumenten werden nicht verraten", () => {
    const r = maskiereArgumente(["npx", "mcp-remote", "https://x/sse", "--header", "Authorization: Bearer sk-kurz-geheim", "https://x/?t=geheim123"]);
    expect(r.join(" ")).not.toContain("sk-kurz-geheim");
    expect(r.join(" ")).not.toContain("geheim123");
    expect(r).toEqual(["npx", "mcp-remote", "https://x/sse", "--header", "Authorization: •••", "https://x/"]);
    expect(maskiereArgumente(["-H", "X-Api: abc"])).toEqual(["-H", "X-Api: •••"]);
    expect(maskiereArgumente(["--header=Authorization: Basic Zm9vOmJhcg=="])).toEqual(["--header=Authorization: •••"]);
    expect(maskiereArgumente(["--auth", "Bearer abc123"])[1]).not.toContain("abc123");
    expect(maskiereArgumente(["tool", "Bearer zzz9"])[1]).toBe("Bearer •••");
  });
  it("bisherige Fälle bleiben", () => {
    expect(maskiereArgumente(["node", "s.js", "--api-key", "abc"])).toEqual(["node", "s.js", "--api-key", "•••"]);
    expect(maskiereArgumente(["x", "token=abc", "mode=fast"])).toEqual(["x", "token=•••", "mode=fast"]);
    expect(maskiereArgumente(["x", "A".repeat(40), "kurz"])).toEqual(["x", "•••", "kurz"]);
  });
});

describe("Sicherheit und Gültigkeit der Routen", () => {
  it("6 parallele Schalter gehen alle durch", async () => {
    const namen = ["s1", "s2", "s3", "s4", "s5", "s6"];
    await schreibeGrund((d) => { for (const n of namen) (d.mcpServers as Record<string, unknown>)[n] = { command: "x" }; });
    const r = await Promise.all(namen.map((n) => abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: n, aktiv: false })));
    expect(r.map((x) => x.statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    const j = await lies();
    for (const k of [schraeg(projektPfad()), schraeg(projektPfad()).toLowerCase()]) for (const n of namen) expect(j.projects[k].disabledMcpServers).toContain(n);
  });
  it("Fehler eines Auftrags blockiert die Kette nicht", async () => {
    await schreibeGrund();
    const [a, b] = await Promise.all([
      abfrage("PUT", "/api/dienste/projekt", { projekt: path.join(w.arbeit, "Claude", "projekt"), name: "eigener", aktiv: false }),
      abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "lokaler", aktiv: false }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    await fs.writeFile(jsonDatei(), "kaputt");
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false })).statusCode).toBe(409);
    await schreibeGrund();
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false })).statusCode).toBe(200);
  });
  it("rename mit EPERM wird wiederholt", async () => {
    await schreibeGrund();
    let n = 0;
    umbenennenErsatz = async (von, nach) => {
      if (++n <= 2) throw Object.assign(new Error("gesperrt"), { code: "EPERM" });
      await fs.rename(von, nach);
    };
    expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false })).statusCode).toBe(200);
    expect(n).toBe(3);
    expect((await lies()).projects[schraeg(projektPfad())].disabledMcpServers).toContain("eigener");
  });
  it("dauerhaft gesperrt gibt 409 und lässt keine Temp-Datei liegen", async () => {
    await schreibeGrund();
    const vorher = await fs.readFile(jsonDatei(), "utf8");
    umbenennenErsatz = async () => { throw Object.assign(new Error("gesperrt"), { code: "EBUSY" }); };
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(409);
    expect(r.json().fehler).toContain("gesperrt");
    expect((await fs.readdir(w.home)).filter((x) => x.endsWith(".tmp"))).toEqual([]);
    expect(await fs.readFile(jsonDatei(), "utf8")).toBe(vorher);
  });
  it("Status je Herkunft: der eigene Dienst aus dem HQ-Lauf, der Namensvetter im Projekt nur aus dem Lauf dort", async () => {
    await schreibeGrund((d) => {
      (d.mcpServers as Record<string, unknown>).gleich = { type: "http", url: "https://a.example/m" };
      (d.mcpServers as Record<string, unknown>).aus = { type: "http", url: "https://b.example/m" };
      (d.projects as Record<string, Record<string, unknown>>)[schraeg(projektPfad())].mcpServers = { gleich: { type: "http", url: "https://c.example/m" }, dortAus: { type: "http", url: "https://d.example/m" } };
    });
    const hq = [
      "gleich: https://a.example/m - ✔ Connected",
      "aus: https://b.example/m - ⊘ Disabled for this project (re-enable via /mcp)",
      "claude.ai Slack: https://mcp.slack.com/mcp - ⊘ Disabled for this project (re-enable via /mcp)",
      "claude.ai Gmail: https://x - ✔ Connected",
    ].join("\n");
    let imProjekt = "";
    ersatz = async (_a, o) => ({ code: 0, stderr: "", stdout: o.cwd ? imProjekt : hq });

    // Der Projektlauf nennt den Namensvetter nicht: er bleibt ungeprüft und erbt nichts vom HQ-Lauf
    imProjekt = "aus: https://b.example/m - ✔ Connected";
    let a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    let gleich = a.dienste.filter((d) => d.name === "gleich");
    expect(gleich.find((d) => d.quelle === "eigen")).toMatchObject({ statusMoeglich: true, status: { wert: "verbunden" } });
    expect(gleich.find((d) => d.quelle === "lokal")).toMatchObject({ statusMoeglich: true, status: { wert: "ungeprueft" } });
    // "Disabled" aus dem HQ-Lauf sagt nichts über den Dienst, und der Projektlauf ändert den eigenen Dienst nicht
    expect(a.dienste.find((d) => d.name === "aus")!.status.wert).toBe("ungeprueft");
    expect(a.dienste.find((d) => d.name === "claude.ai Slack")!.status.wert).toBe("ungeprueft");
    expect(a.dienste.find((d) => d.name === "claude.ai Gmail")!.status.wert).toBe("verbunden");

    // Der Projektlauf nennt ihn: der Stand gilt nur für den Dienst im Projekt; dort ist "Disabled" eine echte Auskunft
    imProjekt = "gleich: https://c.example/m - ✘ Failed to connect\ndortAus: https://d.example/m - ⊘ Disabled for this project (re-enable via /mcp)";
    a = (await abfrage("POST", "/api/dienste/status")).json() as DiensteAntwort;
    gleich = a.dienste.filter((d) => d.name === "gleich");
    expect(gleich.find((d) => d.quelle === "eigen")!.status.wert).toBe("verbunden");
    expect(gleich.find((d) => d.quelle === "lokal")!.status.wert).toBe("fehler");
    expect(a.dienste.find((d) => d.name === "dortAus")!.status.wert).toBe("aus");
  });
  it("502 beim Statuslauf: feste Meldung, kein rohes stdout, URLs maskiert", async () => {
    ersatz = async () => ({ code: 1, stdout: "ROHAUSGABE-NICHT-ZEIGEN token=abc", stderr: "kaputt bei https://u:p@x.example/pfad?k=geheimwert und Bearer sk-1" });
    const r = await abfrage("POST", "/api/dienste/status");
    expect(r.statusCode).toBe(502);
    for (const v of ["ROHAUSGABE", "geheimwert", "u:p", "sk-1"]) expect(r.body).not.toContain(v);
    expect(r.json().fehler).toContain("claude mcp list ist fehlgeschlagen");
  });
  it("Fehler beim Anlegen: alle Geheimnisse weg, auch JSON-escapt und kurze env-Werte", async () => {
    await schreibeGrund();
    const token = 'ab"cdefgh';
    ersatz = async () => ({ code: 1, stdout: "", stderr: 'bad: {"Authorization":"Bearer ab\\"cdefgh"} env A=7 arg=geheimarg\nzweite zeile mit Token ' + token });
    const r1 = await abfrage("POST", "/api/dienste", { name: "n1", art: "http", url: "https://x.example", token });
    expect(r1.statusCode).toBe(502);
    expect(r1.json().fehler).not.toContain("cdefgh");
    expect(r1.json().fehler).not.toContain("zweite");
    const r2 = await abfrage("POST", "/api/dienste", { name: "n2", art: "stdio", befehl: "node", args: ["geheimarg"], env: { A: "7" } });
    expect(r2.statusCode).toBe(502);
    expect(r2.json().fehler).not.toContain("geheimarg");
    expect(r2.json().fehler).not.toMatch(/7/);
  });
  it("behält nur die letzten 5 Sicherungen der Datei, fremde Einträge bleiben", async () => {
    await schreibeGrund();
    const ordner = path.join(w.home, ".claude-hq", "sicherungen");
    await fs.mkdir(ordner, { recursive: true });
    const fremd = { id: "2020-01-01T00-00-00-000Z-aaaaaa", zeit: 1, pfad: path.join(w.claude, "CLAUDE.md"), datei: path.join(ordner, "x", "CLAUDE.md"), groesse: 1 };
    await fs.writeFile(path.join(ordner, "verlauf.jsonl"), JSON.stringify(fremd) + "\n");
    for (let i = 0; i < 7; i++) expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: i % 2 === 1 })).statusCode).toBe(200);
    const zeilen = (await fs.readFile(path.join(ordner, "verlauf.jsonl"), "utf8")).split("\n").filter(Boolean).map((z) => JSON.parse(z));
    expect(zeilen.filter((z) => String(z.pfad).endsWith(".claude.json"))).toHaveLength(5);
    expect(zeilen.filter((z) => z.id === fremd.id)).toHaveLength(1);
    const ordnerAnzahl = (await fs.readdir(ordner, { withFileTypes: true })).filter((e) => e.isDirectory()).length;
    expect(ordnerAnzahl).toBe(5);
  });
  it("Symlink als ~/.claude.json wird nicht umbenannt", async () => {
    await schreibeGrund();
    const echt = path.join(w.basis, "echt.json");
    await fs.rename(jsonDatei(), echt);
    try { await fs.symlink(echt, jsonDatei(), "file"); } catch { return; } // ohne Symlink-Recht nicht prüfbar
    const vorher = await fs.readFile(echt, "utf8");
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(409);
    expect(r.json().fehler).toContain("Symlink");
    expect(await fs.readFile(echt, "utf8")).toBe(vorher);
  });
  it("Pflichtprüfung schlägt an, wenn ein falsches Feld geändert wurde", async () => {
    await schreibeGrund();
    const vorher = await fs.readFile(jsonDatei(), "utf8");
    // Fehlplaner: ändert statt der Liste einen fremden Wert
    planerErsatz = (text) => {
      const i = text.indexOf('"numStartups": 7');
      return [{ start: i + '"numStartups": '.length, ende: i + '"numStartups": 7'.length, text: "99" }];
    };
    const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
    expect(r.statusCode).toBe(409);
    expect(await fs.readFile(jsonDatei(), "utf8")).toBe(vorher);
    // Direkt: echter Text besteht, manipulierter nicht
    const passt = (k: string) => k.toLowerCase() === schraeg(projektPfad()).toLowerCase();
    const liste = (alt: unknown[]) => [...alt, "eigener"];
    const ersatzPlan = planeFeldSetzen(vorher, passt, "disabledMcpServers", liste);
    let neu = vorher;
    for (const e of [...ersatzPlan].sort((a, b) => b.start - a.start)) neu = neu.slice(0, e.start) + e.text + neu.slice(e.ende);
    expect(pflichtpruefung(vorher, neu, passt, liste)).toBe(true);
    expect(pflichtpruefung(vorher, neu.replace('"numStartups": 7', '"numStartups": 8'), passt, liste)).toBe(false);
    expect(pflichtpruefung(vorher, vorher, passt, liste)).toBe(false);
  });
  it("projects ist kein Objekt, Projekteintrag null: 409 und Datei bleibt", async () => {
    for (const aendere of [
      (d: Record<string, unknown>) => { d.projects = []; },
      (d: Record<string, unknown>) => { d.projects = "x"; },
      (d: Record<string, unknown>) => { d.projects = null; },
      (d: Record<string, unknown>) => { (d.projects as Record<string, unknown>)[schraeg(projektPfad())] = null; },
    ]) {
      await schreibeGrund((d) => aendere(d as unknown as Record<string, unknown>));
      const vorher = await fs.readFile(jsonDatei(), "utf8");
      const r = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false });
      expect(r.statusCode).toBe(409);
      expect(await fs.readFile(jsonDatei(), "utf8")).toBe(vorher);
    }
  });
  it("disabledMcpServers ohne Liste: Ausschalten ersetzt durch Liste, Einschalten lässt es", async () => {
    for (const falsch of ["text", 5]) {
      await schreibeGrund((d) => {
        const pr = d.projects as Record<string, Record<string, unknown>>;
        pr[schraeg(projektPfad())].disabledMcpServers = falsch;
        pr[schraeg(projektPfad()).toLowerCase()].disabledMcpServers = falsch;
      });
      const einschalten = await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: true });
      expect(einschalten.json()).toMatchObject({ ok: true, geaendert: false });
      expect((await lies()).projects[schraeg(projektPfad())].disabledMcpServers).toBe(falsch);
      expect((await abfrage("PUT", "/api/dienste/projekt", { projekt: projektPfad(), name: "eigener", aktiv: false })).statusCode).toBe(200);
      const j = await lies();
      expect(j.projects[schraeg(projektPfad())].disabledMcpServers).toEqual(["eigener"]);
      expect(j.projects[schraeg(projektPfad()).toLowerCase()].disabledMcpServers).toEqual(["eigener"]);
    }
  });
});

describe("Gruppen der Ansicht", () => {
  const d = (quelle: "eigen" | "lokal" | "projektdatei" | "claude.ai", wert: "verbunden" | "anmeldung" | "fehler" | "wartet" | "aus" | "ungeprueft") =>
    ({ quelle, status: { wert, text: null, zeit: null } });
  it("ordnet nach Zustand, nicht nach Herkunft", async () => {
    const { gruppeVon } = await import("../web/src/dienste.ts");
    expect(gruppeVon(d("eigen", "verbunden"))).toBe("bereit");
    expect(gruppeVon(d("claude.ai", "ungeprueft"))).toBe("bereit");
    expect(gruppeVon(d("lokal", "aus"))).toBe("bereit");
    expect(gruppeVon(d("claude.ai", "fehler"))).toBe("aufmerksamkeit");
    expect(gruppeVon(d("projektdatei", "wartet"))).toBe("aufmerksamkeit");
  });
  it("Anmeldung nötig: beim Konnektor nicht eingerichtet, beim eigenen Dienst ein Fall zum Kümmern", async () => {
    const { gruppeVon } = await import("../web/src/dienste.ts");
    expect(gruppeVon(d("claude.ai", "anmeldung"))).toBe("offen");
    expect(gruppeVon(d("eigen", "anmeldung"))).toBe("aufmerksamkeit");
    expect(gruppeVon(d("lokal", "anmeldung"))).toBe("aufmerksamkeit");
  });
});
