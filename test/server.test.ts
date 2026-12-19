import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { baueServer } from "../server/index.ts";
import { befehl, findeSitzung, puffern, shellUmgebung } from "../server/terminal.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
let w: Awaited<ReturnType<typeof tempWurzeln>>;
let s: Awaited<ReturnType<typeof baueServer>>;
const host = { host: "127.0.0.1:3250" };
const keks = { ...host, cookie: `hq=${TOKEN}` };

beforeEach(async () => {
  w = await tempWurzeln();
  s = await baueServer({ port: 3250, token: TOKEN, devPorts: [] });
});
afterEach(async () => {
  await s.app.close();
  await w.aufraeumen();
});

describe("Zugang", () => {
  it("ohne Cookie 401, mit Cookie 200", async () => {
    expect((await s.app.inject({ url: "/api/terminals", headers: host })).statusCode).toBe(401);
    expect((await s.app.inject({ url: "/api/terminals", headers: keks })).statusCode).toBe(200);
  });
  it("fremder Host 403, auch mit Cookie", async () => {
    expect((await s.app.inject({ url: "/api/terminals", headers: { ...keks, host: "boese.de:3250" } })).statusCode).toBe(403);
  });
  it("fremde Herkunft bei Schreibzugriff 403", async () => {
    const r = await s.app.inject({ method: "PUT", url: "/api/datei", headers: { ...keks, origin: "https://boese.de" }, payload: {} });
    expect(r.statusCode).toBe(403);
  });
  it("Anmeldelink setzt httpOnly-Cookie, falscher Schlüssel nicht", async () => {
    const gut = await s.app.inject({ url: `/api/anmelden?t=${TOKEN}`, headers: host });
    expect(gut.statusCode).toBe(302);
    expect(String(gut.headers["set-cookie"])).toMatch(/hq=t+; HttpOnly; SameSite=Strict/);
    const schlecht = await s.app.inject({ url: "/api/anmelden?t=falsch", headers: host });
    expect(schlecht.statusCode).toBe(401);
    expect(schlecht.headers["set-cookie"]).toBeUndefined();
  });
  it("Datei-API: lesen, speichern mit Sicherung, Konflikt 409, Pfad außerhalb 403", async () => {
    const datei = path.join(w.claude, "CLAUDE.md");
    await fs.writeFile(datei, "alt");
    const l = await s.app.inject({ url: `/api/datei?pfad=${encodeURIComponent(datei)}`, headers: keks });
    const { hash } = l.json();
    const p = await s.app.inject({ method: "PUT", url: "/api/datei", headers: keks, payload: { pfad: datei, inhalt: "neu", basis: hash } });
    expect(p.statusCode).toBe(200);
    const k = await s.app.inject({ method: "PUT", url: "/api/datei", headers: keks, payload: { pfad: datei, inhalt: "x", basis: hash } });
    expect(k.statusCode).toBe(409);
    expect(k.json().aktuell.inhalt).toBe("neu");
    const aussen = path.join(w.basis, "x.md");
    await fs.writeFile(aussen, "x");
    expect((await s.app.inject({ url: `/api/datei?pfad=${encodeURIComponent(aussen)}`, headers: keks })).statusCode).toBe(403);
  });
});

describe("Terminal", () => {
  it("Ordner außerhalb wird abgelehnt", async () => {
    const r = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "powershell", ordner: w.basis } });
    expect(r.statusCode).toBe(403);
  });

  it("PowerShell: Eingabe, Ausgabe und Puffer beim erneuten Verbinden", async () => {
    await s.app.listen({ host: "127.0.0.1", port: 0 });
    const port = (s.app.server.address() as { port: number }).port;
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    const r = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "powershell", ordner } });
    expect(r.statusCode).toBe(200);
    const { id } = r.json();
    const verbinde = () => new WebSocket(`ws://127.0.0.1:${port}/api/terminals/${id}/ws`, {
      headers: { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" },
    });
    const warte = (ws: WebSocket, muster: RegExp, ms = 20000) => new Promise<string>((ok, nein) => {
      let alles = "";
      const t = setTimeout(() => nein(new Error(`Zeitüberschreitung, bisher: ${alles.slice(-300)}`)), ms);
      ws.on("message", (roh) => {
        const n = JSON.parse(roh.toString());
        alles += n.daten ?? "";
        if (muster.test(alles)) { clearTimeout(t); ok(alles); }
      });
    });
    const a = verbinde();
    await new Promise((ok) => a.on("open", ok));
    const bereit = warte(a, /PS .*>/);
    await bereit;
    const echo = warte(a, /hq-echo-4711/);
    a.send(JSON.stringify({ typ: "eingabe", daten: "echo hq-echo-4711\r" }));
    await echo;
    // Beenden, fortsetzen, auf derselben Verbindung weitertippen
    const ende = new Promise<void>((ok) => a.on("message", (roh) => { if (JSON.parse(roh.toString()).typ === "ende") ok(); }));
    a.send(JSON.stringify({ typ: "eingabe", daten: "exit\r" }));
    await ende;
    const neuBereit = warte(a, /PS .*>/);
    expect((await s.app.inject({ method: "POST", url: `/api/terminals/${id}/fortsetzen`, headers: { ...keks, origin: "http://127.0.0.1:3250" } })).statusCode).toBe(200);
    await neuBereit;
    const nachFortsetzen = warte(a, /hq-nach-fortsetzen/);
    a.send(JSON.stringify({ typ: "eingabe", daten: "echo hq-nach-fortsetzen\r" }));
    await nachFortsetzen;
    a.close();
    // Zweite Verbindung bekommt den Verlauf
    const b = verbinde();
    const verlauf = await warte(b, /hq-echo-4711/, 5000);
    expect(verlauf).toContain("hq-echo-4711");
    b.close();
    const liste = (await s.app.inject({ url: "/api/terminals", headers: keks })).json();
    expect(liste[0]).toMatchObject({ id, art: "powershell", laeuft: true });
    const gespeichert = JSON.parse(await fs.readFile(path.join(w.home, ".claude-hq", "terminals.json"), "utf8"));
    expect(gespeichert[0].id).toBe(id);
    expect((await s.app.inject({ method: "DELETE", url: `/api/terminals/${id}`, headers: keks })).statusCode).toBe(200);
  }, 40000);
});

describe("Bausteine", () => {
  it("Claude startet mit Fable, Fortsetzen nur mit gültiger ID", () => {
    expect(befehl("claude", "C:/c.exe", {}).args).toEqual(["--model", "fable"]);
    expect(befehl("claude", "C:/c.exe", { fortsetzen: "52962999-9910-487a-874d-da2a9e8b0fc0", auftrag: "los" }).args)
      .toEqual(["--model", "fable", "--resume", "52962999-9910-487a-874d-da2a9e8b0fc0", "los"]);
    expect(() => befehl("claude", "C:/c.exe", { fortsetzen: "--dangerous" })).toThrow();
    expect(befehl("powershell", null, {}).datei).toBe("powershell.exe");
  });
  it("Puffer bleibt unter der Grenze und schneidet am Zeilenanfang", () => {
    const p = puffern("a".repeat(8) + "\n" + "b".repeat(5), "\nccc", 10);
    expect(p.length).toBeLessThanOrEqual(10);
    expect(p.startsWith("b") || p.startsWith("c")).toBe(true);
  });
  it("findet die neue Sitzung am cwd und überspringt vergebene", async () => {
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    const t = path.join(w.claude, "projects", "x");
    await fs.mkdir(t, { recursive: true });
    const a = "11111111-1111-4111-8111-111111111111", b = "22222222-2222-4222-8222-222222222222", c = "33333333-3333-4333-8333-333333333333";
    const zeile = (cwd: string) => JSON.stringify({ type: "user", cwd }) + "\n";
    await fs.writeFile(path.join(t, `${a}.jsonl`), zeile("C:\\woanders"));
    await fs.writeFile(path.join(t, `${b}.jsonl`), zeile(ordner));
    await fs.writeFile(path.join(t, `${c}.jsonl`), zeile(ordner.toUpperCase()));
    const seit = Date.now() - 1000;
    expect([b, c]).toContain(await findeSitzung(path.join(w.claude, "projects"), ordner, seit, new Set()));
    expect(await findeSitzung(path.join(w.claude, "projects"), ordner, seit, new Set([b, c]))).toBeNull();
  });
});

describe("Abo statt API", () => {
  it("entfernt API-Schlüssel und Anbieterschalter aus der Shell-Umgebung", () => {
    const u = shellUmgebung({ PATH: "x", ANTHROPIC_API_KEY: "k", anthropic_auth_token: "t", ANTHROPIC_BASE_URL: "u", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_MODEL: "m" });
    expect(u).toEqual({ PATH: "x", ANTHROPIC_MODEL: "m", FORCE_COLOR: "1", COLORTERM: "truecolor" });
  });
});
