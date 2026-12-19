import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { baueServer } from "../server/index.ts";
import { titelAus } from "../server/terminal.ts";
import type { AbfrageFn } from "../server/chat.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };

// Chat-Ersatz: nimmt Eingaben an und liefert nie etwas, damit kein echtes Claude startet
const abfrage = (() => ({
  [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
  interrupt: async () => {},
  setPermissionMode: async () => {},
})) as unknown as AbfrageFn;

describe("titelAus", () => {
  it("leer oder nur Leerraum gibt den Platzhalter", () => {
    expect(titelAus("")).toBe("Neuer Chat");
    expect(titelAus(" \n\t \r\n ")).toBe("Neuer Chat");
  });
  it("nimmt die erste nicht leere Zeile und fasst Leerraum zusammen", () => {
    expect(titelAus("\n\n  Bau   die\tAnsicht \nzweite Zeile")).toBe("Bau die Ansicht");
  });
  it("kürzt lange Zeilen an einer Wortgrenze mit Auslassung", () => {
    const t = titelAus("Bitte prüfe die Rechnungen des letzten Quartals und fasse sie zusammen");
    expect(t).toBe("Bitte prüfe die Rechnungen des letzten…");
    expect(t.length).toBeLessThanOrEqual(41);
    // ein einziges langes Wort wird hart gekürzt
    expect(titelAus("x".repeat(60))).toBe(`${"x".repeat(40)}…`);
  });
  it("genau an der Grenze bleibt unverändert, ein Zeichen mehr wird gekürzt", () => {
    const vierzig = "a".repeat(20) + " " + "b".repeat(19);
    expect(vierzig).toHaveLength(40);
    expect(titelAus(vierzig)).toBe(vierzig);
    expect(titelAus(vierzig + "c")).toBe(`${"a".repeat(20)}…`);
    // Wortgrenze genau hinter dem vierzigsten Zeichen
    expect(titelAus(vierzig + " dazu")).toBe(`${vierzig}…`);
  });
});

describe("Tab-Titel eines Chats", () => {
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  beforeEach(async () => {
    w = await tempWurzeln();
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage, verlauf: async () => [] } });
  });
  afterEach(async () => { await s.app.close(); await w.aufraeumen(); });

  const ordner = () => path.join(w.arbeit, "Claude", "projekt");
  const neu = async (payload: object) => (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: ordner(), ...payload } })).json();
  const titel = async (id: string) => ((await s.app.inject({ url: "/api/terminals", headers: keks })).json() as { id: string; titel: string; titelAuto: boolean }[]).find((t) => t.id === id)!;
  const bis = async (f: () => Promise<boolean>) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > 3000) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 20)); } };
  const senden = async (id: string, texte: string[]) => {
    await s.app.listen({ host: "127.0.0.1", port: 0 });
    const port = (s.app.server.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/terminals/${id}/ws`, { headers: keks });
    await new Promise((ok) => ws.on("open", ok));
    for (const t of texte) ws.send(JSON.stringify({ typ: "nachricht", text: t }));
    return ws;
  };

  it("startet als Neuer Chat, die erste Nachricht setzt den Titel, die zweite nicht", async () => {
    const t = await neu({});
    expect(t).toMatchObject({ titel: "Neuer Chat", titelAuto: true });
    const ws = await senden(t.id, ["Erste Frage\nmit Zeile zwei"]);
    await bis(async () => (await titel(t.id)).titel === "Erste Frage");
    expect(await titel(t.id)).toMatchObject({ titelAuto: false });
    ws.send(JSON.stringify({ typ: "nachricht", text: "Ganz etwas anderes" }));
    await new Promise((r) => setTimeout(r, 150));
    expect((await titel(t.id)).titel).toBe("Erste Frage");
    ws.close();
  });

  it("freier Chat heißt zuerst Neuer Chat; mitgegebener Titel und Auftrag", async () => {
    const frei = await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", frei: true } });
    expect(frei.json()).toMatchObject({ titel: "Neuer Chat", titelAuto: true, frei: true });
    const fest = await neu({ titel: "Mein Name" });
    expect(fest).toMatchObject({ titel: "Mein Name", titelAuto: false });
    const mitAuftrag = await neu({ auftrag: "Starte mit diesem Auftrag" });
    expect(mitAuftrag).toMatchObject({ titel: "Starte mit diesem Auftrag", titelAuto: false });
    // Fortsetzen einer früheren Sitzung ohne Titel: Ordnername wie bisher
    const fort = await neu({ fortsetzen: "15f2d56b-0e43-40ca-9a0c-5f629af9420a" });
    expect(fort).toMatchObject({ titel: "projekt", titelAuto: false });
  });

  it("von Hand umbenannter Titel bleibt trotz erster Nachricht", async () => {
    const t = await neu({});
    const p = await s.app.inject({ method: "PATCH", url: `/api/terminals/${t.id}`, headers: keks, payload: { titel: "Von Hand" } });
    expect(p.json()).toMatchObject({ titel: "Von Hand", titelAuto: false });
    const ws = await senden(t.id, ["Erste Frage"]);
    await new Promise((r) => setTimeout(r, 150));
    expect((await titel(t.id)).titel).toBe("Von Hand");
    ws.close();
  });

  it("titelAuto aus terminals.json: nur echtes true zählt, Unsinn wird false", async () => {
    await s.app.close();
    const sitzung = "15f2d56b-0e43-40ca-9a0c-5f629af9420a";
    const basis = { art: "chat", ordner: ordner(), sitzung, start: 1, ende: 2, code: 0, laeuft: false };
    await fs.mkdir(path.join(w.home, ".claude-hq"), { recursive: true });
    await fs.writeFile(path.join(w.home, ".claude-hq", "terminals.json"), JSON.stringify([
      { ...basis, id: "a", titel: "Neuer Chat", titelAuto: true },
      { ...basis, id: "b", titel: "B", titelAuto: "ja" },
      { ...basis, id: "c", titel: "C", titelAuto: 1 },
      { ...basis, id: "d", titel: "D" },
      { ...basis, id: "e", art: "powershell", titel: "E", titelAuto: true },
    ]));
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage, verlauf: async () => [] } });
    const liste = (await s.app.inject({ url: "/api/terminals", headers: keks })).json() as Record<string, unknown>[];
    expect(liste.map((t) => [t.id, t.titelAuto])).toEqual([["a", true], ["b", false], ["c", false], ["d", false], ["e", undefined]]);
  });
});
