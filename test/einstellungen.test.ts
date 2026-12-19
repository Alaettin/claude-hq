import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { leseEinstellungen } from "../server/einstellungen.ts";
import { befehl, chatModellWahl, terminalModellWahl } from "../server/terminal.ts";
import type * as pty from "@lydell/node-pty";
import type { AbfrageFn } from "../server/chat.ts";
import { AUFTRAG_MAX } from "../web/src/terminal/chat-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };
// Chat-Abfrage ohne echten Claude: merkt sich die Optionen und den Text der Nachrichten, liefert nie etwas
const optionenGesehen: { model?: string }[] = [];
const nachrichten: string[] = [];
const abfrage = ((p: { prompt: AsyncIterable<{ message: { content: string } }>; options: { model?: string } }) => {
  optionenGesehen.push(p.options);
  void (async () => { for await (const m of p.prompt) nachrichten.push(m.message.content); })();
  return {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
    interrupt: async () => {},
    setPermissionMode: async () => {},
  };
}) as unknown as AbfrageFn;

// Terminal-Start ohne echte Shell: merkt sich Datei und Argumente, beenden() löst onExit aus
interface Spawn { datei: string; args: string[]; beenden: () => void }
const spawns: Spawn[] = [];
const fakeSpawn = ((datei: string, args: string[]) => {
  let ende: ((e: { exitCode: number }) => void) | null = null;
  const p = {
    datei, args, beenden: () => ende?.({ exitCode: 0 }),
    onData: () => ({ dispose() {} }), onExit: (f: (e: { exitCode: number }) => void) => { ende = f; return { dispose() {} }; },
    write() {}, resize() {}, kill() {},
  };
  spawns.push(p);
  return p;
}) as unknown as typeof pty.spawn;

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let s: Awaited<ReturnType<typeof baueServer>>;
const datei = () => path.join(w.home, ".claude-hq", "einstellungen.json");
const put = (payload: unknown) => s.app.inject({ method: "PUT", url: "/api/einstellungen", headers: keks, payload: payload as object });
const get = async () => (await s.app.inject({ url: "/api/einstellungen", headers: keks })).json();

beforeEach(async () => {
  w = await tempWurzeln();
  spawns.length = 0;
  s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage, verlauf: async () => [], spawn: fakeSpawn, claudePfad: "C:/c.exe" } });
});
afterEach(async () => { await s.app.close(); await w.aufraeumen(); });

describe("Einstellungen", () => {
  it("ohne Datei gilt überall Fable", async () => {
    expect(await get()).toEqual({ modelle: { chat: "fable", terminal: "fable", optimieren: "fable" } });
  });

  it("kaputte Datei, fehlende Schlüssel und ungültige Werte ergeben je Feld die Vorgabe", async () => {
    await fs.mkdir(path.dirname(datei()), { recursive: true });
    await fs.writeFile(datei(), "{ kaputt");
    expect((await leseEinstellungen()).modelle).toEqual({ chat: "fable", terminal: "fable", optimieren: "fable" });
    await fs.writeFile(datei(), JSON.stringify({ modelle: { chat: "haiku", terminal: "gpt", optimieren: 3 } }));
    expect((await leseEinstellungen()).modelle).toEqual({ chat: "haiku", terminal: "fable", optimieren: "fable" });
  });

  it("PUT mit ungültigem Modell oder Schlüssel gibt 400 und lässt die Datei unverändert", async () => {
    await fs.mkdir(path.dirname(datei()), { recursive: true });
    const vorher = JSON.stringify({ modelle: { chat: "opus", terminal: "fable", optimieren: "fable" } });
    await fs.writeFile(datei(), vorher);
    for (const body of [{ modelle: { chat: "gpt" } }, { modelle: { unbekannt: "opus" } }, { extra: 1 }, { modelle: "opus" }]) {
      const r = await put(body);
      expect(r.statusCode).toBe(400);
      expect(r.json().fehler).toMatch(/\S/);
    }
    expect(await fs.readFile(datei(), "utf8")).toBe(vorher);
  });

  it("PUT setzt nur das genannte Feld und antwortet mit dem vollen Objekt", async () => {
    const r = await put({ modelle: { optimieren: "opus" } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ modelle: { chat: "fable", terminal: "fable", optimieren: "opus" } });
    await put({ modelle: { chat: "sonnet" } });
    expect(await get()).toEqual({ modelle: { chat: "sonnet", terminal: "fable", optimieren: "opus" } });
    expect(JSON.parse(await fs.readFile(datei(), "utf8")).modelle.optimieren).toBe("opus");
  });

  it("gleichzeitige PUTs gehen hintereinander und verlieren nichts", async () => {
    await Promise.all([put({ modelle: { chat: "haiku" } }), put({ modelle: { terminal: "opus" } }), put({ modelle: { optimieren: "sonnet" } })]);
    expect(await get()).toEqual({ modelle: { chat: "haiku", terminal: "opus", optimieren: "sonnet" } });
  });

  it("ein neuer Chat ohne Modellangabe nimmt die Einstellung, ein ausdrückliches Modell hat Vorrang", async () => {
    await put({ modelle: { chat: "haiku" } });
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    const neu = async (extra: object) => (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner, ...extra } })).json();
    expect((await neu({})).modell).toBe("haiku");
    expect((await neu({ modell: "opus" })).modell).toBe("opus");
    expect((await neu({ modell: "ungültig" })).modell).toBe("haiku");
  });

  it("befehl() setzt das übergebene Modell und fällt bei Unsinn auf fable", () => {
    expect(befehl("claude", "C:/c.exe", { modell: "opus" }).args).toEqual(["--model", "opus"]);
    expect(befehl("claude", "C:/c.exe", { modell: "nonsens" as never }).args).toEqual(["--model", "fable"]);
  });

  it("Rangfolge der Chat-Modelle: modell vor zweck vor Einstellung chat, unbekannter zweck wird ignoriert", async () => {
    await put({ modelle: { chat: "haiku", terminal: "sonnet", optimieren: "opus" } });
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    const neu = async (extra: object) => (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner, ...extra } })).json().modell;
    expect(await neu({ modell: "sonnet", zweck: "optimieren" })).toBe("sonnet");
    expect(await neu({ zweck: "optimieren" })).toBe("opus");
    expect(await neu({ zweck: "terminal" })).toBe("sonnet");
    expect(await neu({ modell: "ungültig", zweck: "optimieren" })).toBe("opus");
    expect(await neu({})).toBe("haiku");
    for (const zweck of ["unbekannt", "__proto__", "constructor", "modelle", 3, null]) expect(await neu({ zweck })).toBe("haiku");
  });

  it("chatModellWahl und terminalModellWahl als reine Funktionen", () => {
    const e = { modelle: { chat: "haiku", terminal: "sonnet", optimieren: "opus" } } as const;
    expect(chatModellWahl("fable", "optimieren", e)).toBe("fable");
    expect(chatModellWahl(undefined, "optimieren", e)).toBe("opus");
    expect(chatModellWahl(undefined, "x", e)).toBe("haiku");
    expect(terminalModellWahl("opus", e)).toBe("opus");
    expect(terminalModellWahl("gpt", e)).toBe("sonnet");
    expect(terminalModellWahl(undefined, e)).toBe("sonnet");
  });

  it("Chat-Start über die Route reicht das aufgelöste Modell an die Abfrage durch", async () => {
    await put({ modelle: { optimieren: "opus" } });
    const ordner = path.join(w.arbeit, "Claude", "projekt");
    optionenGesehen.length = 0;
    await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner, zweck: "optimieren", auftrag: "Los." } });
    expect(optionenGesehen.at(-1)?.model).toBe("opus");
  });

  describe("Terminal-Tab der Art claude", () => {
    const ordner = () => path.join(w.arbeit, "Claude", "projekt");
    const starten = async (extra: object = {}) => (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "claude", ordner: ordner(), fortsetzen: SITZUNG, ...extra } })).json();
    const SITZUNG = "11111111-1111-4111-8111-111111111111"; // mit Sitzung, damit keine Suche nach dem Transkript im Hintergrund läuft
    const modellArg = (args: string[]) => args[args.indexOf("--model") + 1];

    it("nimmt beim ersten Start die Einstellung terminal und legt das Modell am Tab ab", async () => {
      await put({ modelle: { terminal: "haiku", chat: "opus" } });
      const t = await starten();
      expect(spawns).toHaveLength(1);
      expect(modellArg(spawns[0]!.args)).toBe("haiku");
      expect(t.modell).toBe("haiku");
      expect(t.modus).toBeUndefined();
      const liste = (await s.app.inject({ url: "/api/terminals", headers: keks })).json();
      expect(liste[0].modell).toBe("haiku");
      expect(JSON.parse(await fs.readFile(path.join(w.home, ".claude-hq", "terminals.json"), "utf8"))[0].modell).toBe("haiku");
    });

    it("behält beim Fortsetzen das gespeicherte Modell, auch wenn sich die Einstellung geändert hat", async () => {
      await put({ modelle: { terminal: "haiku" } });
      const t = await starten();
      await put({ modelle: { terminal: "opus" } });
      spawns[0]!.beenden();
      const r = await s.app.inject({ method: "POST", url: `/api/terminals/${t.id}/fortsetzen`, headers: keks });
      expect(r.json().modell).toBe("haiku");
      expect(spawns).toHaveLength(2);
      expect(modellArg(spawns[1]!.args)).toBe("haiku");
      // ein neuer Tab nimmt die geänderte Einstellung
      await starten();
      expect(modellArg(spawns[2]!.args)).toBe("opus");
    });

    it("PowerShell-Tab bekommt kein Modell", async () => {
      await put({ modelle: { terminal: "haiku" } });
      const t = (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "powershell", ordner: ordner() } })).json();
      expect(t.modell).toBeUndefined();
      expect(spawns[0]!.args).toEqual(["-NoLogo"]);
    });

    it("Auftrag im Terminal-Tab wird bei 8000 Zeichen gekappt, im Chat erst bei AUFTRAG_MAX", async () => {
      await starten({ auftrag: "a".repeat(9000) });
      expect(spawns[0]!.args.at(-1)).toHaveLength(8000);
      await starten({ auftrag: "b".repeat(8000) });
      expect(spawns[1]!.args.at(-1)).toHaveLength(8000);
      nachrichten.length = 0;
      await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: ordner(), auftrag: "c".repeat(AUFTRAG_MAX + 500) } });
      await new Promise((r) => setTimeout(r, 20));
      expect(nachrichten[0]).toHaveLength(AUFTRAG_MAX);
      nachrichten.length = 0;
      await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: ordner(), auftrag: "d".repeat(9000) } });
      await new Promise((r) => setTimeout(r, 20));
      expect(nachrichten[0]).toHaveLength(9000);
    });
  });

  describe("Modell nach einem HQ-Neustart", () => {
    const tab = (id: string, art: string, modell?: unknown) => ({ id, art, ordner: path.join(w.arbeit, "Claude", "projekt"), titel: id, sitzung: null, start: 1, ende: 2, code: 0, laeuft: false, ...(modell !== undefined ? { modell } : {}), ...(art === "chat" ? { modus: "default" } : {}) });
    const neuStarten = async (tabs: object[]) => {
      await s.app.close();
      await fs.mkdir(path.join(w.home, ".claude-hq"), { recursive: true });
      await fs.writeFile(path.join(w.home, ".claude-hq", "terminals.json"), JSON.stringify(tabs));
      s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage, verlauf: async () => [], spawn: fakeSpawn, claudePfad: "C:/c.exe" } });
      return Object.fromEntries((await s.app.inject({ url: "/api/terminals", headers: keks })).json().map((t: { id: string; modell?: string }) => [t.id, t.modell]));
    };

    it("gespeichertes Modell hat Vorrang vor der Einstellung, ungültiges fällt auf die Einstellung zurück", async () => {
      await put({ modelle: { chat: "sonnet", terminal: "haiku" } });
      const m = await neuStarten([
        tab("c1", "chat", "opus"), tab("c2", "chat", "gpt"), tab("c3", "chat"),
        tab("t1", "claude", "opus"), tab("t2", "claude", "gpt"), tab("t3", "claude"),
        tab("p1", "powershell", "opus"),
      ]);
      expect(m).toEqual({ c1: "opus", c2: "sonnet", c3: "sonnet", t1: "opus", t2: "haiku", t3: "haiku", p1: undefined });
    });

    it("ein geladener Claude-Tab setzt beim Fortsetzen sein gespeichertes Modell ein", async () => {
      await put({ modelle: { terminal: "haiku" } });
      await neuStarten([tab("t1", "claude", "opus")]);
      await s.app.inject({ method: "POST", url: "/api/terminals/t1/fortsetzen", headers: keks });
      expect(spawns.at(-1)!.args[spawns.at(-1)!.args.indexOf("--model") + 1]).toBe("opus");
    });
  });

  it("Auftragsgrenze ist 60000 und im geteilten Modul", () => {
    expect(AUFTRAG_MAX).toBe(60000);
  });
});
