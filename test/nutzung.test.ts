// Abo-Nutzung: Umwandlung der SDK-Antwort, Zwischenspeicher der Route, Anzeigehilfen. Nie gegen die echte claude.exe.
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baueServer } from "../server/index.ts";
import { FRISCH_ABSTAND_MS, GILT_MS, NACH_FEHLER_MS, limitsAus } from "../server/nutzung.ts";
import { liveRunde } from "../server/sitzungen/live.ts";
import { NUTZUNG_SITZUNG } from "../server/sitzungen/register.ts";
import { nutzungsFarbe, zurueckText } from "../web/src/nutzung.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const START = Date.parse("2026-12-22T12:00:00Z");
const FUENF = "2026-12-22T15:50:00+00:00";
const WOCHE = "2026-12-27T08:00:00+00:00";
// Gekürzte echte Antwort vom 22.12.2026, dazu erfundene Kontodaten
const antwort = (fuenf = 5) => ({
  session: { total_cost_usd: 0 }, subscription_type: "team", rate_limits_available: true, email: "geheim@example.com",
  rate_limits: {
    five_hour: { utilization: fuenf, utilization_precise: 4.8, resets_at: FUENF },
    seven_day: { utilization: 15, utilization_precise: 14.5, resets_at: WOCHE },
    seven_day_opus: null, seven_day_sonnet: null, tangelo: null, limits: [{ kind: "session", percent: 5 }],
    model_scoped: [{ display_name: "Fable", utilization: 20, resets_at: WOCHE }],
  },
  behaviors: null,
});

describe("limitsAus", () => {
  it("macht aus der gemessenen Antwort drei Limits", () => {
    expect(limitsAus(antwort())).toEqual([
      { name: "5 Stunden", prozent: 5, zurueck: Date.parse(FUENF) },
      { name: "Woche", prozent: 15, zurueck: Date.parse(WOCHE) },
      { name: "Woche Fable", prozent: 20, zurueck: Date.parse(WOCHE) },
    ]);
  });
  it("lässt Leeres und Kaputtes weg und nimmt jeden Namen einmal", () => {
    expect(limitsAus({ rate_limits_available: true, rate_limits: {
      five_hour: { utilization: null, resets_at: FUENF }, seven_day: { utilization: 3, resets_at: "quatsch" },
      seven_day_opus: { utilization: 7, resets_at: null },
      model_scoped: [null, { utilization: 1 }, { display_name: "Opus", utilization: 99, resets_at: null }],
    } })).toEqual([{ name: "Woche", prozent: 3, zurueck: null }, { name: "Woche Opus", prozent: 7, zurueck: null }]);
  });
  it("Abo ohne Limits ist leer, eine fremde Form ein Fehler", () => {
    expect(limitsAus({ rate_limits_available: false, rate_limits: null })).toEqual([]);
    for (const x of [null, {}, "x", { rate_limits_available: true, rate_limits: null }]) expect(() => limitsAus(x)).toThrow();
  });
});

describe("GET /api/nutzung", () => {
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  let jetzt = START;
  let hole = vi.fn<() => Promise<unknown>>();
  const host = { host: "127.0.0.1:3250" };
  const get = (frisch = false) => s.app.inject({ url: `/api/nutzung${frisch ? "?frisch=1" : ""}`, headers: { ...host, cookie: `hq=${TOKEN}` } });

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    w = await tempWurzeln();
    jetzt = START;
    hole = vi.fn(async () => antwort());
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], nutzung: { hole: () => hole(), jetzt: () => jetzt } });
  });
  afterEach(async () => { vi.restoreAllMocks(); await s.app.close(); await w.aufraeumen(); });

  it("fragt nicht beim Start und nicht ohne Anmeldung", async () => {
    expect((await s.app.inject({ url: "/api/nutzung", headers: host })).statusCode).toBe(401);
    expect(hole).not.toHaveBeenCalled();
  });
  it("liefert nur Limits, Zeit und Fehler, keine Kontodaten", async () => {
    const r = await get();
    expect(r.json()).toEqual({ limits: limitsAus(antwort()), zeit: START, fehler: null });
    expect(r.body).not.toMatch(/geheim|team/);
  });
  it("merkt sich den Abruf bis zum Ablauf", async () => {
    await get(); jetzt += GILT_MS - 1; await get();
    expect(hole).toHaveBeenCalledTimes(1);
    jetzt += 1; await get();
    expect(hole).toHaveBeenCalledTimes(2);
  });
  it("frisch fragt neu, aber nicht dichter als der Mindestabstand", async () => {
    await get(); jetzt += FRISCH_ABSTAND_MS - 1; await get(true);
    expect(hole).toHaveBeenCalledTimes(1);
    jetzt += 1; await get(true);
    expect(hole).toHaveBeenCalledTimes(2);
  });
  it("fragt neu, sobald ein Fenster zurückgesetzt wurde", async () => {
    jetzt = Date.parse(FUENF) - 30_000;
    await get(); jetzt += 29_000; await get();
    expect(hole).toHaveBeenCalledTimes(1);
    jetzt += 1_000; await get();
    expect(hole).toHaveBeenCalledTimes(2);
  });
  it("gleichzeitige Aufrufe teilen einen Abruf", async () => {
    let frei = (_: unknown) => {};
    hole = vi.fn(() => new Promise((r) => { frei = r; }));
    const erster = get();
    await vi.waitFor(() => expect(hole).toHaveBeenCalled());
    // Nach Ablauf aller Sperren hält nur noch der laufende Abruf einen zweiten auf
    jetzt += GILT_MS;
    const alle = [erster, get(true), get()];
    await new Promise((r) => setTimeout(r, 50));
    frei(antwort());
    for (const r of await Promise.all(alle)) expect(r.json().limits).toHaveLength(3);
    expect(hole).toHaveBeenCalledTimes(1);
  });
  it("Fehler behält den letzten guten Stand, verrät nichts und wird nach einer Minute neu versucht", async () => {
    await get();
    jetzt += GILT_MS;
    hole = vi.fn(async () => { throw new Error("token abc123"); });
    const r = await get();
    expect(r.json()).toEqual({ limits: limitsAus(antwort()), zeit: START, fehler: "Nicht abrufbar" });
    expect(r.body).not.toContain("abc123");
    hole = vi.fn(async () => antwort(40));
    jetzt += NACH_FEHLER_MS - 1; await get();
    expect(hole).not.toHaveBeenCalled();
    jetzt += 1;
    expect((await get()).json()).toMatchObject({ limits: [{ prozent: 40 }, {}, {}], zeit: jetzt, fehler: null });
  });
  it("die Abfrage selbst zählt nicht als offene Sitzung", async () => {
    const d = path.join(w.claude, "sessions");
    await fs.mkdir(d, { recursive: true });
    const eintrag = (sessionId: string) => fs.writeFile(path.join(d, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId, status: "idle", updatedAt: Date.now() }));
    await eintrag("11111111-1111-4111-8111-111111111111");
    expect(await liveRunde()).toHaveLength(1);
    await eintrag(NUTZUNG_SITZUNG);
    expect(await liveRunde()).toEqual([]);
  });
});

describe("Anzeige", () => {
  it("Rücksetzzeit: heute mit Uhrzeit, sonst mit Wochentag, vorbei gar nicht", () => {
    const mittag = new Date(2026, 11, 22, 12, 0).getTime();
    expect(zurueckText(new Date(2026, 11, 22, 16, 50).getTime(), mittag)).toBe("zurück um 16:50");
    expect(zurueckText(new Date(2026, 11, 27, 9, 0).getTime(), mittag)).toBe("zurück So., 09:00");
    expect(zurueckText(mittag, mittag)).toBeNull();
    expect(zurueckText(null, mittag)).toBeNull();
  });
  it("Farbe wechselt bei 75 und 90 Prozent", () => {
    expect([74, 75, 89, 90, 100].map(nutzungsFarbe)).toEqual(["reihe-2", "warn", "warn", "alarm", "alarm"].map((n) => `var(--color-${n})`));
  });
});
