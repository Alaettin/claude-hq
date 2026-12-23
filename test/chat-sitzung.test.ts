// Ersatz und Ergänzung für die Chat-Sitzung: Quittungen, Bildgrenzen, Magic Bytes, Entwurf, Sitzungsablauf und der WebSocket in terminal.ts.
// Alles gegen eine Attrappe des SDK, nie gegen ein echtes Claude. Die Hilfen (attrappe, baue) sind aus chat.test.ts kopiert.
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { baueServer } from "../server/index.ts";
import { bilderBegrenzen, ChatLog, chatSitzung, pruefeBilder, VERLAUF_BILDER_MAX } from "../server/chat.ts";
import type { AbfrageFn, ChatOp } from "../server/chat.ts";
import { BILDER_MAX, typAusBytes, type ChatBild, type ChatEintrag, type ChatZustand, type FreigabeEintrag, type NutzerEintrag } from "../web/src/terminal/chat-typen.ts";
import * as entwurf from "../web/src/terminal/entwurf.ts";
import { tempWurzeln } from "./hilfe.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Roh = { [k: string]: any };
const startZustand: ChatZustand = { arbeitet: false, modell: "fable", modus: "default" };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// Köpfe echter Bilddateien (Magic Bytes), je als base64 mit Auffüllung
const kopf = (b: number[], laenge = 24) => Buffer.from([...b, ...new Array(Math.max(0, laenge - b.length)).fill(0)]).toString("base64");
const PNG = kopf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = kopf([0xff, 0xd8, 0xff, 0xe0]);
const GIF = kopf([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP = kopf([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const bild = (daten = PNG, typ: string = "image/png") => ({ typ, daten });
/** Gültiges Bild mit PNG-Kopf, das als base64 genau `zeichen` Zeichen lang ist (Vielfaches von 4) */
const grossesBild = (zeichen: number): ChatBild => ({ typ: "image/png", daten: PNG.slice(0, 8) + "A".repeat(zeichen - 8) });

function attrappe() {
  const eingang: Roh[] = [];
  let warte: { ok: (r: IteratorResult<Roh>) => void; nein: (e: Error) => void } | null = null;
  let zu = false;
  const a = {
    optionen: [] as Roh[], gelesen: [] as unknown[], prioritaeten: [] as unknown[], hintergrund: [] as unknown[], unterbrochen: 0, geschlossen: 0, aufrufe: 0,
    modusHaken: undefined as undefined | ((m: string) => Promise<void>), modellHaken: undefined as undefined | ((m: string) => Promise<void>),
    schiebe(m: Roh) { if (warte) { const w = warte; warte = null; w.ok({ value: m, done: false }); } else eingang.push(m); },
    ende() { zu = true; if (warte) { const w = warte; warte = null; w.ok({ value: undefined, done: true }); } },
    /** Der Strom bricht mit einem Fehler ab, wie wenn claude.exe stirbt */
    scheitern(e: Error) { if (warte) { const w = warte; warte = null; w.nein(e); } },
    fn: ((p) => {
      a.aufrufe++;
      a.optionen.push(p.options);
      zu = false;
      void (async () => { for await (const m of p.prompt) { a.gelesen.push(m.message.content); a.prioritaeten.push(m.priority); } })();
      return {
        [Symbol.asyncIterator]: () => ({
          next: (): Promise<IteratorResult<Roh>> => eingang.length ? Promise.resolve({ value: eingang.shift()!, done: false })
            : zu ? Promise.resolve({ value: undefined, done: true }) : new Promise((ok, nein) => { warte = { ok, nein }; }),
        }),
        interrupt: async () => { a.unterbrochen++; },
        backgroundTasks: async (id?: string) => { a.hintergrund.push(id); return true; },
        setPermissionMode: async (m: string) => { await a.modusHaken?.(m); },
        setModel: async (m: string) => { await a.modellHaken?.(m); },
        close: () => { a.geschlossen++; },
      };
    }) as AbfrageFn,
  };
  return a;
}

const baue = (a: ReturnType<typeof attrappe>, extra: Roh = {}) => {
  const ops: ChatOp[] = [];
  const enden: number[] = [];
  const s = chatSitzung({
    ordner: "C:/x", env: { PATH: "x" }, modell: "fable", modus: "default", abfrage: a.fn,
    senden: (op) => ops.push(op), onEnde: (c) => enden.push(c), ...extra,
  });
  return { s, ops, enden };
};
const nutzer = (s: ReturnType<typeof baue>["s"]) => s.stand().eintraege.filter((e): e is NutzerEintrag => e.art === "nutzer");
const hinweise = (s: ReturnType<typeof baue>["s"]) => s.stand().eintraege.filter((e) => e.art === "hinweis").map((e) => (e as { text: string }).text);

describe("W6: Bildinhalt gegen den Typ prüfen", () => {
  it("typAusBytes erkennt PNG, JPEG, GIF, WebP und sonst nichts", () => {
    const b = (s: string) => Buffer.from(s, "base64");
    expect(typAusBytes(b(PNG))).toBe("image/png");
    expect(typAusBytes(b(JPEG))).toBe("image/jpeg");
    expect(typAusBytes(b(GIF))).toBe("image/gif");
    expect(typAusBytes(b(WEBP))).toBe("image/webp");
    expect(typAusBytes(b(kopf([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])))).toBeNull(); // RIFF, aber WAVE
    expect(typAusBytes(b(kopf([0x3c, 0x73, 0x76, 0x67])))).toBeNull(); // <svg
    expect(typAusBytes([])).toBeNull();
  });

  it("Server nimmt passende Typen an und lehnt einen falschen mit Grund ab", () => {
    expect(pruefeBilder([bild(PNG), bild(JPEG, "image/jpeg"), bild(GIF, "image/gif"), bild(WEBP, "image/webp")])).toMatchObject({ bilder: [{}, {}, {}, {}] });
    expect(pruefeBilder([bild(PNG, "image/jpeg")])).toEqual({ fehler: expect.stringMatching(/Bild 1 passt nicht zu seinem Format \(image\/jpeg\)/) });
    expect(pruefeBilder([bild(PNG), bild(JPEG, "image/webp")])).toEqual({ fehler: expect.stringMatching(/Bild 2 passt nicht/) });
    // Text als base64 mit PNG-Typ
    expect(pruefeBilder([bild(Buffer.from("das ist kein Bild!!").toString("base64"))])).toEqual({ fehler: expect.stringMatching(/passt nicht/) });
  });
});

describe("W2: der Server quittiert jede Nachricht", () => {
  it("annehmen nennt den Grund: beendet, ungültig, leer, Bildfehler", async () => {
    const a = attrappe();
    const { s } = baue(a);
    expect(s.annehmen("Hallo")).toEqual({ ok: true });
    expect(s.annehmen("  ")).toEqual({ ok: false, grund: "Die Nachricht ist leer" });
    expect(s.annehmen(42)).toEqual({ ok: false, grund: "Ungültige Nachricht" });
    expect(s.annehmen("x", [bild(PNG, "image/jpeg")])).toMatchObject({ ok: false, grund: expect.stringMatching(/passt nicht zu seinem Format/) });
    s.beenden();
    expect(s.annehmen("Hallo")).toEqual({ ok: false, grund: "Die Sitzung ist beendet" });
    expect(s.nachricht("Hallo")).toBe(false);
  });
});

describe("W5: Bilder im Puffer haben eine Gesamtgrenze", () => {
  const mitBild = (id: string, b: ChatBild): ChatEintrag => ({ id, zeit: 1, art: "nutzer", text: id, bilder: [b] });
  const daten = (e: ChatEintrag) => (e as NutzerEintrag).bilder![0]!.daten;

  it("bilderBegrenzen: neueste zuerst, was nicht mehr passt, wird Platzhalter", () => {
    const l = grossesBild(400);
    const e = [mitBild("alt", l), mitBild("mitte", l), mitBild("neu", l)];
    bilderBegrenzen(e, 900);
    expect(daten(e[2]!)).toBe(l.daten);
    expect(daten(e[1]!)).toBe(l.daten);
    expect(daten(e[0]!)).toBe("");
    expect((e[0] as NutzerEintrag).bilder![0]!.typ).toBe("image/png");
  });

  it("der lebende Puffer begrenzt beim Hinzufügen, die Seite bekommt den Eintrag trotzdem vollständig", () => {
    const log = new ChatLog(startZustand);
    const gross = grossesBild(Math.floor(VERLAUF_BILDER_MAX / 2 / 4) * 4); // zwei passen, das dritte verdrängt das erste
    const op1 = log.neu(mitBild("e1", gross));
    log.neu(mitBild("e2", gross));
    expect(daten(log.eintraege[0]!)).toBe(gross.daten);
    const op3 = log.neu(mitBild("e3", gross));
    expect(daten(log.eintraege[0]!)).toBe("");
    expect(daten(log.eintraege[1]!)).toBe(gross.daten);
    expect(daten(log.eintraege[2]!)).toBe(gross.daten);
    // Die Operationen tragen den vollen Eintrag, nicht den Platzhalter
    expect(daten((op1 as { eintrag: ChatEintrag }).eintrag)).toBe(gross.daten);
    expect(daten((op3 as { eintrag: ChatEintrag }).eintrag)).toBe(gross.daten);
  });

  it("Fortsetzen übernimmt Einträge nur innerhalb der Grenze", () => {
    const gross = grossesBild(Math.floor(VERLAUF_BILDER_MAX / 2 / 4) * 4);
    const vorher = [mitBild("a", gross), mitBild("b", gross), mitBild("c", gross)];
    const log = new ChatLog(startZustand, vorher);
    expect(log.eintraege.map(daten).map((d) => d.length > 0)).toEqual([false, true, true]);
  });

  it("eine einzige Nachricht über der Grenze lässt keine Bilder im Puffer, die Sitzung sendet sie aber vollständig an Claude", async () => {
    const a = attrappe();
    const { s, ops } = baue(a);
    const viele = Array.from({ length: 7 }, () => grossesBild(Math.floor((5 * 1024 * 1024 * 4) / 3 / 4) * 4 - 4)); // je knapp 5 MiB
    expect(s.nachricht("viele", viele)).toBe(true);
    await tick();
    const gesendet = (a.gelesen[0] as Roh[]).filter((b) => b.type === "image");
    expect(gesendet).toHaveLength(7);
    expect(gesendet.every((b) => b.source.data.length > 1000)).toBe(true);
    const puffer = nutzer(s)[0]!.bilder!;
    const behalten = puffer.filter((b) => b.daten).length;
    expect(behalten).toBeGreaterThan(0);
    expect(behalten).toBeLessThan(7);
    const neu = ops.find((o) => o.op === "neu" && o.eintrag.art === "nutzer") as { eintrag: NutzerEintrag };
    expect(neu.eintrag.bilder!.every((b) => b.daten.length > 1000)).toBe(true);
    s.beenden();
  });
});

describe("W1 und W2 im Entwurfsspeicher", () => {
  beforeEach(() => { vi.useFakeTimers(); entwurf.zuruecksetzenFuerTest(); });
  afterEach(() => { vi.useRealTimers(); });
  const b = (id: string) => ({ id, typ: "image/png" as const, daten: PNG });

  it("W1: Bilder in Arbeit zählen mit, die Gesamtzahl bleibt bei höchstens 10", () => {
    // Zwei schnelle Schübe à 6: der zweite sieht die laufenden sechs und bekommt nur noch vier Plätze
    expect(entwurf.platzReservieren("t", 6)).toBe(6);
    expect(entwurf.platzReservieren("t", 6)).toBe(4);
    expect(entwurf.platzReservieren("t", 3)).toBe(0);
    // Fertige Bilder wechseln von „in Arbeit“ zu „angehängt“, die Summe bleibt
    for (let i = 0; i < 10; i++) { entwurf.bilderAnhaengen("t", [b(`b${i}`)]); entwurf.platzFrei("t"); }
    expect(entwurf.holen("t").bilder).toHaveLength(10);
    expect(entwurf.platzReservieren("t", 1)).toBe(0);
    // Ein Zähler, der öfter freigegeben wird als reserviert, darf nicht ins Negative laufen und Platz erfinden
    entwurf.platzFrei("t"); entwurf.platzFrei("t");
    expect(entwurf.platzReservieren("t", 1)).toBe(0);
  });

  it("W1: auch ohne Reservierung nimmt der Speicher nie mehr als zehn Bilder", () => {
    entwurf.bilderAnhaengen("t", Array.from({ length: 16 }, (_, i) => b(`x${i}`)));
    expect(entwurf.holen("t").bilder).toHaveLength(BILDER_MAX);
    entwurf.bilderAnhaengen("t", [b("zu viel")]);
    expect(entwurf.holen("t").bilder).toHaveLength(BILDER_MAX);
  });

  it("W2: nach angenommen verschwindet nur das Gesendete, Neues im Feld bleibt", () => {
    entwurf.textSetzen("t", "Frage  ");
    entwurf.bilderAnhaengen("t", [b("1"), b("2")]);
    entwurf.abgeschickt("t", "Frage", ["1", "2"]);
    expect(entwurf.holen("t")).toMatchObject({ text: "", bilder: [] });

    entwurf.textSetzen("t", "Frage");
    entwurf.bilderAnhaengen("t", [b("1")]);
    entwurf.textSetzen("t", "Frage und mehr"); // während des Wartens weitergetippt
    entwurf.bilderAnhaengen("t", [b("2")]); // und ein Bild dazu
    entwurf.abgeschickt("t", "Frage", ["1"]);
    expect(entwurf.holen("t").text).toBe("Frage und mehr");
    expect(entwurf.holen("t").bilder.map((x) => x.id)).toEqual(["2"]);
  });
});

describe("Zwischenruf wirkt sofort", () => {
  const init = { type: "system", subtype: "init", session_id: "s1", permissionMode: "default" };
  const werkzeug = (id: string, name: string, eltern: string | null = null) =>
    ({ type: "assistant", parent_tool_use_id: eltern, message: { id: `m-${id}`, content: [{ type: "tool_use", id, name, input: { a: 1 } }] } });
  const start = async (...msgs: Roh[]) => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("erste");
    for (const m of msgs) a.schiebe(m);
    await tick();
    return { a, s };
  };

  it("vor dem Beginn des Zuges next, sonst überholt er die erste Nachricht; im laufenden Text now", async () => {
    const { a, s } = await start();
    s.nachricht("früh");
    a.schiebe(init);
    await tick();
    s.nachricht("im Text");
    await tick();
    expect(a.prioritaeten).toEqual([undefined, "next", "now"]);
    expect(a.hintergrund).toEqual([]);
    s.beenden();
  });

  it("laufender Befehl und Agent gehen in den Hintergrund, nicht aber Schritte des Agenten", async () => {
    const { a, s } = await start(init, werkzeug("b1", "Bash"), werkzeug("a1", "Agent"), werkzeug("b2", "Bash", "a1"));
    s.nachricht("ruf");
    await tick();
    expect(a.hintergrund).toEqual(["b1", "a1"]);
    expect(a.prioritaeten).toEqual([undefined, "next"]);
    expect(a.unterbrochen).toBe(0);
    s.beenden();
  });

  it("task_started nach dem Zwischenruf holt das Verlegen nach, ohne Zwischenruf passiert nichts", async () => {
    const { a, s } = await start(init, werkzeug("b1", "Bash"), { type: "system", subtype: "task_started", tool_use_id: "b1" });
    expect(a.hintergrund).toEqual([]);
    s.nachricht("ruf");
    a.schiebe({ type: "system", subtype: "task_started", tool_use_id: "b1" });
    await tick();
    expect(a.hintergrund).toEqual(["b1", "b1"]);
    s.beenden();
  });

  it("offene Freigabe der Hauptebene: now, auch wenn das Werkzeug ein Befehl ist", async () => {
    const { a, s } = await start(init, werkzeug("b1", "Bash"));
    void a.optionen[0]!.canUseTool("Bash", {}, { signal: new AbortController().signal, toolUseID: "b1" });
    s.nachricht("ruf");
    await tick();
    expect(a.prioritaeten.at(-1)).toBe("now");
    s.beenden();
  });

  it("die Marke fällt mit der nächsten Antwort der Hauptebene, nicht mit der eines Agenten", async () => {
    const { a, s } = await start(init, werkzeug("b1", "Bash"));
    s.nachricht("ruf");
    a.schiebe({ type: "stream_event", parent_tool_use_id: "a1", event: { type: "message_start", message: { id: "x" } } });
    await tick();
    expect(nutzer(s)[1]!.eingereiht).toBe(true);
    a.schiebe({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: "y" } } });
    await tick();
    expect(nutzer(s)[1]!.eingereiht).toBe(false);
    s.beenden();
  });

  it("vom Zwischenruf beendeter Zug zeigt weder Abschluss noch Fehler, ein echter Fehler schon", async () => {
    const { a, s } = await start(init);
    s.nachricht("ruf");
    a.schiebe({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming", usage: {} });
    await tick();
    expect(s.stand().eintraege.map((e) => e.art)).toEqual(["nutzer", "nutzer"]);
    expect(s.stand().zustand.arbeitet).toBe(true);
    a.schiebe({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "model_error", usage: {} });
    await tick();
    expect(s.stand().eintraege.map((e) => e.art)).toEqual(["nutzer", "nutzer", "abschluss", "hinweis"]);
    s.beenden();
  });
});

describe("Sitzung: Ersatz für verlorene Abdeckung", () => {
  it("abbrechen mit eingereihtem Zwischenruf: interrupt, Marke bleibt bis zum result, das result gilt nicht als Fehler", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("erste");
    s.nachricht("zwischenruf");
    expect(nutzer(s).map((e) => e.eingereiht)).toEqual([undefined, true]);
    await s.abbrechen();
    expect(a.unterbrochen).toBe(1);
    expect(hinweise(s)).toContain("Abgebrochen");
    // Der Zwischenruf läuft als eigener Zug an: Claude arbeitet weiter, die Marke steht noch
    expect(s.stand().zustand.arbeitet).toBe(true);
    expect(nutzer(s)[1]!.eingereiht).toBe(true);
    // Das result des unterbrochenen Zuges kommt als Fehler an: kein Abschluss, kein Fehlerhinweis, die Marke ist gelöst
    a.schiebe({ type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 1, usage: {}, errors: ["interrupted"] });
    await tick();
    const st = s.stand();
    expect(st.eintraege.some((e) => e.art === "abschluss")).toBe(false);
    expect(st.eintraege.some((e) => e.art === "hinweis" && e.stufe === "fehler")).toBe(false);
    expect(nutzer(s)[1]!.eingereiht).toBe(false);
    expect(st.zustand.arbeitet).toBe(true);
    // Der zweite Zug endet normal: jetzt ist Ruhe
    a.schiebe({ type: "result", subtype: "success", is_error: false, duration_ms: 1, usage: {} });
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(false);
    expect(s.stand().eintraege.filter((e) => e.art === "abschluss")).toHaveLength(1);
    s.beenden();
  });

  it("abbrechen ohne Zwischenruf beendet die Arbeit sofort", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("erste");
    await s.abbrechen();
    expect(s.stand().zustand.arbeitet).toBe(false);
    a.schiebe({ type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 1, usage: {} });
    await tick();
    expect(s.stand().eintraege.some((e) => e.art === "abschluss")).toBe(false);
    s.beenden();
  });

  it("session_state_changed ist die einzige Quelle für arbeitet, sobald ein solches Ereignis kam", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("los");
    a.schiebe({ type: "system", subtype: "session_state_changed", state: "running" });
    a.schiebe({ type: "result", subtype: "success", is_error: false, duration_ms: 1, usage: {} });
    await tick();
    // result allein beendet nichts: Hintergrund-Agenten laufen weiter
    expect(s.stand().zustand.arbeitet).toBe(true);
    a.schiebe({ type: "system", subtype: "session_state_changed", state: "idle" });
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(false);
    s.beenden();
  });

  it("ohne Zustandsereignisse fällt arbeitet auf den Zähler zurück: zwei Nachrichten, zwei results", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("eins");
    s.nachricht("zwei");
    a.schiebe({ type: "result", subtype: "success", is_error: false, duration_ms: 1, usage: {} });
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(true);
    a.schiebe({ type: "result", subtype: "success", is_error: false, duration_ms: 1, usage: {} });
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(false);
    s.beenden();
  });

  it("init startet einen eingereihten Zug", () => {
    const log = new ChatLog(startZustand);
    log.offen = 1;
    const ops = log.verarbeite({ type: "system", subtype: "init", session_id: "s" });
    expect(ops).toContainEqual({ typ: "chat", op: "zustand", zustand: expect.objectContaining({ arbeitet: true }) });
    expect(log.zustand.arbeitet).toBe(true);
    // Ohne eingereihte Nachricht startet init nichts
    const leer = new ChatLog(startZustand);
    expect(leer.verarbeite({ type: "system", subtype: "init" })).toEqual([]);
    expect(leer.zustand.arbeitet).toBe(false);
  });

  it("unerwartetes Ende: stderr als Hinweis, offene Freigaben mit deny, onEnde mit Code 1", async () => {
    const a = attrappe();
    const { s, enden } = baue(a);
    a.optionen[0].stderr("claude.exe: kaputt im Test\n");
    const ac = new AbortController();
    const antwort = a.optionen[0].canUseTool("Bash", { command: "ls" }, { signal: ac.signal, toolUseID: "tu-1", title: "T" }) as Promise<Roh>;
    await tick();
    expect(s.stand().eintraege.some((e) => e.art === "freigabe" && e.antwort === null)).toBe(true);
    a.scheitern(new Error("Prozess beendet"));
    expect(await antwort).toMatchObject({ behavior: "deny", message: "Sitzung beendet" });
    await tick();
    expect(enden).toEqual([1]);
    const fehler = s.stand().eintraege.filter((e) => e.art === "hinweis" && e.stufe === "fehler").map((e) => (e as { text: string }).text);
    expect(fehler[0]).toMatch(/unerwartet beendet: Prozess beendet\nclaude\.exe: kaputt im Test/);
    expect(s.stand().eintraege.find((e) => e.art === "freigabe")).toMatchObject({ antwort: "abgebrochen" });
    expect(s.nachricht("noch was")).toBe(false);
  });

  it("beenden: schließt die Abfrage, beantwortet Freigaben mit deny, nimmt nichts mehr an, ruft onEnde nicht", async () => {
    const a = attrappe();
    const { s, enden } = baue(a);
    const ac = new AbortController();
    const antwort = a.optionen[0].canUseTool("Bash", { command: "ls" }, { signal: ac.signal, toolUseID: "tu-2" }) as Promise<Roh>;
    await tick();
    s.beenden();
    expect(await antwort).toMatchObject({ behavior: "deny", message: "Sitzung beendet" });
    expect(a.geschlossen).toBe(1);
    expect(a.optionen[0].abortController.signal.aborted).toBe(true);
    expect(s.nachricht("x")).toBe(false);
    s.beenden(); // zweimal ist harmlos
    expect(a.geschlossen).toBe(1);
    await tick();
    expect(enden).toEqual([]);
  });

  it("Modell-Wechsel scheitert: zurücksetzen nur, wenn der Aufruf noch der jüngste ist", async () => {
    // Der erste Wechsel scheitert erst nach dem zweiten: der zweite gilt weiter, nur ein Hinweis kommt
    const a1 = attrappe();
    const { s: s1 } = baue(a1);
    let scheitereErster: () => void = () => {};
    let aufruf = 0;
    a1.modellHaken = () => ++aufruf === 1 ? new Promise<void>((_, nein) => { scheitereErster = () => nein(new Error("nein")); }) : Promise.resolve();
    s1.modell("opus");
    s1.modell("sonnet");
    s1.modell("opus"); // derselbe Wert wie beim scheiternden ersten Aufruf: nur die laufende Nummer unterscheidet sie
    scheitereErster();
    await tick();
    expect(s1.stand().zustand.modell).toBe("opus");
    expect(hinweise(s1).some((h) => /Modell „opus“ ließ sich nicht setzen/.test(h))).toBe(true);
    s1.beenden();

    // Der jüngste Wechsel scheitert: zurück auf den Wert davor
    const a2 = attrappe();
    const { s: s2 } = baue(a2);
    a2.modellHaken = async () => { throw new Error("kaputt"); };
    s2.modell("haiku");
    expect(s2.stand().zustand.modell).toBe("haiku");
    await tick();
    expect(s2.stand().zustand.modell).toBe("fable");
    s2.beenden();
  });

  it("Freigabe aus einem Subagenten übernimmt eltern vom Werkzeug-Eintrag derselben ID", async () => {
    const a = attrappe();
    const { s } = baue(a);
    a.schiebe({ type: "assistant", parent_tool_use_id: "agent-7", message: { id: "m1", content: [{ type: "tool_use", id: "tu-sub", name: "Write", input: { file_path: "x" } }] } });
    await tick();
    const ac = new AbortController();
    void a.optionen[0].canUseTool("Write", { file_path: "x" }, { signal: ac.signal, toolUseID: "tu-sub" });
    await tick();
    const f = s.stand().eintraege.find((e): e is FreigabeEintrag => e.art === "freigabe")!;
    expect(f.eltern).toBe("agent-7");
    expect(f.werkzeugId).toBe("tu-sub");
    // Ohne Werkzeug-Eintrag: Hauptebene
    void a.optionen[0].canUseTool("Write", { file_path: "y" }, { signal: ac.signal, toolUseID: "tu-haupt" });
    await tick();
    expect(s.stand().eintraege.filter((e): e is FreigabeEintrag => e.art === "freigabe").at(-1)!.eltern).toBeNull();
    s.beenden();
  });
});

describe("terminal.ts über den WebSocket", () => {
  const TOKEN = "t".repeat(64);
  const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  let a: ReturnType<typeof attrappe>;
  let verlaufFn: (sitzung: string, opt: { dir: string }) => Promise<Roh[]>;
  const offene: WebSocket[] = [];

  beforeEach(async () => {
    w = await tempWurzeln();
    a = attrappe();
    verlaufFn = async () => [];
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage: a.fn, verlauf: (sit, opt) => verlaufFn(sit, opt) } });
    await s.app.listen({ host: "127.0.0.1", port: 0 }); // nie 3250
  });
  afterEach(async () => {
    for (const ws of offene.splice(0)) ws.terminate();
    await s.app.close();
    await w.aufraeumen();
  });

  const port = () => (s.app.server.address() as { port: number }).port;
  const ordner = () => path.join(w.arbeit, "Claude", "projekt");
  const neu = async (payload: object = {}) => (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: ordner(), ...payload } })).json() as { id: string };
  /** Verbindet und sammelt alle Nachrichten; offen ist erfüllt, sobald die Verbindung steht */
  const verbinde = async (id: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port()}/api/terminals/${id}/ws`, { headers: keks, maxPayload: 200 * 1024 * 1024 });
    offene.push(ws);
    const nachrichten: Roh[] = [];
    ws.on("message", (r) => nachrichten.push(JSON.parse(r.toString())));
    const zu = new Promise<number>((ok) => ws.on("close", (c) => ok(c)));
    await new Promise((ok, nein) => { ws.on("open", ok); ws.on("error", nein); });
    return { ws, nachrichten, zu };
  };
  const bis = async (f: () => boolean, ms = 5000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error("Zeitüberschreitung"); await tick(10); } };
  const sende = (ws: WebSocket, n: object) => ws.send(JSON.stringify(n));
  const quittung = (m: Roh[], id: string) => m.find((x) => (x.typ === "angenommen" || x.typ === "abgelehnt") && x.id === id);

  it("unbekannte id schließt mit 4404", async () => {
    const { zu } = await verbinde("gibt-es-nicht");
    expect(await zu).toBe(4404);
  });

  it("erst der Verlauf, dann die Live-Ereignisse: nichts geht zwischen Stand und Hören verloren", async () => {
    const t = await neu();
    const { ws, nachrichten } = await verbinde(t.id);
    await bis(() => nachrichten.length > 0);
    expect(nachrichten[0]!.typ).toBe("verlauf");
    sende(ws, { typ: "nachricht", id: "n1", text: "Hallo live" });
    await bis(() => !!quittung(nachrichten, "n1"));
    const typen = nachrichten.map((m) => m.typ);
    expect(typen.indexOf("verlauf")).toBe(0);
    const neuOp = nachrichten.find((m) => m.typ === "chat" && m.op === "neu" && m.eintrag.art === "nutzer");
    expect(neuOp?.eintrag.text).toBe("Hallo live");
    expect(nachrichten.indexOf(neuOp!)).toBeGreaterThan(0);
  });

  it("Verlauf aus dem Transkript ist beim ersten Verbinden schon da, auch wenn er langsam kommt", async () => {
    const sitzung = "15f2d56b-0e43-40ca-9a0c-5f629af9420a";
    // Neustart-Fall: Tab steht in terminals.json, der Verlauf wird erst beim Verbinden geholt
    await s.app.close();
    await fs.mkdir(path.join(w.home, ".claude-hq"), { recursive: true });
    await fs.writeFile(path.join(w.home, ".claude-hq", "terminals.json"), JSON.stringify([{ id: "alt", art: "chat", ordner: ordner(), titel: "Alt", sitzung, start: 1, ende: 2, code: 0, laeuft: false }]));
    verlaufFn = async () => { await tick(150); return [{ type: "user", message: { role: "user", content: "Frage von früher" } }]; };
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage: a.fn, verlauf: verlaufFn } });
    await s.app.listen({ host: "127.0.0.1", port: 0 });
    const { nachrichten } = await verbinde("alt");
    await bis(() => nachrichten.length > 0);
    expect(nachrichten[0]!.typ).toBe("verlauf");
    expect(nachrichten[0]!.chat.eintraege.map((e: Roh) => e.text)).toEqual(["Frage von früher"]);
  });

  it("Fortsetzen unter derselben id übernimmt die Einträge", async () => {
    const t = await neu();
    const { ws, nachrichten } = await verbinde(t.id);
    sende(ws, { typ: "nachricht", id: "n1", text: "vor dem Ende" });
    await bis(() => !!quittung(nachrichten, "n1"));
    a.ende();
    await bis(() => nachrichten.some((m) => m.typ === "ende"));
    ws.close();
    const r = await s.app.inject({ method: "POST", url: `/api/terminals/${t.id}/fortsetzen`, headers: keks });
    expect(r.json()).toMatchObject({ id: t.id, laeuft: true });
    const { nachrichten: zweite } = await verbinde(t.id);
    await bis(() => zweite.length > 0);
    expect(zweite[0]!.chat.eintraege.some((e: Roh) => e.art === "nutzer" && e.text === "vor dem Ende")).toBe(true);
    expect(a.aufrufe).toBe(2);
  });

  it("W2: angenommen mit id, abgelehnt mit Grund für Bildfehler und leere Nachricht, ohne id keine Quittung", async () => {
    const t = await neu();
    const { ws, nachrichten } = await verbinde(t.id);
    sende(ws, { typ: "nachricht", id: "gut", text: "Hallo" });
    sende(ws, { typ: "nachricht", id: "schlecht", text: "x", bilder: [bild(PNG, "image/jpeg")] });
    sende(ws, { typ: "nachricht", id: "leer", text: "  " });
    sende(ws, { typ: "nachricht", text: "ohne id" });
    await bis(() => !!quittung(nachrichten, "gut") && !!quittung(nachrichten, "schlecht") && !!quittung(nachrichten, "leer"));
    expect(quittung(nachrichten, "gut")).toEqual({ typ: "angenommen", id: "gut" });
    expect(quittung(nachrichten, "schlecht")).toMatchObject({ typ: "abgelehnt", grund: expect.stringMatching(/passt nicht zu seinem Format/) });
    expect(quittung(nachrichten, "leer")).toMatchObject({ typ: "abgelehnt", grund: "Die Nachricht ist leer" });
    await tick(50);
    expect(nachrichten.filter((m) => m.typ === "angenommen" || m.typ === "abgelehnt")).toHaveLength(3);
  });

  it("W2: eine Nachricht an eine beendete Sitzung wird mit abgelehnt quittiert", async () => {
    const t = await neu();
    const { ws, nachrichten } = await verbinde(t.id);
    sende(ws, { typ: "nachricht", id: "vorher", text: "eins" });
    await bis(() => !!quittung(nachrichten, "vorher"));
    a.ende();
    await bis(() => nachrichten.some((m) => m.typ === "ende"));
    sende(ws, { typ: "nachricht", id: "nachher", text: "zwei" });
    await bis(() => !!quittung(nachrichten, "nachher"));
    expect(quittung(nachrichten, "nachher")).toEqual({ typ: "abgelehnt", id: "nachher", grund: "Die Sitzung ist beendet" });
  });

  it("große Bildnachricht nahe der Grenze geht durch maxPayload, eine darüber wird getrennt, der Server läuft weiter", async () => {
    const t = await neu();
    const { ws, nachrichten } = await verbinde(t.id);
    // Zehn gültige Bilder knapp unter 5 MiB: rund 70 MB JSON
    const fast5 = Math.floor((5 * 1024 * 1024) / 3) * 4;
    const zehn = Array.from({ length: BILDER_MAX }, () => grossesBild(fast5));
    sende(ws, { typ: "nachricht", id: "gross", text: "zehn Bilder", bilder: zehn });
    await bis(() => !!quittung(nachrichten, "gross"), 20000);
    expect(quittung(nachrichten, "gross")).toEqual({ typ: "angenommen", id: "gross" });
    // Der Puffer hält davon nur, was in die Gesamtgrenze passt
    const stand = (await s.app.inject({ method: "GET", url: "/api/terminals", headers: keks })).json();
    expect(stand).toHaveLength(1);
    ws.close();

    // Über 80 MiB: der Server trennt (1009 „zu groß“, beim Client oft nur als 1006 sichtbar), kein Absturz, ein neuer Client wird bedient
    const { ws: ws2, zu } = await verbinde(t.id);
    ws2.send("x".repeat(81 * 1024 * 1024));
    expect([1006, 1009]).toContain(await zu);
    expect((await s.app.inject({ method: "GET", url: "/api/terminals", headers: keks })).statusCode).toBe(200);
    const { ws: ws3, nachrichten: n3 } = await verbinde(t.id);
    sende(ws3, { typ: "nachricht", id: "danach", text: "geht noch" });
    await bis(() => !!quittung(n3, "danach"));
    expect(quittung(n3, "danach")).toMatchObject({ typ: "angenommen" });
  }, 60000);
});
