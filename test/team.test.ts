import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alleLaeufe, familie, kopfDerSitzung, laeufeDerSitzung, rollen, werteAus } from "../server/team.ts";
import { baueServer } from "../server/index.ts";
import { pruefeTeam } from "../server/befunde/team.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
beforeEach(async () => { w = await tempWurzeln(); });
afterEach(async () => { await w.aufraeumen(); });

const SITZUNG = "11111111-2222-3333-4444-555555555555";
const JETZT = Date.parse("2026-12-19T12:00:00Z");
const leer = { ein: 0, aus: 0, cacheLesen: 0, cacheSchreiben: 0 };

async function rolle(ordner: string, name: string, kopf: string) {
  await fs.mkdir(ordner, { recursive: true });
  await fs.writeFile(path.join(ordner, `${name}.md`), `---\n${kopf}\n---\nText\n`);
}

// Zwei Zeilen derselben Antwort (gleiche id, gleiche usage) dürfen nur einmal zählen
function antwort(id: string, modell: string, zeit: string, ein: number) {
  const usage = { input_tokens: ein, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const z = (c: unknown) => JSON.stringify({ type: "assistant", timestamp: zeit, message: { id, model: modell, usage, content: [c] } });
  return [z({ type: "text", text: "a" }), z({ type: "tool_use", name: "Grep", input: {} })].join("\n");
}

async function lauf(agent: string, meta: Record<string, unknown>, zeilen: string) {
  const unter = path.join(w.claude, "projects", "c--projekt", SITZUNG, "subagents");
  await fs.mkdir(unter, { recursive: true });
  await fs.writeFile(path.join(unter, `agent-${agent}.jsonl`), zeilen + "\n");
  await fs.writeFile(path.join(unter, `agent-${agent}.meta.json`), JSON.stringify(meta));
}

describe("Rollen", () => {
  it("liest globale und Projektrollen, Projektrolle mit gleichem Namen überschreibt", async () => {
    await rolle(path.join(w.claude, "agents"), "erkunder", "name: erkunder\ndescription: Sucht und liest\ntools: Read, Grep");
    await rolle(path.join(w.claude, "agents"), "stumm", "name: stumm");
    const p = path.join(w.arbeit, "Claude", "projekt");
    await rolle(path.join(p, ".claude", "agents"), "erkunder", "name: erkunder\ndescription: Projekteigen");
    const r = await rollen([{ name: "projekt", pfad: p }]);
    expect(r.map((x) => [x.name, x.quelle, x.ueberschreibt])).toEqual([
      ["erkunder", "global", false], ["stumm", "global", false], ["erkunder", "projekt", true],
    ]);
    expect(r[0].werkzeuge).toBe("Read, Grep");
  });
});

describe("Läufe", () => {
  it("liest Rolle, Modell aus den Antworten, Modellangabe und Tokens je Antwort einmal", async () => {
    await lauf("a1", { agentType: "erkunder", description: "Suche", model: "haiku", launchedOnNamedModel: true, finished: true },
      antwort("m1", "claude-haiku-5-5", "2026-12-19T10:00:00Z", 100));
    await lauf("a2", { agentType: "general-purpose", isBuiltIn: true, model: "claude-fable-5-2", modelNotNamed: true, finished: false },
      antwort("m2", "claude-fable-5-2", "2026-12-19T11:00:00Z", 50));
    await lauf("a3", { agentType: "Explore" }, antwort("m3", "claude-opus-5-5", "2026-12-19T11:30:00Z", 5));
    const l = await alleLaeufe();
    expect(l.map((x) => [x.rolle, x.familie, x.modellGenannt, x.fertig])).toEqual([
      ["erkunder", "haiku", true, true], ["general-purpose", "fable", false, false], ["Explore", "opus", null, false],
    ]);
    expect(l[0].tokens.ein).toBe(100);
    expect(l[0].werkzeuge.Grep).toBe(1);
    expect(l[0].id).toBe(`${SITZUNG}/a1`);
    expect((await laeufeDerSitzung(SITZUNG)).length).toBe(3);
    // Ausbruch über .. würde ohne ID-Prüfung den echten Ordner treffen
    expect(await laeufeDerSitzung(`../c--projekt/${SITZUNG}`)).toEqual([]);
  });

  it("Kopf aus dem Haupttranskript: Modellwechsel zeigt das neue Modell, Tokens je Modell getrennt; null ohne Transkript", async () => {
    const ordner = path.join(w.claude, "projects", "c--projekt");
    expect(await kopfDerSitzung(SITZUNG)).toBeNull();
    await fs.mkdir(ordner, { recursive: true });
    // Zwei Fable-Antworten, dann Wechsel auf Opus: die Mehrheit ist Fable, der Kopf ist jetzt Opus
    const synthetisch = JSON.stringify({ type: "assistant", timestamp: "2026-12-19T09:07:00Z", message: { id: "s1", model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "text", text: "x" }] } });
    const zeilen = [antwort("k1", "claude-fable-5-2", "2026-12-19T09:00:00Z", 7), antwort("k2", "claude-fable-5-2", "2026-12-19T09:05:00Z", 3), antwort("k3", "claude-opus-5-5", "2026-12-19T09:06:00Z", 1), synthetisch];
    await fs.writeFile(path.join(ordner, `${SITZUNG}.jsonl`), zeilen.join("\n") + "\n");
    const k = await kopfDerSitzung(SITZUNG);
    expect(k).toMatchObject({ familie: "opus", modell: "claude-opus-5-5" });
    expect(k!.tokens.ein).toBe(11);
    expect(k!.tokens.aus).toBe(30);
    expect(k!.jeFamilie).toEqual({ fable: { ein: 10, aus: 20, cacheLesen: 0, cacheSchreiben: 0 }, opus: { ein: 1, aus: 10, cacheLesen: 0, cacheSchreiben: 0 } });
  });

  it("Route liefert laeufe und kopf", async () => {
    const TOKEN = "t".repeat(64);
    const keks = { host: "127.0.0.1:3250", cookie: `hq=${TOKEN}`, origin: "http://127.0.0.1:3250" };
    const s = await baueServer({ port: 3250, token: TOKEN, devPorts: [] });
    try {
      const leerAntwort = await s.app.inject({ url: `/api/team/sitzung/${SITZUNG}`, headers: keks });
      expect(leerAntwort.json()).toEqual({ laeufe: [], kopf: null });
      await lauf("a1", { agentType: "erkunder", finished: true }, antwort("m1", "claude-haiku-5-5", "2026-12-19T10:00:00Z", 100));
      await fs.writeFile(path.join(w.claude, "projects", "c--projekt", `${SITZUNG}.jsonl`), antwort("k1", "claude-fable-5-2", "2026-12-19T09:00:00Z", 5) + "\n");
      const r = (await s.app.inject({ url: `/api/team/sitzung/${SITZUNG}`, headers: keks })).json();
      expect(r.laeufe).toHaveLength(1);
      expect(r.kopf).toMatchObject({ familie: "fable", tokens: { ein: 5 } });
    } finally { await s.app.close(); }
  });

  it("Familie aus Alias und voller ID", () => {
    expect(familie("haiku")).toBe("haiku");
    expect(familie("claude-sonnet-5-5")).toBe("sonnet");
    expect(familie("claude-fable-5-2")).toBe("fable");
    expect(familie(null)).toBe("andere");
  });
});

describe("Auswertung und Befunde", () => {
  it("summiert je Rolle und Modell, meldet ohne Modell, teure Leser und Rollen ohne Beschreibung", async () => {
    await rolle(path.join(w.claude, "agents"), "stumm", "name: stumm");
    await lauf("a1", { agentType: "erkunder", modelNotNamed: true }, antwort("m1", "claude-opus-5-5", "2026-12-19T10:00:00Z", 100));
    await lauf("a2", { agentType: "erkunder", launchedOnNamedModel: true }, antwort("m2", "claude-haiku-5-5", "2026-12-19T10:05:00Z", 10));
    // Ohne Modell, aber die Rolle bringt Haiku mit: kein teures Erbe
    await lauf("a4", { agentType: "web-fetch", modelNotNamed: true }, antwort("m4", "claude-haiku-5-5", "2026-12-19T10:10:00Z", 1));
    await lauf("alt", { agentType: "erkunder", modelNotNamed: true }, antwort("m3", "claude-opus-5-5", "2026-11-01T10:00:00Z", 1));
    const t = werteAus(await rollen([]), await alleLaeufe(), [{ familie: "fable", tokens: { ...leer, ein: 1000 } }]);
    const e = t.jeRolle.find((r) => r.rolle === "erkunder")!;
    expect(e.aufrufe).toBe(3);
    expect(e.ohneModell).toBe(2);
    expect(e.familien).toEqual({ opus: 2, haiku: 1 });
    expect(t.kopfTokens).toBe(1000);
    expect(t.teamTokens).toBe(100 + 10 + 1 + 1 + 40);
    expect(t.ohneModell).toBe(3);
    expect(t.teuerGeerbt).toBe(2);
    const b = pruefeTeam(t, JETZT);
    // Der alte Lauf vom November liegt außerhalb der 14 Tage
    expect(b.find((x) => x.id === "team-ohne-modell")?.titel).toMatch(/^1 Delegation /);
    expect(b.find((x) => x.id === "team-teure-leser")?.titel).toMatch(/^1 Lese/);
    expect(b.some((x) => x.titel === "Rolle stumm hat keine Beschreibung")).toBe(true);
  });
});
