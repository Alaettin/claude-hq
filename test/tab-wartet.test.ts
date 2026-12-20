// Ein Chat-Tab meldet, wenn Claude auf den Nutzer wartet (Freigabe, Frage, Plan), und der Kanal
// /api/terminals/ereignisse trägt das an alle Tabs. Alles gegen eine Attrappe des SDK.
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { chatSitzung, type AbfrageFn } from "../server/chat.ts";
import { wartetWort } from "../web/src/terminal/typen.ts";
import { tempWurzeln } from "./hilfe.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Roh = { [k: string]: any };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/** SDK-Attrappe: merkt sich die Optionen (für canUseTool), der Strom endet erst mit ende() */
function attrappe() {
  let fertig: (() => void) | null = null;
  const a = {
    optionen: [] as Roh[],
    ende() { fertig?.(); },
    fn: ((p) => {
      a.optionen.push(p.options);
      void (async () => { for await (const _ of p.prompt) { /* verbrauchen */ } })();
      return {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<IteratorResult<Roh>>((ok) => { fertig = () => ok({ value: undefined, done: true }); }),
        }),
        interrupt: async () => {},
      };
    }) as AbfrageFn,
  };
  return a;
}
const frage = (a: ReturnType<typeof attrappe>, name: string, id: string) =>
  a.optionen.at(-1)!.canUseTool(name, {}, { signal: new AbortController().signal, toolUseID: id }) as Promise<Roh>;

describe("onWartet", () => {
  const baue = () => {
    const a = attrappe();
    const meldungen: (string | null)[] = [];
    const s = chatSitzung({ ordner: "C:/x", env: {}, modell: "fable", modus: "default", abfrage: a.fn, senden: () => {}, onWartet: (w) => meldungen.push(w) });
    return { a, s, meldungen };
  };

  it("meldet das Werkzeug beim Anlegen und null nach Erlauben oder Ablehnen", async () => {
    const { a, s, meldungen } = baue();
    void frage(a, "AskUserQuestion", "tu-1");
    await tick();
    expect(meldungen).toEqual(["AskUserQuestion"]);
    s.freigabe("f:tu-1", "erlauben", { "F?": "A" });
    expect(meldungen).toEqual(["AskUserQuestion", null]);
    void frage(a, "Bash", "tu-2");
    await tick();
    s.freigabe("f:tu-2", "ablehnen");
    expect(meldungen).toEqual(["AskUserQuestion", null, "Bash", null]);
    s.beenden();
  });

  it("zwei offene: erst nach der letzten Antwort null, dazwischen das verbleibende Werkzeug", async () => {
    const { a, s, meldungen } = baue();
    void frage(a, "Write", "tu-1");
    void frage(a, "ExitPlanMode", "tu-2");
    await tick();
    expect(meldungen).toEqual(["Write"]);
    s.freigabe("f:tu-1", "erlauben");
    expect(meldungen).toEqual(["Write", "ExitPlanMode"]);
    s.freigabe("f:tu-2", "erlauben");
    expect(meldungen).toEqual(["Write", "ExitPlanMode", null]);
    s.beenden();
  });

  it("Abbruch und Sitzungsende melden null", async () => {
    const { a, s, meldungen } = baue();
    void frage(a, "Bash", "tu-1");
    await tick();
    await s.abbrechen();
    expect(meldungen).toEqual(["Bash", null]);

    const b = baue();
    void frage(b.a, "Bash", "tu-1");
    await tick();
    b.a.ende();
    await tick();
    expect(b.meldungen).toEqual(["Bash", null]);
  });

  it("Wort für die Tab-Marke", () => {
    expect(wartetWort("AskUserQuestion")).toEqual({ wort: "Frage", frage: true });
    expect(wartetWort("ExitPlanMode")).toEqual({ wort: "Plan", frage: true });
    expect(wartetWort("Bash")).toEqual({ wort: "Freigabe", frage: false });
  });
});

describe("Kanal /api/terminals/ereignisse", () => {
  const TOKEN = "t".repeat(64);
  const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  let a: ReturnType<typeof attrappe>;
  let anfrage: http.ClientRequest | null = null;

  beforeEach(async () => {
    w = await tempWurzeln();
    a = attrappe();
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [], chat: { abfrage: a.fn, verlauf: async () => [] } });
    await s.app.listen({ host: "127.0.0.1", port: 0 }); // nie 3250
  });
  afterEach(async () => {
    anfrage?.destroy();
    a.ende();
    await s.app.close();
    await w.aufraeumen();
  });

  /** Hört auf dem Kanal und sammelt die info-Daten */
  const hoeren = (pfad = "/api/terminals/ereignisse", kopf: Record<string, string> = keks) => new Promise<{ status: number; infos: Roh[] }>((ok) => {
    const infos: Roh[] = [];
    const port = (s.app.server.address() as { port: number }).port;
    anfrage = http.get({ host: "127.0.0.1", port, path: pfad, headers: kopf }, (res) => {
      let rest = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => {
        rest += d;
        let i;
        while ((i = rest.indexOf("\n\n")) >= 0) {
          const block = rest.slice(0, i); rest = rest.slice(i + 2);
          const daten = block.split("\n").find((z) => z.startsWith("data: "));
          if (block.includes("event: info") && daten) infos.push(JSON.parse(daten.slice(6)));
        }
      });
      ok({ status: res.statusCode ?? 0, infos });
    });
    // Beim Aufräumen bricht destroy() die Verbindung ab, das ist gewollt
    anfrage.on("error", () => {});
  });
  const bis = async (f: () => boolean, ms = 3000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error("Zeitüberschreitung"); await tick(10); } };

  it("trägt wartet an alle Beobachter, /api/terminals kennt das Feld, nach der Antwort ist es weg", async () => {
    const { infos } = await hoeren();
    const t = (await s.app.inject({ method: "POST", url: "/api/terminals", headers: keks, payload: { art: "chat", ordner: path.join(w.arbeit, "Claude", "projekt") } })).json() as { id: string };
    void frage(a, "AskUserQuestion", "tu-1");
    await bis(() => infos.some((i) => i.id === t.id && i.wartet === "AskUserQuestion"));
    const liste = (await s.app.inject({ url: "/api/terminals", headers: keks })).json() as Roh[];
    expect(liste.find((x) => x.id === t.id)?.wartet).toBe("AskUserQuestion");

    // Antwort über den WebSocket-Weg ist hier nicht nötig: die Sitzung beenden räumt die offene Frage ab
    a.ende();
    await bis(() => { const l = infos.filter((i) => i.id === t.id).at(-1); return !!l && !("wartet" in l) && l.laeuft === false; });
    const danach = (await s.app.inject({ url: "/api/terminals", headers: keks })).json() as Roh[];
    expect(danach.find((x) => x.id === t.id)?.wartet).toBeUndefined();
  });

  it("ohne Schlüssel kein Zugang", async () => {
    const { status } = await hoeren("/api/terminals/ereignisse", { host: "127.0.0.1:3250" });
    expect(status).toBe(401);
  });
});
