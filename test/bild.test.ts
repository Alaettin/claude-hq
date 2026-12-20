// Bilderzeugung über Codex (Ersatz-Codex als Node-Skript), Werkzeug-Handler im Chat und der Endpunkt /api/bilder/:id.
// Nie gegen echtes Codex und nie gegen echte Ordner: CLAUDE_HQ_HOME zeigt auf einen Temp-Ordner.
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baueServer } from "../server/index.ts";
import { bildPfad, bilderOrdner, erzeugeBild } from "../server/bild.ts";
import { ChatLog, bildName, bildWerkzeug, chatSitzung } from "../server/chat.ts";
import type { AbfrageFn, ChatOp } from "../server/chat.ts";
import type { BildSchritt, WerkzeugEintrag } from "../web/src/terminal/chat-typen.ts";
import { tempWurzeln } from "./hilfe.ts";

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4]);
const UUID_A = "11111111-2222-3333-4444-555555555555";

// Ersatz-Codex: argv[2] ist der Modus, der Rest sind die Argumente von codex exec. Bilder legt er wie Codex unter CODEX_HOME ab.
const SKRIPT = `
const fs = require("fs"), path = require("path");
const modus = process.argv[2];
const args = process.argv.slice(3);
const home = process.env.CODEX_HOME;
const tid = modus === "traversal" ? "../entwischt" : "01a29352-2cca-7743-a17b-78ae1533ef7c";
const z = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4]);
const ablegen = (ordner, name, inhalt) => { fs.mkdirSync(ordner, { recursive: true }); fs.writeFileSync(path.join(ordner, name), inhalt); };
(async () => {
  fs.writeFileSync(path.join(process.cwd(), "info.json"), JSON.stringify({ args, env: process.env, cwd: process.cwd() }));
  if (modus === "haengt") { z({ type: "thread.started", thread_id: tid }); setInterval(() => {}, 1000); return; }
  if (modus === "fehler") { process.stderr.write("erste\\nCodex-Fehler: nicht angemeldet\\n"); process.exit(1); }
  if (modus === "ereignis") { z({ type: "turn.failed", error: { message: "Kontingent aufgebraucht" } }); process.exit(1); }
  await new Promise((r) => { process.stdin.on("end", r); process.stdin.resume(); }); // hängt, wenn stdin offen bleibt
  const teile = JSON.stringify({ type: "thread.started", thread_id: tid }) + "\\n" + JSON.stringify({ type: "turn.started" }).slice(0, 10);
  process.stdout.write(teile); await warte(30);               // Zeile über die Chunk-Grenze
  process.stdout.write(JSON.stringify({ type: "turn.started" }).slice(10) + "\\n"); await warte(30);
  z({ type: "unbekannt", x: 1 }); process.stdout.write("kein json\\n");
  z({ type: "item.started", item: { type: "tool_call", tool: "exec" } });
  const zeichnet = JSON.stringify({ type: "item.started", item: { type: "tool_call", tool: "image_generation" } }) + "\\n";
  process.stdout.write(zeichnet.slice(0, 20)); await warte(30); process.stdout.write(zeichnet.slice(20)); await warte(30);
  z({ type: "item.completed", item: { type: "tool_call", tool: "image_generation" } }); await warte(30);
  if (modus === "befehl") { z({ type: "item.started", item: { type: "command_execution" } }); await warte(1500); }
  const dir = path.join(home, "generated_images", tid);
  if (modus === "ok" || modus === "befehl") ablegen(dir, "exec-x.png", png);
  if (modus === "text") ablegen(dir, "exec-x.png", "kein bild, nur text hier");
  if (modus === "traversal") fs.mkdirSync(path.join(home, "generated_images"), { recursive: true });
  if (modus === "traversal") ablegen(path.join(home, "entwischt"), "exec-x.png", png);
  if (modus === "draussen") { fs.mkdirSync(dir, { recursive: true }); ablegen(path.join(home, "generated_images"), "exec-y.png", png); }
  z({ type: "turn.completed" });
})();
`;

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let skript: string;
let codexHome: string;
const altHome = process.env.CODEX_HOME;
beforeEach(async () => {
  w = await tempWurzeln();
  codexHome = path.join(w.basis, "codex-home");
  process.env.CODEX_HOME = codexHome;
  skript = path.join(w.basis, "codex-ersatz.cjs");
  await fs.writeFile(skript, SKRIPT);
});
afterEach(async () => {
  if (altHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = altHome;
  await w.aufraeumen();
});

const ersatz = (modus: string) => [process.execPath, skript, modus];
const lauf = (modus: string, extra: Partial<Parameters<typeof erzeugeBild>[0]> = {}) => {
  const schritte: [BildSchritt, string | undefined][] = [];
  const ziel = bildPfad(UUID_A);
  const p = erzeugeBild({ prompt: "Ein roter Ball", ziel, codexBefehl: ersatz(modus), codexHome, onSchritt: (s, f) => schritte.push([s, f]), ...extra });
  return { p, schritte, ziel };
};

describe("erzeugeBild", () => {
  it("meldet die Schrittfolge, puffert über Chunk-Grenzen und ignoriert Unbekanntes", async () => {
    const { p, schritte, ziel } = lauf("ok");
    const r = await p;
    expect(r.ok).toBe(true);
    expect(schritte.map((s) => s[0])).toEqual(["start", "verbindet", "zeichnet", "speichert", "fertig"]);
    expect((await fs.readFile(ziel)).subarray(0, 4)).toEqual(PNG_BYTES.subarray(0, 4));
  });

  const infoLesen = async () => JSON.parse(await fs.readFile(path.join(bilderOrdner(), "info.json"), "utf8"));

  it("startet Codex mit den festen Argumenten, schreibgeschützt und im Ordner der Zieldatei", async () => {
    await lauf("ok").p;
    const info = await infoLesen();
    expect(await fs.realpath(info.cwd)).toBe(await fs.realpath(bilderOrdner()));
    expect(info.args.slice(0, 20)).toEqual(["exec", "--json", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only",
      "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "plugins",
      "--disable", "sleep_tool", "--disable", "tool_suggest", "-c", "mcp_servers={}"]);
    expect(info.args.slice(20, -1)).toEqual(["-c", 'web_search="disabled"', "-m", "gpt-6-luna", "-c", "model_reasoning_effort=low", "-c", 'approval_policy="never"']);
    expect(info.args).not.toContain("danger-full-access");
    const text = info.args.at(-1) as string;
    expect(text.startsWith("$imagegen Erzeuge genau ein Bild")).toBe(true);
    expect(text.endsWith("\n\nBeschreibung: Ein roter Ball")).toBe(true);
    expect(text).not.toMatch(/Speichere/);
  });

  it("die Umgebung ist eine Positivliste: weder API-Schlüssel noch Fremdvariablen", async () => {
    process.env.OPENAI_API_KEY = "sk-test-nie-weitergeben";
    process.env.CODEX_API_KEY = "sk-codex-nie-weitergeben";
    process.env.HQ_GEHEIM = "nie-weitergeben";
    try { await lauf("ok").p; } finally { delete process.env.OPENAI_API_KEY; delete process.env.CODEX_API_KEY; delete process.env.HQ_GEHEIM; }
    const { env } = await infoLesen();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.CODEX_API_KEY).toBeUndefined();
    expect(env.HQ_GEHEIM).toBeUndefined();
    expect(env.CODEX_HOME).toBe(codexHome);
  });

  it("ein command_execution-Ereignis bricht ab und hinterlässt keine Datei", async () => {
    const { p, ziel } = lauf("befehl");
    const r = await p;
    expect(r).toEqual({ ok: false, fehler: "Codex wollte mehr als ein Bild erzeugen, abgebrochen" });
    await expect(fs.access(ziel)).rejects.toThrow();
  });

  it("eine thread_id mit ../ wird ignoriert: kein Bild", async () => {
    const { p, ziel } = lauf("traversal");
    const r = await p;
    expect(r).toEqual({ ok: false, fehler: "Codex hat kein Bild abgelegt" });
    await expect(fs.access(ziel)).rejects.toThrow();
  });

  it("ein Bild außerhalb des thread-Ordners wird nicht genommen", async () => {
    const { p, ziel } = lauf("draussen");
    expect((await p).ok).toBe(false);
    await expect(fs.access(ziel)).rejects.toThrow();
  });

  it("eine Beschreibung über 4000 Zeichen wird abgelehnt, ohne Codex zu starten", async () => {
    const r = await lauf("ok", { prompt: "x".repeat(4001) }).p;
    expect(r.ok).toBe(false);
    await expect(fs.access(path.join(bilderOrdner(), "info.json"))).rejects.toThrow();
    expect((await lauf("ok", { prompt: "x".repeat(4000) }).p).ok).toBe(true);
  });

  it("Exit 1 ohne Datei: Fehler mit der letzten stderr-Zeile", async () => {
    const { p, schritte, ziel } = lauf("fehler");
    const r = await p;
    expect(r).toEqual({ ok: false, fehler: "Codex-Fehler: nicht angemeldet" });
    expect(schritte.at(-1)).toEqual(["fehler", "Codex-Fehler: nicht angemeldet"]);
    await expect(fs.access(ziel)).rejects.toThrow();
  });

  it("nimmt die Meldung aus einem turn.failed-Ereignis", async () => {
    expect(await lauf("ereignis").p).toEqual({ ok: false, fehler: "Kontingent aufgebraucht" });
  });

  it("Exit 0 ohne Bild oder mit Text statt Bild ist ein Fehler", async () => {
    for (const modus of ["leer", "text"]) {
      const { p, ziel } = lauf(modus);
      const r = await p;
      expect(r.ok, modus).toBe(false);
      await expect(fs.access(ziel)).rejects.toThrow();
    }
  });

  it("Abbruch beendet den Prozess und meldet Fehler", async () => {
    const ab = new AbortController();
    const { p, schritte } = lauf("haengt", { signal: ab.signal });
    await new Promise((r) => setTimeout(r, 400));
    ab.abort();
    const r = await p;
    expect(r).toEqual({ ok: false, fehler: "Abgebrochen" });
    expect(schritte.at(-1)).toEqual(["fehler", "Abgebrochen"]);
  });

  it("Zeitlimit beendet den Prozess", async () => {
    const r = await lauf("haengt", { zeitlimitMs: 300 }).p;
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fehler).toMatch(/Zeitlimit/);
  });

  it("fehlender Befehl: kurze Fehlermeldung statt Absturz", async () => {
    const r = await lauf("ok", { codexBefehl: ["gibt-es-nicht-xyz"] }).p;
    expect(r.ok).toBe(false);
  });
});

describe("Bildwerkzeug im Chat", () => {
  const aufbau = () => {
    const ops: ChatOp[] = [];
    const log = new ChatLog({ arbeitet: true, modell: "fable", modus: "default" });
    const neu = (id: string) => log.neu({ id, art: "werkzeug", name: "mcp__hq__bild", eingabe: null, ergebnis: null, fehler: false, fertig: false, zeit: Date.now(), eltern: null } as WerkzeugEintrag);
    const laufend = new Set<AbortController>();
    const t = bildWerkzeug(log, (o) => { for (const x of o) if (x) ops.push(x); }, laufend, ersatz("ok"));
    return { ops, log, neu, laufend, t };
  };

  it("setzt den Stand am jüngsten offenen Bild-Eintrag und liefert die UUID zurück", async () => {
    const { log, neu, t, ops } = aufbau();
    neu("alt"); neu("jung");
    const r = await t.handler({ prompt: "x", name: "Roter Ball?!" }, {});
    expect(r.isError).toBeFalsy();
    const e = log.hole("jung") as WerkzeugEintrag;
    expect(e.bild?.schritt).toBe("fertig");
    expect(e.bild?.name).toBe("Roter Ball");
    expect((log.hole("alt") as WerkzeugEintrag).bild).toBeUndefined();
    expect(r.content[0]).toMatchObject({ type: "text", text: `Bild ${e.bild!.id} erstellt und dem Nutzer angezeigt. Keine weitere Antwort nötig.` });
    const schritte = ops.flatMap((o) => (o.op === "aendern" && o.id === "jung" && "bild" in o.felder ? [(o.felder as WerkzeugEintrag).bild!.schritt] : []));
    expect(schritte).toEqual(["start", "verbindet", "zeichnet", "speichert", "fertig"]);
    // Das spätere tool_result lässt das Bild stehen
    log.verarbeite({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "jung", content: "ok" }] } });
    expect((log.hole("jung") as WerkzeugEintrag).bild?.schritt).toBe("fertig");
    expect((log.hole("jung") as WerkzeugEintrag).fertig).toBe(true);
  });

  it("Fehler gibt isError zurück und setzt den Fehlerstand", async () => {
    const { log, neu, ops } = aufbau();
    neu("w1");
    const t = bildWerkzeug(log, (o) => { for (const x of o) if (x) ops.push(x); }, new Set(), ersatz("fehler"));
    const r = await t.handler({ prompt: "x", name: undefined }, {});
    expect(r.isError).toBe(true);
    expect((log.hole("w1") as WerkzeugEintrag).bild).toMatchObject({ schritt: "fehler", fehler: "Codex-Fehler: nicht angemeldet", id: null, name: "bild" });
  });

  it("Abbrechen über die laufende Menge beendet die Erzeugung", async () => {
    const { log, neu, ops, laufend } = aufbau();
    neu("w1");
    const t = bildWerkzeug(log, (o) => { for (const x of o) if (x) ops.push(x); }, laufend, ersatz("haengt"));
    const p = t.handler({ prompt: "x", name: undefined }, {});
    await new Promise((r) => setTimeout(r, 500));
    expect(laufend.size).toBe(1);
    for (const b of laufend) b.abort();
    const r = await p;
    expect(r.isError).toBe(true);
    expect((log.hole("w1") as WerkzeugEintrag).bild?.fehler).toBe("Abgebrochen");
  });

  it("Verlauf: UUID aus dem Ergebnistext, nur wenn die Datei existiert", async () => {
    await fs.mkdir(bilderOrdner(), { recursive: true });
    await fs.writeFile(bildPfad(UUID_A), PNG_BYTES);
    const log = new ChatLog({ arbeitet: false, modell: "fable", modus: "default" });
    const folge = (id: string, uuid: string) => {
      log.verarbeite({ type: "assistant", message: { id: `m${id}`, content: [{ type: "tool_use", id, name: "mcp__hq__bild", input: { prompt: "x", name: "Ball" } }] } }, true);
      log.verarbeite({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `Bild ${uuid} erstellt und dem Nutzer angezeigt.` }] }] } }, true);
    };
    folge("a", UUID_A);
    folge("b", "99999999-2222-3333-4444-555555555555");
    expect((log.hole("a") as WerkzeugEintrag).bild).toMatchObject({ schritt: "fertig", id: UUID_A, name: "Ball", fehler: null });
    expect((log.hole("b") as WerkzeugEintrag).bild).toBeUndefined();
  });

  it("die Sitzung übergibt Server und Freigabe an das SDK, ohne den Systemprompt zu ändern", () => {
    let optionen: Record<string, unknown> = {};
    const fn: AbfrageFn = (p) => { optionen = p.options; return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }; };
    const s = chatSitzung({ ordner: "C:/x", env: {}, modell: "fable", modus: "default", abfrage: fn, senden: () => {} });
    expect(Object.keys(optionen.mcpServers as object)).toEqual(["hq"]);
    expect(optionen.allowedTools).toEqual(["mcp__hq__bild"]);
    expect(optionen.systemPrompt).toBeUndefined();
    s.beenden();
  });

  it("bildName filtert streng", () => {
    expect(bildName("../../etc/pa<ss>wd")).toBe("etcpasswd");
    expect(bildName("Größe ß_-x")).toBe("Größe ß_-x");
    expect(bildName("a".repeat(100))).toHaveLength(60);
    expect(bildName("///")).toBe("bild");
    expect(bildName(undefined)).toBe("bild");
  });
});

describe("GET /api/bilder/:id", () => {
  const TOKEN = "t".repeat(32);
  const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}` };
  let s: Awaited<ReturnType<typeof baueServer>>;
  beforeEach(async () => {
    s = await baueServer({ port: 3250, token: TOKEN, devPorts: [] });
    await fs.mkdir(bilderOrdner(), { recursive: true });
    await fs.writeFile(bildPfad(UUID_A), PNG_BYTES);
  });
  afterEach(async () => { await s.app.close(); });
  const hole = (url: string, headers: Record<string, string> = keks) => s.app.inject({ method: "GET", url, headers });

  it("liefert ein gültiges Bild mit den Schutzköpfen", async () => {
    const r = await hole(`/api/bilder/${UUID_A}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toMatch(/^image\/png/);
    expect(r.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["content-disposition"]).toBeUndefined();
    expect(r.rawPayload.equals(PNG_BYTES)).toBe(true);
  });

  it("ohne Anmeldung 401", async () => {
    expect((await hole(`/api/bilder/${UUID_A}`, { host: keks.host })).statusCode).toBe(401);
  });

  it("Nicht-UUID und Pfadtricks werden abgelehnt, unbekannte ID gibt 404", async () => {
    expect((await hole("/api/bilder/abc")).statusCode).toBe(400);
    expect((await hole("/api/bilder/..%2F..%2Fschluessel")).statusCode).toBe(400);
    expect((await hole(`/api/bilder/${UUID_A}.png`)).statusCode).toBe(400);
    expect((await hole("/api/bilder/99999999-2222-3333-4444-555555555555")).statusCode).toBe(404);
  });

  it("eine Verknüpfung aus dem Bilderordner heraus wird nicht ausgeliefert", async () => {
    const draussen = path.join(w.basis, "draussen.png");
    await fs.writeFile(draussen, PNG_BYTES);
    const id = "22222222-2222-3333-4444-555555555555";
    try { await fs.symlink(draussen, bildPfad(id)); } catch { return; } // ohne Symlink-Recht unter Windows nicht prüfbar
    expect((await hole(`/api/bilder/${id}`)).statusCode).toBe(404);
  });

  it("eine Datei ohne Bildkopf wird nicht ausgeliefert", async () => {
    const id = "33333333-2222-3333-4444-555555555555";
    await fs.writeFile(bildPfad(id), "<html>nein</html>");
    expect((await hole(`/api/bilder/${id}`)).statusCode).toBe(404);
  });

  it("download=1 setzt den Dateinamen aus dem gefilterten Namen", async () => {
    const r = await hole(`/api/bilder/${UUID_A}?download=1&name=${encodeURIComponent('Mein "Bild"/../ä')}`);
    expect(r.headers["content-disposition"]).toBe('attachment; filename="Mein Bild.ä.png"'.replace(".ä", "ä"));
    const k = await hole(`/api/bilder/${UUID_A}?download=1`);
    expect(k.headers["content-disposition"]).toBe('attachment; filename="bild.png"');
    const l = await hole(`/api/bilder/${UUID_A}?download=1&name=${"a".repeat(80)}`);
    expect(l.headers["content-disposition"]).toBe(`attachment; filename="${"a".repeat(60)}.png"`);
  });
});
