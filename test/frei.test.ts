import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { projekte } from "../server/projekte.ts";
import type { AbfrageFn } from "../server/chat.ts";
import { CHAT_MODI, naechsterModus, type ChatModus } from "../web/src/terminal/chat-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };

// Chat-Ersatz: nimmt Eingaben an und liefert nie etwas, damit kein echtes Claude startet
const abfrage = (() => ({
  [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
  interrupt: async () => {},
  setPermissionMode: async () => {},
})) as unknown as AbfrageFn;

describe("naechsterModus", () => {
  it("läuft einmal im Kreis und kehrt zum Anfang zurück", () => {
    const folge: ChatModus[] = [CHAT_MODI[0]];
    for (let i = 0; i < CHAT_MODI.length; i++) folge.push(naechsterModus(folge.at(-1)!));
    expect(folge).toEqual(["default", "acceptEdits", "auto", "plan", "default"]);
  });
});

describe("Freier Chat", () => {
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  beforeEach(async () => {
    w = await tempWurzeln();
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage, verlauf: async () => [] } });
  });
  afterEach(async () => { await s.app.close(); await w.aufraeumen(); });

  it("POST frei legt _frei an, startet dort und meldet frei; ein fremder ordner wird ignoriert", async () => {
    const frei = path.join(w.arbeit, "Claude", "_frei");
    await expect(fs.stat(frei)).rejects.toThrow();
    const r = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", frei: true, ordner: w.basis } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ art: "chat", titel: "Neuer Chat", frei: true, laeuft: true });
    expect(r.json().ordner.toLowerCase()).toBe((await fs.realpath(frei)).toLowerCase());
    expect((await fs.stat(frei)).isDirectory()).toBe(true);
    const liste = (await s.app.inject({ url: "/api/terminals", headers: keks })).json();
    expect(liste[0]).toMatchObject({ frei: true });
  });

  it("ohne frei bleibt die Ordnerprüfung streng: außerhalb 403, fehlend 400, normaler Ordner ohne frei-Merkmal", async () => {
    const aussen = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: w.basis } });
    expect(aussen.statusCode).toBe(403);
    const fehlt = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat" } });
    expect(fehlt.statusCode).toBe(400);
    // frei nur bei exakt true
    const unecht = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", frei: "true", ordner: w.basis } });
    expect(unecht.statusCode).toBe(403);
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    const gut = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner } });
    expect(gut.statusCode).toBe(200);
    expect(gut.json().frei).toBeUndefined();
  });

  it("projekte() führt _frei nicht als Karte", async () => {
    await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", frei: true } });
    const namen = (await projekte([])).map((p) => p.name);
    expect(namen).toContain("projekt");
    expect(namen).not.toContain("_frei");
  });
});
