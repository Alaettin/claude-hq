// Diktat: Route mit Ersatzprozessen (nie das echte Whisper) und Ablauf im Browser mit nachgestelltem Mikrofon.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audioFormat, starteEcht, type DiktatErsatz, type Lauf } from "../server/diktat.ts";
import { baueServer } from "../server/index.ts";
import * as diktat from "../web/src/terminal/diktat.ts";
import * as entwurf from "../web/src/terminal/entwurf.ts";
import { tempWurzeln } from "./hilfe.ts";

const TOKEN = "t".repeat(64);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40)]);

describe("audioFormat", () => {
  it("erkennt die drei Browserformate an den Bytes und sonst nichts", () => {
    expect(audioFormat(WEBM)).toBe("matroska");
    expect(audioFormat(Buffer.from("OggS00000000"))).toBe("ogg");
    expect(audioFormat(Buffer.from("\0\0\0\x20ftypisom"))).toBe("mov");
    for (const x of ["", "OggS", "#EXTM3U\nfile:///c:/geheim", "RIFF0000WAVE"]) expect(audioFormat(Buffer.from(x))).toBeNull();
  });
});

describe("POST /api/diktat", () => {
  let w: Awaited<ReturnType<typeof tempWurzeln>>;
  let s: Awaited<ReturnType<typeof baueServer>>;
  let laeufe: Lauf[];
  let whisper: (l: Lauf) => Promise<number>;
  let temp: string;
  const schreibe = (l: Lauf, text: string) => fs.writeFile(`${l.args[l.args.indexOf("-of") + 1]}.txt`, text);
  const post = (body: Buffer = WEBM, kopf: Record<string, string> = {}) => s.app.inject({ method: "POST", url: "/api/diktat", payload: body,
    headers: { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, "content-type": "audio/webm;codecs=opus", ...kopf } });

  const starten = async (ersatz: DiktatErsatz = {}) => {
    const da = path.join(w.basis, "da");
    await fs.writeFile(da, "");
    s = await baueServer({ token: TOKEN, diktat: {
      temp, teile: () => ({ ffmpeg: "ffmpeg", whisper: da, modell: da, stille: da }),
      starte: async (l) => { laeufe.push(l); return l.datei === "ffmpeg" ? 0 : whisper(l); }, ...ersatz,
    } });
  };
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    w = await tempWurzeln();
    temp = path.join(w.basis, "temp");
    await fs.mkdir(temp);
    laeufe = [];
    whisper = async (l) => { await schreibe(l, " Prüfe die\n Größe. \n"); return 0; };
    await starten();
  });
  afterEach(async () => {
    // Gilt für jeden Fall, auch die gescheiterten: keine Aufnahme bleibt liegen
    expect(await fs.readdir(temp).catch(() => [])).toEqual([]);
    await s.app.close(); await w.aufraeumen(); vi.restoreAllMocks();
  });

  it("liefert den Text in einer Zeile", async () => {
    const r = await post();
    expect([r.statusCode, r.json()]).toEqual([200, { text: "Prüfe die Größe." }]);
    expect(laeufe).toHaveLength(2);
    expect(laeufe[0]!.args.join(" ")).toContain("-protocol_whitelist file -codec_whitelist opus,aac -f matroska -i");
  });
  it("verlangt Anmeldung und eigene Herkunft", async () => {
    expect((await post(WEBM, { cookie: "" })).statusCode).toBe(401);
    expect((await post(WEBM, { origin: "https://fremd.example" })).statusCode).toBe(403);
    expect(laeufe).toEqual([]);
  });
  it("lehnt Fremdes und zu Großes ab, ohne etwas zu starten", async () => {
    expect((await post(Buffer.from("#EXTM3U\nfile:///c:/geheim"))).statusCode).toBe(415);
    expect((await post(WEBM, { "content-type": "video/mp4" })).statusCode).toBe(415);
    expect((await post(Buffer.from("{}"), { "content-type": "application/json" })).statusCode).toBe(415);
    expect((await post(Buffer.alloc(8 * 1024 * 1024 + 1))).statusCode).toBe(413);
    expect(laeufe).toEqual([]);
  });
  it("sagt, was fehlt", async () => {
    await s.app.close();
    await starten({ teile: () => ({ ffmpeg: "ffmpeg", whisper: "x", modell: "x", stille: "x" }) });
    const r = await post();
    expect(r.statusCode).toBe(503);
    expect(r.json().fehler).toContain("diktat:einrichten");
    const g = await s.app.inject({ url: "/api/diktat", headers: { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}` } });
    expect(g.json().bereit).toBe(false);
  });
  it("weicht einmal auf die CPU aus", async () => {
    whisper = async (l) => { if (!l.args.includes("-ng")) return 3; await schreibe(l, "ok"); return 0; };
    expect((await post()).json()).toEqual({ text: "ok" });
    whisper = async () => 3;
    laeufe = [];
    expect((await post()).statusCode).toBe(500);
    expect(laeufe).toHaveLength(3);
  });
  it("Stille ist leerer Text, kein Fehler", async () => {
    whisper = async () => 0;
    expect((await post()).json()).toEqual({ text: "" });
  });
  it("wandelt nacheinander um, ein Fehler hält die Nächsten nicht auf", async () => {
    let gleichzeitig = 0, hoechstens = 0, nr = 0;
    whisper = async (l) => {
      hoechstens = Math.max(hoechstens, ++gleichzeitig);
      await new Promise((r) => setTimeout(r, 20));
      gleichzeitig--;
      if (nr++ === 0) throw new Error("kaputt");
      await schreibe(l, "ok"); return 0;
    };
    expect((await Promise.all([post(), post(), post()])).map((r) => r.statusCode).sort()).toEqual([200, 200, 500]);
    expect(hoechstens).toBe(1);
  });
  it("bricht ab, wenn der Browser auflegt", async () => {
    let gestartet = () => {};
    const da = new Promise<void>((r) => { gestartet = r; });
    let abgebrochen = false;
    let ende = () => {};
    const vorbei = new Promise<void>((r) => { ende = r; });
    whisper = (l) => new Promise((_, nein) => { l.signal.addEventListener("abort", () => { abgebrochen = true; nein(new Error("ab")); ende(); }); gestartet(); });
    await s.app.listen({ host: "127.0.0.1", port: 0 });
    const port = (s.app.server.address() as { port: number }).port;
    const http = await import("node:http");
    const req = http.request({ port, host: "127.0.0.1", method: "POST", path: "/api/diktat", headers: { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, "content-type": "audio/webm" } });
    req.on("error", () => {});
    req.end(WEBM);
    await da;
    req.destroy();
    await vorbei;
    expect(abgebrochen).toBe(true);
    await vi.waitFor(async () => expect(await fs.readdir(temp)).toEqual([]));
  });
  it("löscht beim Start, was ein hartes Ende liegen ließ", async () => {
    await fs.mkdir(path.join(temp, "lauf-alt"));
    await fs.writeFile(path.join(temp, "lauf-alt", "aufnahme"), "x");
    await s.app.listen({ host: "127.0.0.1", port: 0 });
    await vi.waitFor(() => expect(existsSync(path.join(temp, "lauf-alt"))).toBe(false));
    expect((await post()).statusCode).toBe(200);
  });
  it("begrenzt die Wartenden und wird danach wieder frei", async () => {
    let weiter = () => {};
    const tor = new Promise<void>((r) => { weiter = r; });
    whisper = async (l) => { await tor; await schreibe(l, "ok"); return 0; };
    const vier = [post(), post(), post(), post()];
    await vi.waitFor(() => expect(laeufe).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect((await post()).statusCode).toBe(429);
    weiter();
    expect((await Promise.all(vier)).map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    expect((await post()).statusCode).toBe(200);
  });
  it("nimmt Audio nur auf der eigenen Route an", async () => {
    const r = await s.app.inject({ method: "PUT", url: "/api/einstellungen", payload: WEBM, headers: { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, "content-type": "audio/webm" } });
    expect(r.statusCode).toBe(415);
  });
});

describe("starteEcht", () => {
  const lauf = (code: string, zeitlimitMs = 20_000, signal = new AbortController().signal) => starteEcht({ datei: process.execPath, args: ["-e", code], signal, zeitlimitMs });
  it("liefert den Exitcode und gibt keine fremden Variablen weiter", async () => {
    process.env.ANTHROPIC_API_KEY = "geheim";
    try { expect(await lauf("process.exit(process.env.ANTHROPIC_API_KEY ? 1 : 7)")).toBe(7); } finally { delete process.env.ANTHROPIC_API_KEY; }
  });
  it("beendet den Prozess bei Zeitlimit und Abbruch", async () => {
    await expect(lauf("setInterval(()=>{},1000)", 300)).rejects.toThrow("zu lange");
    const a = new AbortController();
    setTimeout(() => a.abort(), 200);
    await expect(lauf("setInterval(()=>{},1000)", 20_000, a.signal)).rejects.toThrow();
  });
  it("meldet ein fehlendes Programm", async () => {
    expect(existsSync("gibtsnicht")).toBe(false);
    await expect(starteEcht({ datei: "gibtsnicht", args: [], signal: new AbortController().signal, zeitlimitMs: 1000 })).rejects.toThrow("ENOENT");
  });
});

describe("textEinfuegen", () => {
  it.each([
    ["", null, "Hallo", "Hallo", 5],
    ["Bitte", null, "prüfen", "Bitte prüfen", 12],
    ["Bitte ", null, "prüfen", "Bitte prüfen", 12],
    ["a c", 2, "b", "a b c", 3],
    ["a c", 1, "b", "a b c", 3],
    ["ab.", 2, "c", "ab c.", 4],
    ["Zeile\n", 6, "neu", "Zeile\nneu", 9],
    ["ab", 99, "c", "ab c", 4],
  ] as const)("%j an %j", (text, stelle, neu, ergebnis, marke) => {
    expect(diktat.textEinfuegen(text, stelle, neu)).toEqual({ text: ergebnis, marke });
  });
});

describe("Ablauf im Browser", () => {
  class Rekorder {
    static letzter: Rekorder;
    static isTypeSupported = () => true;
    state = "inactive";
    mimeType = "audio/webm;codecs=opus";
    ondataavailable: (e: { data: Blob }) => void = () => {};
    onstop: () => void = () => {};
    constructor() { Rekorder.letzter = this; }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; this.ondataavailable({ data: new Blob(["x"]) }); this.onstop(); }
  }
  const spur = { stop: vi.fn() };
  const mikro = vi.fn();
  const rufe = { stelle: () => null as number | null, onText: vi.fn(), onMeldung: vi.fn() };
  let antworten: (() => Promise<Response>)[];
  const json = (o: unknown, status = 200) => async () => new Response(JSON.stringify(o), { status });

  beforeEach(() => {
    vi.clearAllMocks();
    diktat.zuruecksetzenFuerTest(); entwurf.zuruecksetzenFuerTest();
    mikro.mockResolvedValue({ getTracks: () => [spur] });
    antworten = [json({ bereit: true, grund: null })];
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: mikro } });
    vi.stubGlobal("MediaRecorder", Rekorder);
    vi.stubGlobal("fetch", vi.fn(() => antworten.shift()!()));
  });
  afterEach(() => { diktat.verwerfen("a"); entwurf.zuruecksetzenFuerTest(); vi.unstubAllGlobals(); });

  it("setzt den Text in den Stand von jetzt und gibt das Mikrofon frei", async () => {
    await diktat.starten("a", rufe);
    expect(diktat.holen("a").phase).toBe("nimmtAuf");
    entwurf.textSetzen("a", "Inzwischen getippt");
    entwurf.textSetzen("b", "anderer Tab");
    antworten.push(json({ text: "und diktiert" }));
    diktat.stoppen("a");
    expect(diktat.holen("a").phase).toBe("wandeltUm");
    await vi.waitFor(() => expect(rufe.onText).toHaveBeenCalledWith(31));
    expect(entwurf.holen("a").text).toBe("Inzwischen getippt und diktiert");
    expect(entwurf.holen("b").text).toBe("anderer Tab");
    expect(diktat.holen("a").phase).toBe("aus");
    expect(spur.stop).toHaveBeenCalledTimes(1);
  });
  it("verwirft die Aufnahme, ohne etwas zu senden", async () => {
    await diktat.starten("a", rufe);
    diktat.verwerfen("a");
    expect(diktat.holen("a").phase).toBe("aus");
    expect(spur.stop).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("verwirft, während die Erlaubnis noch offen ist, und gibt das Mikrofon trotzdem frei", async () => {
    let geben = (_: unknown) => {};
    mikro.mockReturnValue(new Promise((r) => { geben = r; }));
    const p = diktat.starten("a", rufe);
    await vi.waitFor(() => expect(mikro).toHaveBeenCalled());
    diktat.verwerfen("a");
    geben({ getTracks: () => [spur] });
    await p;
    expect(spur.stop).toHaveBeenCalledTimes(1);
    expect(diktat.holen("a").phase).toBe("aus");
  });
  it("öffnet kein Mikrofon mehr, wenn der Chat während der Frage verlassen wird", async () => {
    let geben = (_: unknown) => {};
    mikro.mockReturnValue(new Promise((r) => { geben = r; }));
    const p = diktat.starten("a", rufe);
    await vi.waitFor(() => expect(mikro).toHaveBeenCalled());
    diktat.verlassen("a");
    geben({ getTracks: () => [spur] });
    await p;
    expect(diktat.holen("a").phase).toBe("aus");
    expect(spur.stop).toHaveBeenCalledTimes(1);
  });
  it("wandelt beim Verlassen um, was schon gesprochen ist", async () => {
    await diktat.starten("a", rufe);
    antworten.push(json({ text: "gerettet" }));
    diktat.verlassen("a");
    await vi.waitFor(() => expect(entwurf.holen("a").text).toBe("gerettet"));
  });
  it("lässt nach einem gescheiterten Start keinen Zeitgeber zurück", async () => {
    vi.useFakeTimers();
    vi.spyOn(Rekorder.prototype, "start").mockImplementationOnce(() => { throw new Error("Spur beendet"); });
    try {
      await diktat.starten("a", rufe);
      expect(vi.getTimerCount()).toBe(0);
      expect(spur.stop).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });
  it("hebt die Aufnahme nach einem Fehler auf und versucht es erneut", async () => {
    await diktat.starten("a", rufe);
    antworten.push(async () => { throw new TypeError("offline"); }, json({ text: "da" }));
    diktat.stoppen("a");
    await vi.waitFor(() => expect(diktat.holen("a").phase).toBe("gescheitert"));
    diktat.erneut("a", rufe);
    await vi.waitFor(() => expect(entwurf.holen("a").text).toBe("da"));
  });
  it("meldet Unlesbares und Stille, ohne die Aufnahme aufzuheben", async () => {
    for (const [a, wort] of [[json({ fehler: "unlesbar" }, 422), "unlesbar"], [json({ text: "" }), "Nichts verstanden"]] as const) {
      antworten = [json({ bereit: true, grund: null }), a];
      await diktat.starten("a", rufe);
      diktat.stoppen("a");
      await vi.waitFor(() => expect(rufe.onMeldung).toHaveBeenLastCalledWith(wort));
      expect(diktat.holen("a").phase).toBe("aus");
    }
  });
  it("öffnet das Mikrofon nicht, wenn der Server nicht kann, und erklärt eine verweigerte Erlaubnis", async () => {
    antworten = [json({ bereit: false, grund: "nicht eingerichtet" })];
    await diktat.starten("a", rufe);
    expect(mikro).not.toHaveBeenCalled();
    expect(rufe.onMeldung).toHaveBeenLastCalledWith("nicht eingerichtet");
    antworten = [json({ bereit: true, grund: null })];
    mikro.mockRejectedValue(Object.assign(new Error(), { name: "NotAllowedError" }));
    await diktat.starten("a", rufe);
    expect(rufe.onMeldung.mock.lastCall![0]).toContain("nicht erlaubt");
    expect(diktat.holen("a").phase).toBe("aus");
  });
});
