// Fernzugriff über `tailscale serve`: ein einziger zusätzlicher Name, nur mit eigener https-Herkunft
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { baueServer } from "../server/index.ts";
import { leseFernHost, schreibeEinstellungen, schreibePfade } from "../server/einstellungen.ts";
import { fernHostAus } from "../server/sicherheit.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const FERN = "mein-pc.tail1234.ts.net";
const cookie = `hq=${TOKEN}`;
let w: Awaited<ReturnType<typeof tempWurzeln>>;
let s: Awaited<ReturnType<typeof baueServer>> | null;

const datei = () => path.join(w.home, ".claude-hq", "einstellungen.json");
async function starte(einstellungen: Record<string, unknown>) {
  await fs.mkdir(path.dirname(datei()), { recursive: true });
  await fs.writeFile(datei(), JSON.stringify(einstellungen));
  s = await baueServer({ port: 3250, token: TOKEN, devPorts: [] });
  return s.app;
}

beforeEach(async () => { w = await tempWurzeln(); s = null; });
afterEach(async () => { await s?.app.close(); await w.aufraeumen(); });

describe("Fernzugriff", () => {
  it("ohne Einstellung bleibt der Name gesperrt", async () => {
    const app = await starte({});
    expect((await app.inject({ url: "/api/terminals", headers: { host: FERN, cookie } })).statusCode).toBe(403);
  });

  it("eingestellter Name kommt durch, braucht aber den Schlüssel; andere Namen bleiben gesperrt", async () => {
    const app = await starte({ fernHost: FERN });
    const status = async (headers: Record<string, string>) => (await app.inject({ url: "/api/terminals", headers })).statusCode;
    expect(await status({ host: FERN, cookie })).toBe(200);
    expect(await status({ host: FERN })).toBe(401);
    expect(await status({ host: "anderer.tail1234.ts.net", cookie })).toBe(403);
    expect(await status({ host: "127.0.0.1:3250", cookie })).toBe(200);
  });

  it("Schreibzugriff nur mit der eigenen https-Herkunft", async () => {
    const app = await starte({ fernHost: FERN });
    const status = async (host: string, origin: string) =>
      (await app.inject({ method: "PUT", url: "/api/einstellungen", headers: { host, cookie, origin }, payload: { modelle: {} } })).statusCode;
    expect(await status(FERN, `https://${FERN}`)).toBe(200);
    expect(await status(FERN, `http://${FERN}`)).toBe(403);
    expect(await status(FERN, "https://boese.de")).toBe(403);
    expect(await status(FERN, "http://127.0.0.1:3250")).toBe(403);
    expect(await status("127.0.0.1:3250", `https://${FERN}`)).toBe(403);
  });

  it("WebSocket: fremde Herkunft wird abgewiesen", async () => {
    const app = await starte({ fernHost: FERN });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const port = (app.server.address() as { port: number }).port;
    const status = (origin: string) => new Promise<number>((ok, nein) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminals/gibtesnicht/ws`, { headers: { host: FERN, cookie, origin } });
      ws.on("open", () => { ws.close(); ok(101); });
      ws.on("unexpected-response", (_r, res) => { res.resume(); ok(res.statusCode ?? 0); });
      ws.on("error", nein);
    });
    expect(await status("https://boese.de")).toBe(403);
    expect(await status(`https://${FERN}`)).not.toBe(403);
  });

  it("Cookie ist nur über den Fernzugriff Secure", async () => {
    const app = await starte({ fernHost: FERN });
    const keks = async (host: string) => String((await app.inject({ url: `/api/anmelden?t=${TOKEN}`, headers: { host } })).headers["set-cookie"]);
    expect(await keks(FERN)).toMatch(/; Secure$/);
    expect(await keks("127.0.0.1:3250")).not.toMatch(/Secure/);
  });

  it("ohne Schlüssel sind nur Manifest und Symbole lesbar, auch mit Anhängseln nichts anderes", async () => {
    const app = await starte({ fernHost: FERN });
    const status = async (url: string, method: "GET" | "PUT" = "GET") => (await app.inject({ method, url, headers: { host: FERN } })).statusCode;
    for (const u of ["/manifest.webmanifest", "/symbol-192.png", "/symbol-512.png"]) expect(await status(u), u).not.toBe(401);
    for (const u of ["/", "/index.html", "/api/stand", "/symbol-192.png/../index.html", "/symbol-192.png?x=/api/stand", "/schnappschuss.json"]) expect(await status(u), u).toBe(401);
    expect(await status("/symbol-192.png", "PUT")).toBe(401);
    expect((await app.inject({ url: "/symbol-192.png", headers: { host: "boese.de" } })).statusCode).toBe(403);
  });

  it("nur Namen der Form gerät.tailnet.ts.net", () => {
    expect(fernHostAus("Mein-PC.Tail1234.ts.net")).toBe(FERN);
    for (const x of ["boese.de", "ts.net", "a.ts.net", "a.b.ts.net.boese.de", "a.b.ts.net:443", "https://a.b.ts.net", " a.b.ts.net", "a.b.ts.net\n", "*.b.ts.net", "", null, 1, [FERN]]) {
      expect(fernHostAus(x), String(x)).toBeNull();
    }
  });

  it("bleibt beim Speichern von Modell und Pfaden erhalten", async () => {
    await starte({ fernHost: FERN });
    await schreibeEinstellungen({ modelle: { chat: "opus" } });
    expect(await leseFernHost()).toBe(FERN);
    await schreibePfade({ pfade: { archivOrdner: "Alt" } });
    expect(await leseFernHost()).toBe(FERN);
  });
});
