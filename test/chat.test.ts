import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { baueServer } from "../server/index.ts";
import { ChatLog, chatSitzung, ladeVerlauf } from "../server/chat.ts";
import { chatUmgebung } from "../server/terminal.ts";
import type { AbfrageFn, ChatOp } from "../server/chat.ts";
import type { ChatEintrag, ChatZustand, FreigabeEintrag, WerkzeugEintrag } from "../web/src/terminal/chat-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Roh = { [k: string]: any };
const probe: Roh[] = fs.readFileSync(path.join(import.meta.dirname, "chat-probe.jsonl"), "utf8")
  .split("\n").filter(Boolean).map((z) => JSON.parse(z)).filter((m) => !("FREIGABE" in m));
const startZustand: ChatZustand = { arbeitet: false, modell: "fable", modus: "default" };

// Attrappe für query(): Test schiebt SDK-Nachrichten hinein und liest, was der Server an Claude schickt
function attrappe() {
  const eingang: Roh[] = [];
  let warte: ((r: IteratorResult<Roh>) => void) | null = null;
  let zu = false;
  const a = {
    optionen: [] as Roh[], gelesen: [] as string[], prioritaeten: [] as unknown[], unterbrochen: 0, modi: [] as string[], aufrufe: 0,
    /** Haken vor der Antwort von setPermissionMode/setModel: werfen lässt den Wechsel scheitern */
    modusHaken: undefined as undefined | ((m: string) => Promise<void>), modellHaken: undefined as undefined | ((m: string) => Promise<void>),
    schiebe(m: Roh) { if (warte) { const w = warte; warte = null; w({ value: m, done: false }); } else eingang.push(m); },
    ende() { zu = true; if (warte) { const w = warte; warte = null; w({ value: undefined, done: true }); } },
    fn: ((p) => {
      a.aufrufe++;
      a.optionen.push(p.options);
      zu = false;
      void (async () => { for await (const m of p.prompt) { a.gelesen.push(m.message.content); a.prioritaeten.push(m.priority); } })();
      return {
        [Symbol.asyncIterator]: () => ({
          next: (): Promise<IteratorResult<Roh>> => eingang.length ? Promise.resolve({ value: eingang.shift()!, done: false })
            : zu ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => { warte = r; }),
        }),
        interrupt: async () => { a.unterbrochen++; },
        setPermissionMode: async (m: string) => { a.modi.push(m); await a.modusHaken?.(m); },
        setModel: async (m: string) => { await a.modellHaken?.(m); },
      };
    }) as AbfrageFn,
  };
  return a;
}
const tick = () => new Promise((r) => setTimeout(r, 20));

describe("Normalisierung", () => {
  it("echter Mitschnitt: keine Doppelten, Werkzeug mit Eingabe und Ergebnis, Abschluss", () => {
    const log = new ChatLog(startZustand);
    const ops: ChatOp[] = [];
    for (const m of probe) ops.push(...log.verarbeite(m));
    const arten = log.eintraege.map((e) => e.art);
    expect(arten).toEqual(["denken", "werkzeug", "text", "abschluss"]);
    const w = log.eintraege[1] as WerkzeugEintrag;
    expect(w.name).toBe("Write");
    expect(w.eingabe).toMatchObject({ content: "hi" });
    expect(w.ergebnis).toContain("File created");
    expect(w.fertig).toBe(true);
    const text = log.eintraege[2];
    expect(text).toMatchObject({ art: "text", text: "Die Datei hallo.txt mit dem Inhalt „hi“ wurde im Arbeitsverzeichnis angelegt.", fertig: true });
    expect(log.eintraege[0]).toMatchObject({ art: "denken", fertig: true });
    expect(ops.some((o) => o.op === "delta")).toBe(true);
    expect(log.zustand.arbeitet).toBe(false);
  });

  it("assistant ohne vorherigen Stream legt Einträge direkt an, Werkzeug-Ergebnis wird gekürzt", () => {
    const log = new ChatLog(startZustand);
    log.verarbeite({ type: "assistant", parent_tool_use_id: "agent1", message: { id: "m", content: [{ type: "text", text: "Hallo" }] } });
    log.verarbeite({ type: "assistant", parent_tool_use_id: "agent1", message: { id: "m", content: [{ type: "tool_use", id: "t1", name: "Read", input: { a: 1 } }] } });
    log.verarbeite({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "x".repeat(30000) }], is_error: true }] } });
    expect(log.eintraege).toHaveLength(2);
    expect(log.eintraege[0]).toMatchObject({ art: "text", text: "Hallo", fertig: true, eltern: "agent1" });
    const w = log.eintraege[1] as WerkzeugEintrag;
    expect(w).toMatchObject({ fehler: true, fertig: true });
    expect(w.ergebnis!.length).toBeLessThan(20_100);
    expect(w.ergebnis).toContain("gekürzt");
  });

  it("Fehler-Ergebnis erzeugt zusätzlich einen Hinweis", () => {
    const log = new ChatLog({ ...startZustand, arbeitet: true });
    log.verarbeite({ type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 5, usage: { input_tokens: 1, output_tokens: 2 }, errors: ["kaputt"] });
    expect(log.eintraege.map((e) => e.art)).toEqual(["abschluss", "hinweis"]);
    expect(log.eintraege[1]).toMatchObject({ stufe: "fehler", text: "kaputt" });
  });

  it("Puffer hält höchstens 3000 Einträge", () => {
    const log = new ChatLog(startZustand);
    for (let i = 0; i < 3005; i++) log.hinweis(`h${i}`);
    expect(log.eintraege).toHaveLength(3000);
    expect((log.eintraege[0] as { text: string }).text).toBe("h5");
  });

  it("Verlauf: Nutzer-Text auch als Blockliste, Meta und reines tool_result nicht", async () => {
    const e = await ladeVerlauf("s", "C:/x", startZustand, async () => [
      { type: "user", message: { role: "user", content: "eins" } },
      { type: "user", message: { role: "user", content: [{ type: "text", text: "zwei" }] } },
      { type: "user", isMeta: true, message: { role: "user", content: "meta" } },
      { type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }] } },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } },
    ]);
    expect(e.map((x) => x.art)).toEqual(["nutzer", "nutzer", "werkzeug"]);
    expect((e[2] as WerkzeugEintrag).ergebnis).toBe("ok");
    const fehler = await ladeVerlauf("s", "C:/x", startZustand, async () => { throw new Error("weg"); });
    expect(fehler).toHaveLength(1);
    expect(fehler[0]).toMatchObject({ art: "hinweis", stufe: "fehler" });
  });
});

describe("Korrekturrunde: Normalisierung", () => {
  it("Abschluss zählt Cache-Tokens mit (10)", () => {
    const log = new ChatLog({ ...startZustand, arbeitet: true });
    log.verarbeite({ type: "result", subtype: "success", duration_ms: 1, usage: { input_tokens: 4, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 7 } });
    expect(log.eintraege[0]).toMatchObject({ art: "abschluss", ein: 124, aus: 7, fehler: false });
  });

  it("ANSI-Sequenzen fliegen aus Werkzeug-Ergebnissen (9)", () => {
    const log = new ChatLog(startZustand);
    log.verarbeite({ type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }] } });
    log.verarbeite({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "\u001b[33m42\u001b[39m\n\u001b]0;titel\u0007ok" }] } });
    expect((log.eintraege[0] as WerkzeugEintrag).ergebnis).toBe("42\nok");
  });

  it("chatUmgebung ohne Farbvorgaben, API-Schlüssel bleiben draußen (9)", () => {
    expect(chatUmgebung({ PATH: "x", FORCE_COLOR: "3", COLORTERM: "truecolor", ANTHROPIC_API_KEY: "k" })).toEqual({ PATH: "x", CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1" });
  });

  it("system/status mit permissionMode zieht den Modus nach, fremde Werte nicht (6)", () => {
    const log = new ChatLog({ ...startZustand, modus: "plan" });
    expect(log.verarbeite({ type: "system", subtype: "status", status: null, permissionMode: "default" })).toEqual([
      { typ: "chat", op: "zustand", zustand: { arbeitet: false, modell: "fable", modus: "default" } }]);
    // fremder Wert: kein Zustandswechsel, aber ein Hinweis, je Wert nur einmal (6)
    const fremd = log.verarbeite({ type: "system", subtype: "status", permissionMode: "bypassPermissions" });
    expect(fremd).toHaveLength(1);
    expect(fremd[0]).toMatchObject({ op: "neu", eintrag: { art: "hinweis", stufe: "fehler", text: "Claude meldet den Modus „bypassPermissions“, den HQ nicht kennt. Die Anzeige unten stimmt dann nicht." } });
    expect(log.verarbeite({ type: "system", subtype: "status", permissionMode: "bypassPermissions" })).toEqual([]);
    expect(log.verarbeite({ type: "system", subtype: "init", permissionMode: "dontAsk" })).toHaveLength(1);
    expect(log.verarbeite({ type: "system", subtype: "status", status: "requesting" })).toEqual([]);
    expect(log.zustand.modus).toBe("default");
  });

  it("result nach eigenem Abbruch: kein Fehler-Abschluss, kein Hinweis; offene Einträge werden fertig (7)", () => {
    const log = new ChatLog({ ...startZustand, arbeitet: true });
    log.verarbeite({ type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }, { type: "text", text: "halb" }] } });
    log.eigenerAbbruch = true;
    log.verarbeite({ type: "result", subtype: "error_during_execution", is_error: true, result: "[ede_diagnostic] x" });
    expect(log.eintraege.map((e) => e.art)).toEqual(["werkzeug", "text"]);
    expect(log.eintraege.every((e) => (e as WerkzeugEintrag).fertig)).toBe(true);
    // danach zählt ein echter Fehler wieder
    log.verarbeite({ type: "result", subtype: "error_during_execution", is_error: true, result: "echt" });
    expect(log.eintraege.map((e) => e.art).slice(2)).toEqual(["abschluss", "hinweis"]);
  });

  it("result schließt auch ohne Abbruch offene Einträge der Hauptebene, Subagenten nicht (7)", () => {
    const log = new ChatLog({ ...startZustand, arbeitet: true });
    log.verarbeite({ type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Agent", input: {} }] } });
    log.verarbeite({ type: "assistant", parent_tool_use_id: "t", message: { id: "n", content: [{ type: "tool_use", id: "u", name: "Read", input: {} }] } });
    log.verarbeite({ type: "result", subtype: "success", usage: {} });
    expect((log.hole("t") as WerkzeugEintrag).fertig).toBe(true);
    expect((log.hole("u") as WerkzeugEintrag).fertig).toBe(false);
  });

  it("Verlauf: Abbruchmarker wird Hinweis, Hüllen verschwinden (8)", async () => {
    const u = (content: unknown, extra: Roh = {}) => ({ type: "user", message: { role: "user", content }, ...extra });
    const e = await ladeVerlauf("s", "C:/x", startZustand, async () => [
      u("[Request interrupted by user]"),
      u([{ type: "text", text: "[Request interrupted by user for tool use]" }]),
      u("<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>"),
      u("<local-command-caveat>Caveat</local-command-caveat>"),
      u("<local-command-stdout>ok</local-command-stdout>"),
      u("<system-reminder>x</system-reminder>"),
      u("<system-reminder>x</system-reminder>\nEchte Frage"),
    ]);
    expect(e.map((x) => x.art)).toEqual(["hinweis", "hinweis", "nutzer"]);
    expect(e[0]).toMatchObject({ text: "Abgebrochen" });
    expect(e[2]).toMatchObject({ text: "Echte Frage" });
  });

  it("Stream-Merker wachsen nicht an, Dedupe bleibt (11)", () => {
    const log = new ChatLog(startZustand);
    const intern = log as unknown as { gestreamt: Map<string, unknown>; bloecke: Map<string, unknown>; aktuell: Map<string, unknown> };
    for (let i = 0; i < 50; i++) {
      log.verarbeite({ type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id: `m${i}` } } });
      log.verarbeite({ type: "stream_event", parent_tool_use_id: null, api_message_id: `m${i}`, event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
      log.verarbeite({ type: "assistant", message: { id: `m${i}`, content: [{ type: "text", text: "x" }] } });
    }
    expect(intern.gestreamt.size).toBeLessThanOrEqual(1);
    expect(intern.bloecke.size).toBeLessThanOrEqual(1);
    expect(log.eintraege).toHaveLength(50);
    log.verarbeite({ type: "result", subtype: "success", usage: {} });
    expect(intern.gestreamt.size + intern.bloecke.size + intern.aktuell.size).toBe(0);
  });
});

describe("Fortsetzen mit Bildern", () => {
  const PNG = "iVBORw0KGgo=";
  const nutzerNachricht = (content: Roh[]): Roh => ({ type: "user", uuid: "u", message: { role: "user", content } });
  it("image-Block mit base64 wird bilder, reine Bildnachricht bleibt", async () => {
    const e = await ladeVerlauf("s", "C:/x", startZustand, async () => [
      nutzerNachricht([{ type: "text", text: "Schau" }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: PNG } }]),
      nutzerNachricht([{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }]),
    ]);
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ art: "nutzer", text: "Schau", bilder: [{ typ: "image/jpeg", daten: PNG }] });
    expect(e[1]).toMatchObject({ art: "nutzer", text: "", bilder: [{ typ: "image/png", daten: PNG }] });
  });
  it("url-Quelle, falscher Typ und kaputtes base64 werden Platzhalter statt Absturz", async () => {
    const e = await ladeVerlauf("s", "C:/x", startZustand, async () => [
      nutzerNachricht([{ type: "image", source: { type: "url", url: "https://x/y.png" } }, { type: "image", source: { type: "base64", media_type: "image/bmp", data: PNG } }, { type: "image", source: { type: "base64", media_type: "image/png", data: "@@" } }]),
    ]);
    expect((e[0] as { bilder: unknown[] }).bilder).toEqual([{ typ: "image/png", daten: "" }, { typ: "image/png", daten: "" }, { typ: "image/png", daten: "" }]);
  });
  it("Gesamtgrenze: neueste Bilder bleiben, ältere werden Platzhalter", async () => {
    const gross = "A".repeat(20 * 1024 * 1024);
    const e = await ladeVerlauf("s", "C:/x", startZustand, async () => [
      nutzerNachricht([{ type: "image", source: { type: "base64", media_type: "image/png", data: gross } }]),
      nutzerNachricht([{ type: "image", source: { type: "base64", media_type: "image/png", data: gross } }]),
    ]);
    const bilder = e.map((x) => (x as { bilder: { daten: string }[] }).bilder[0]!.daten.length);
    expect(bilder).toEqual([0, gross.length]);
  });
});

describe("Sitzung", () => {
  const baue = (a: ReturnType<typeof attrappe>, extra: Roh = {}) => {
    const ops: ChatOp[] = [];
    const sitzungen: string[] = [];
    const enden: number[] = [];
    const s = chatSitzung({
      ordner: "C:/x", env: { PATH: "x" }, modell: "fable", modus: "default", abfrage: a.fn,
      senden: (op) => ops.push(op), onSitzung: (id) => sitzungen.push(id), onEnde: (c) => enden.push(c), ...extra,
    });
    return { s, ops, sitzungen, enden };
  };
  const freigabeAnfrage = (a: ReturnType<typeof attrappe>, name: string, input: Roh, suggestions?: Roh[]) => {
    const ac = new AbortController();
    const antwort = a.optionen[0].canUseTool(name, input, { signal: ac.signal, suggestions, toolUseID: `tu-${name}-${Math.random()}`, title: "T" }) as Promise<Roh>;
    return { antwort, ac };
  };
  const offeneFreigabe = (s: ReturnType<typeof baue>["s"]) => s.stand().eintraege.filter((e): e is FreigabeEintrag => e.art === "freigabe" && e.antwort === null).at(-1)!;

  it("Nachricht: Eintrag, Zustand, Eingabestrom; Probelauf füllt die Einträge", async () => {
    const a = attrappe();
    const { s, ops, sitzungen } = baue(a);
    expect(a.optionen[0]).toMatchObject({ cwd: "C:/x", env: { PATH: "x" }, model: "fable", permissionMode: "default", includePartialMessages: true });
    expect(s.nachricht("   ")).toBe(false);
    expect(s.nachricht("Hallo")).toBe(true);
    await tick();
    expect(a.gelesen).toEqual(["Hallo"]);
    expect(s.stand().zustand.arbeitet).toBe(true);
    for (const m of probe) a.schiebe(m);
    await tick();
    expect(sitzungen).toEqual(["15f2d56b-0e43-40ca-9a0c-5f629af9420a"]);
    const st = s.stand();
    expect(st.eintraege.map((e) => e.art)).toEqual(["nutzer", "denken", "werkzeug", "text", "abschluss"]);
    expect(st.zustand.arbeitet).toBe(false);
    expect(ops.at(-1)).toMatchObject({ op: "zustand", zustand: { arbeitet: false } });
    s.beenden();
  });

  it("zu lange Nachricht wird auf 100.000 Zeichen gekürzt", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("a".repeat(150_000));
    await tick();
    expect(a.gelesen[0]).toHaveLength(100_000);
    s.beenden();
  });

  it("Freigabe erlauben, ablehnen, doppelt und unbekannt", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const eingabe = { file_path: "x", content: "y" };
    const r1 = freigabeAnfrage(a, "Write", eingabe);
    await tick();
    const f = offeneFreigabe(s);
    expect(f).toMatchObject({ werkzeug: "Write", immerMoeglich: false });
    s.freigabe("gibt-es-nicht", "erlauben");
    s.freigabe(f.id, "erlauben");
    s.freigabe(f.id, "ablehnen"); // doppelt: ignoriert
    expect(await r1.antwort).toEqual({ behavior: "allow", updatedInput: eingabe });
    expect((s.stand().eintraege.find((e) => e.id === f.id) as FreigabeEintrag).antwort).toBe("erlauben");
    const r2 = freigabeAnfrage(a, "Bash", { command: "ls" });
    await tick();
    s.freigabe(offeneFreigabe(s).id, "ablehnen");
    expect(await r2.antwort).toEqual({ behavior: "deny", message: "Vom Nutzer abgelehnt" });
    s.beenden();
  });

  it("Freigabe immer reicht die Vorschläge durch und zieht den Modus nach", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const vorschlaege = [{ type: "setMode", mode: "acceptEdits", destination: "session" }];
    const r = freigabeAnfrage(a, "Write", { file_path: "x" }, vorschlaege);
    await tick();
    const f = offeneFreigabe(s);
    expect(f.immerMoeglich).toBe(true);
    s.freigabe(f.id, "immer");
    expect(await r.antwort).toEqual({ behavior: "allow", updatedInput: { file_path: "x" }, updatedPermissions: vorschlaege });
    expect(s.stand().zustand.modus).toBe("acceptEdits");
    s.beenden();
  });

  it("AskUserQuestion: nur Record<string,string> wird als answers übernommen", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const input = { questions: [{ question: "Welche?" }] };
    const r = freigabeAnfrage(a, "AskUserQuestion", input);
    await tick();
    s.freigabe(offeneFreigabe(s).id, "erlauben", { "Welche?": "Erste" });
    expect(await r.antwort).toEqual({ behavior: "allow", updatedInput: { ...input, answers: { "Welche?": "Erste" } } });
    const r2 = freigabeAnfrage(a, "AskUserQuestion", input);
    await tick();
    s.freigabe(offeneFreigabe(s).id, "erlauben", { "Welche?": 5 });
    expect(await r2.antwort).toEqual({ behavior: "allow", updatedInput: input });
    s.beenden();
  });

  it("abbrechen unterbricht und beantwortet offene Freigaben mit deny", async () => {
    const a = attrappe();
    const { s } = baue(a);
    s.nachricht("los");
    const r = freigabeAnfrage(a, "Bash", { command: "ls" });
    await tick();
    const id = offeneFreigabe(s).id;
    await s.abbrechen();
    expect(await r.antwort).toMatchObject({ behavior: "deny" });
    expect(a.unterbrochen).toBe(1);
    expect((s.stand().eintraege.find((e) => e.id === id) as FreigabeEintrag).antwort).toBe("abgebrochen");
    expect(s.stand().zustand.arbeitet).toBe(false);
    s.beenden();
  });

  it("Signal-Abbruch markiert die Freigabe als abgebrochen", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const r = freigabeAnfrage(a, "Bash", { command: "ls" });
    await tick();
    const id = offeneFreigabe(s).id;
    r.ac.abort();
    expect(await r.antwort).toMatchObject({ behavior: "deny" });
    expect((s.stand().eintraege.find((e) => e.id === id) as FreigabeEintrag).antwort).toBe("abgebrochen");
    s.beenden();
  });

  it("Modus und Modell: ungültige Werte (auch bypassPermissions) werden ignoriert", () => {
    const a = attrappe();
    const { s } = baue(a);
    s.modus("bypassPermissions");
    s.modus("plan");
    s.modell("gpt");
    s.modell("opus");
    expect(s.stand().zustand).toMatchObject({ modus: "plan", modell: "opus" });
    expect(a.modi).toEqual(["plan"]);
    s.beenden();
  });

  it("Freigabe trägt Werkzeug-ID, Kürzel-Sperre und Pfad; Antworten landen im Eintrag (2)", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const ac = new AbortController();
    const r = a.optionen[0].canUseTool("AskUserQuestion", { questions: [] }, { signal: ac.signal, toolUseID: "tu-1", defaultToNo: true, blockedPath: "C:/fremd" }) as Promise<Roh>;
    await tick();
    const f = offeneFreigabe(s);
    expect(f).toMatchObject({ id: "f:tu-1", werkzeugId: "tu-1", ohneKuerzel: true, pfad: "C:/fremd", antworten: null });
    s.freigabe(f.id, "erlauben", { "Frage?": "Ja" });
    await r;
    expect((s.stand().eintraege.find((e) => e.id === f.id) as FreigabeEintrag).antworten).toEqual({ "Frage?": "Ja" });
    const r2 = freigabeAnfrage(a, "Bash", {});
    await tick();
    expect(offeneFreigabe(s)).toMatchObject({ ohneKuerzel: false, pfad: null });
    s.beenden();
    await r2.antwort;
  });

  it("immer: suppressAlwaysAllowRule sperrt, fremde setMode-Vorschläge fliegen raus (3)", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const sperre = a.optionen[0].canUseTool("Bash", { command: "x" }, { signal: new AbortController().signal, toolUseID: "tu-s", suggestions: [{ type: "addRules" }], suppressAlwaysAllowRule: true }) as Promise<Roh>;
    await tick();
    const f = offeneFreigabe(s);
    expect(f.immerMoeglich).toBe(false);
    s.freigabe(f.id, "immer");
    expect(await sperre).toEqual({ behavior: "allow", updatedInput: { command: "x" } });
    expect((s.stand().eintraege.find((e) => e.id === f.id) as FreigabeEintrag).antwort).toBe("erlauben");
    const gemischt = [{ type: "setMode", mode: "bypassPermissions" }, { type: "addRules", rules: [] }, { type: "setMode", mode: "plan" }];
    const r = freigabeAnfrage(a, "Bash", { command: "y" }, gemischt);
    await tick();
    s.freigabe(offeneFreigabe(s).id, "immer");
    expect(await r.antwort).toEqual({ behavior: "allow", updatedInput: { command: "y" }, updatedPermissions: [gemischt[1], gemischt[2]] });
    expect(s.stand().zustand.modus).toBe("plan");
    s.beenden();
  });

  it("onZustand meldet jede Änderung von Modell und Modus, auch durch Claude selbst (5, 6)", async () => {
    const a = attrappe();
    const meldungen: string[] = [];
    const { s } = baue(a, { onZustand: (z: ChatZustand) => meldungen.push(`${z.modell}/${z.modus}`) });
    s.modell("opus");
    s.modus("plan");
    a.schiebe({ type: "system", subtype: "status", status: null, permissionMode: "default" });
    await tick();
    expect(meldungen).toEqual(["opus/default", "opus/plan", "opus/default"]);
    s.beenden();
  });

  it("Moduswechsel scheitert: alter Wert zurück, Hinweis; ein späterer Wechsel wird nicht überschrieben", async () => {
    const a = attrappe();
    const { s, ops } = baue(a);
    a.modusHaken = async (m) => { if (m === "auto") throw new Error("Auto nicht verfügbar"); };
    s.modus("auto");
    expect(s.stand().zustand.modus).toBe("auto");
    await tick();
    expect(s.stand().zustand.modus).toBe("default");
    expect(s.stand().eintraege.at(-1)).toMatchObject({ art: "hinweis", stufe: "fehler" });
    expect((s.stand().eintraege.at(-1) as { text: string }).text).toContain("Auto nicht verfügbar");
    expect(ops.filter((o) => o.op === "zustand").map((o) => o.op === "zustand" && o.zustand.modus)).toEqual(["auto", "default"]);

    // zwei schnelle Wechsel: der erste scheitert spät, der zweite gilt und bleibt
    let scheitere!: () => void;
    a.modusHaken = (m) => m === "auto" ? new Promise<void>((_, nein) => { scheitere = () => nein(new Error("zu spät")); }) : Promise.resolve();
    s.modus("auto");
    s.modus("plan");
    scheitere();
    await tick();
    expect(s.stand().zustand.modus).toBe("plan");
    expect(s.stand().eintraege.at(-1)).toMatchObject({ art: "hinweis", stufe: "fehler" });

    // Modell genauso
    a.modellHaken = async () => { throw new Error("kein Modell"); };
    s.modell("opus");
    await tick();
    expect(s.stand().zustand.modell).toBe("fable");
    expect(s.stand().eintraege.at(-1)).toMatchObject({ art: "hinweis", stufe: "fehler" });
    // gültiger Wechsel bleibt ohne Hinweis
    a.modellHaken = undefined;
    const vorher = s.stand().eintraege.length;
    s.modell("haiku");
    await tick();
    expect(s.stand()).toMatchObject({ zustand: { modell: "haiku" } });
    expect(s.stand().eintraege).toHaveLength(vorher);
    s.beenden();
  });

  it("init mit anderem Modus als angefordert: der gemeldete gilt, dazu ein Hinweis", async () => {
    const a = attrappe();
    const { s } = baue(a, { modus: "auto" });
    a.schiebe({ type: "system", subtype: "init", session_id: "s1", permissionMode: "default" });
    await tick();
    expect(s.stand().zustand.modus).toBe("default");
    expect(s.stand().eintraege).toMatchObject([{ art: "hinweis", stufe: "info" }]);
    // status ohne Abweichung vom aktuellen Wert bleibt still
    a.schiebe({ type: "system", subtype: "status", status: null, permissionMode: "default" });
    await tick();
    expect(s.stand().eintraege).toHaveLength(1);
    s.beenden();
  });

  it("Zwischenruf: wird angenommen, priority next, Marke eingereiht; arbeitet endet erst nach dem letzten Zug", async () => {
    const a = attrappe();
    const { s } = baue(a);
    const ergebnis = () => a.schiebe({ type: "result", subtype: "success", is_error: false, result: "ok", usage: {}, duration_ms: 1 });
    const nutzer = () => s.stand().eintraege.filter((e) => e.art === "nutzer") as { text: string; eingereiht?: boolean }[];
    expect(s.nachricht("erste")).toBe(true);
    expect(s.nachricht("Zwischenruf")).toBe(true);
    await tick();
    expect(a.gelesen).toEqual(["erste", "Zwischenruf"]);
    expect(a.prioritaeten).toEqual([undefined, "next"]);
    expect(nutzer().map((n) => !!n.eingereiht)).toEqual([false, true]);
    expect(s.stand().zustand.arbeitet).toBe(true);
    // Zug 1 endet: Zwischenruf ist jetzt dran, Claude arbeitet weiter
    ergebnis();
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(true);
    expect(nutzer().map((n) => !!n.eingereiht)).toEqual([false, false]);
    // Zug 2 endet: jetzt ist Ruhe
    ergebnis();
    await tick();
    expect(s.stand().zustand.arbeitet).toBe(false);
    // danach geht eine Nachricht wieder ohne Marke und Vorrang
    s.nachricht("später");
    await tick();
    expect(a.prioritaeten.at(-1)).toBeUndefined();
    expect(nutzer().at(-1)!.eingereiht).toBeUndefined();
    s.beenden();
  });

  describe("Bilder", () => {
    const PNG = "iVBORw0KGgo="; // gültiges base64, 8 Bytes
    const WEBP = Buffer.from("RIFF\0\0\0\0WEBP").toString("base64"); // Kopf eines WebP, der Server prüft die Magic Bytes
    const bild = (daten = PNG, typ = "image/png") => ({ typ, daten });
    const hinweise = (s: ReturnType<typeof baue>["s"]) => s.stand().eintraege.filter((e) => e.art === "hinweis").map((e) => (e as { text: string }).text);

    it("Text und Bild gehen als Blockliste an das SDK, der Eintrag trägt bilder", async () => {
      const a = attrappe();
      const { s } = baue(a);
      expect(s.nachricht("Was ist das?", [bild()])).toBe(true);
      await tick();
      expect(a.gelesen[0]).toEqual([{ type: "text", text: "Was ist das?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }]);
      expect(s.stand().eintraege[0]).toMatchObject({ art: "nutzer", text: "Was ist das?", bilder: [bild()] });
      s.beenden();
    });

    it("reine Bildnachricht: kein Text-Block, wird angenommen", async () => {
      const a = attrappe();
      const { s } = baue(a);
      expect(s.nachricht("  ", [bild(WEBP, "image/webp")])).toBe(true);
      expect(s.nachricht("", undefined)).toBe(false);
      expect(s.nachricht("", [])).toBe(false);
      await tick();
      expect(a.gelesen).toEqual([[{ type: "image", source: { type: "base64", media_type: "image/webp", data: WEBP } }]]);
      s.beenden();
    });

    it("ungültige Bilder: abgelehnt mit Hinweis, nichts geht an das SDK", async () => {
      const a = attrappe();
      const { s } = baue(a);
      const zuGross = "A".repeat(Math.ceil((5 * 1024 * 1024 + 1) / 3) * 4);
      const faelle: [unknown, RegExp][] = [
        [[bild(PNG, "image/svg+xml")], /Bild 1 hat kein erlaubtes Format/],
        [[bild(PNG), bild("!!!!")], /Bild 2 ist beschädigt/],
        [[bild("iVBORw0KGgo")], /beschädigt/], // Länge kein Vielfaches von 4
        [[bild("")], /beschädigt/],
        [[bild(zuGross)], /größer als 5 MB/],
        [Array.from({ length: 11 }, () => bild()), /höchstens 10 Bilder/],
        ["kein array", /ungültigem Format/],
      ] as unknown as [unknown, RegExp][];
      for (const [bilder, muster] of faelle) {
        const vorher = hinweise(s).length;
        expect(s.nachricht("x", bilder)).toBe(false);
        expect(hinweise(s).at(-1)).toMatch(muster);
        expect(hinweise(s).length).toBe(vorher + 1);
      }
      await tick();
      expect(a.gelesen).toEqual([]);
      expect(s.stand().eintraege.some((e) => e.art === "nutzer")).toBe(false);
      s.beenden();
    });

    it("Grenzfall: 10 Bilder und knapp 5 MB gehen durch", async () => {
      const a = attrappe();
      const { s } = baue(a);
      const fuenfMB = PNG.slice(0, 8) + "A".repeat(Math.floor((5 * 1024 * 1024) / 3) * 4 - 8); // größtes Vielfaches von 3 Bytes unter 5 MiB, mit PNG-Kopf
      expect(s.nachricht("", [bild(fuenfMB)])).toBe(true);

      expect(s.nachricht("", Array.from({ length: 10 }, () => bild()))).toBe(true);
      s.beenden();
    });

    it("Zwischenruf mit Bild trägt priority next", async () => {
      const a = attrappe();
      const { s } = baue(a);
      s.nachricht("erste");
      s.nachricht("", [bild()]);
      await tick();
      expect(a.prioritaeten).toEqual([undefined, "next"]);
      s.beenden();
    });
  });
});
