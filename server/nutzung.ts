// Limits des Claude-Abos (5 Stunden, Woche, Woche je Modell): dieselben Daten wie /usage, über das Agent SDK.
// Der Abruf schickt keinen Prompt und verbraucht keine Tokens. Vertrag mit der Seite: web/src/nutzung-typen.ts.
import fs from "node:fs/promises";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { FastifyInstance } from "fastify";
import { claudeKandidaten } from "./claude-pfad.ts";
import { wurzeln } from "./pfade.ts";
import { NUTZUNG_SITZUNG } from "./sitzungen/register.ts";
import { chatUmgebung } from "./terminal.ts";
import type { NutzungAntwort, NutzungsLimit } from "../web/src/nutzung-typen.ts";

/** Ersatz für Tests: Abruf (liefert die rohe SDK-Antwort) und Uhr */
export interface NutzungErsatz { hole?: () => Promise<unknown>; jetzt?: () => number }

export const GILT_MS = 5 * 60_000;
export const NACH_FEHLER_MS = 60_000;
export const FRISCH_ABSTAND_MS = 15_000;
const ZEITGRENZE_MS = 20_000;

const istObjekt = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null && !Array.isArray(o);

const FENSTER = [["five_hour", "5 Stunden"], ["seven_day", "Woche"], ["seven_day_opus", "Woche Opus"], ["seven_day_sonnet", "Woche Sonnet"]] as const;

/**
 * Die SDK-Methode ist als experimentell markiert: unbekannte und leere Felder fallen weg.
 * Fehlt rate_limits trotz rate_limits_available, ist das ein Fehler und kein Abo ohne Limits.
 */
export function limitsAus(roh: unknown): NutzungsLimit[] {
  if (!istObjekt(roh) || typeof roh.rate_limits_available !== "boolean") throw new Error("Unbekannte Antwort");
  if (!roh.rate_limits_available) return [];
  const r = roh.rate_limits;
  if (!istObjekt(r)) throw new Error("Limits fehlen in der Antwort");
  const aus = new Map<string, NutzungsLimit>();
  const nimm = (name: string, f: unknown) => {
    if (!istObjekt(f) || typeof f.utilization !== "number" || !Number.isFinite(f.utilization) || aus.has(name)) return;
    const z = typeof f.resets_at === "string" ? Date.parse(f.resets_at) : NaN;
    aus.set(name, { name, prozent: Math.max(0, Math.round(f.utilization)), zurueck: Number.isFinite(z) ? z : null });
  };
  for (const [feld, name] of FENSTER) nimm(name, r[feld]);
  if (Array.isArray(r.model_scoped)) for (const m of r.model_scoped.slice(0, 10)) {
    if (istObjekt(m) && typeof m.display_name === "string" && m.display_name.trim()) nimm(`Woche ${m.display_name.trim().slice(0, 40)}`, m);
  }
  return [...aus.values()];
}

let claudePfad: string | null = null;

async function echterAbruf(): Promise<unknown> {
  claudePfad ??= (await claudeKandidaten())[0]?.pfad ?? null;
  if (!claudePfad) throw new Error("claude wurde nicht gefunden");
  const cwd = wurzeln().hq;
  await fs.mkdir(cwd, { recursive: true });
  // Ein Eingabestrom, der nie etwas sendet: der Prozess beantwortet nur die Steueranfrage
  let ende = () => {};
  const still = new Promise<void>((r) => { ende = r; });
  const q = query({
    // eslint-disable-next-line require-yield
    prompt: (async function* () { await still; })(),
    // Ohne Einstellungen, Hooks, MCP-Server, Werkzeuge und Transkript
    options: {
      cwd, env: chatUmgebung(process.env), pathToClaudeCodeExecutable: claudePfad, sessionId: NUTZUNG_SITZUNG,
      settingSources: [], strictMcpConfig: true, mcpServers: {}, tools: [], persistSession: false,
    },
  });
  let uhr: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      new Promise<never>((_, nein) => { uhr = setTimeout(() => nein(new Error("Zeitüberschreitung")), ZEITGRENZE_MS); }),
    ]);
  } catch (e) {
    claudePfad = null; // nach einem Update der Erweiterung stimmt der gemerkte Pfad nicht mehr
    throw e;
  } finally {
    clearTimeout(uhr);
    ende();
    q.close();
  }
}

export async function nutzungRouten(app: FastifyInstance, o: { ersatz?: NutzungErsatz } = {}) {
  const hole = o.ersatz?.hole ?? echterAbruf;
  const jetzt = o.ersatz?.jetzt ?? Date.now;
  let stand: NutzungAntwort = { limits: [], zeit: null, fehler: null };
  let versuch: number | null = null;
  let laeuft: Promise<void> | null = null;

  const abruf = async () => {
    versuch = jetzt();
    try {
      stand = { limits: limitsAus(await hole()), zeit: jetzt(), fehler: null };
    } catch (e) {
      console.error("Abo-Nutzung nicht abrufbar:", (e as Error)?.message ?? e);
      stand = { ...stand, fehler: "Nicht abrufbar" };
    }
  };
  const faellig = (frisch: boolean) => {
    if (versuch === null) return true;
    const alter = jetzt() - versuch;
    if (frisch) return alter >= FRISCH_ABSTAND_MS;
    if (stand.fehler) return alter >= NACH_FEHLER_MS;
    // Ein Fenster, das seit dem Abruf zurückgesetzt wurde, zeigt sonst bis zu fünf Minuten den alten Wert
    return alter >= GILT_MS || stand.limits.some((l) => l.zurueck !== null && l.zurueck > stand.zeit! && l.zurueck <= jetzt());
  };

  app.get("/api/nutzung", async (req): Promise<NutzungAntwort> => {
    if (!laeuft && faellig((req.query as { frisch?: string }).frisch === "1")) {
      laeuft = abruf().finally(() => { laeuft = null; });
    }
    await laeuft;
    return stand;
  });
}
