import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inventar } from "../server/inventar.ts";
import { projekte } from "../server/projekte.ts";
import { neuerKontext } from "../server/befunde/typen.ts";
import { pruefeGedankenstriche, pruefeVerweise } from "../server/befunde/texte.ts";
import { pruefeAufraeumen } from "../server/befunde/aufraeumen.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
beforeEach(async () => { w = await tempWurzeln(); });
afterEach(async () => { await w.aufraeumen(); });

const kontext = async () => { const inv = await inventar(); return neuerKontext(inv, await projekte(inv)); };
const schreibe = async (pfad: string, text: string) => { await fs.mkdir(path.dirname(pfad), { recursive: true }); await fs.writeFile(pfad, text); };
const DASH = "\u2013";

describe("Prüfung Gedankenstriche", () => {
  it("eine Datei unter _Archiv erzeugt keinen Strichbefund und keinen Verweisbefund", async () => {
    const archiv = path.join(w.arbeit, "Claude", "_Archiv", "alt", "CLAUDE.md");
    await schreibe(archiv, `Alt ${DASH} vorbei, siehe \`~/gibt-es-nicht/x\`\n`);
    const k = await kontext();
    expect(k.inventar.some((d) => d.pfad === archiv)).toBe(true);
    expect(await pruefeGedankenstriche(k)).toEqual([]);
    expect(await pruefeVerweise(k)).toEqual([]);
  });

  it("außerhalb von _Archiv wird weiter gemeldet", async () => {
    await schreibe(path.join(w.arbeit, "Claude", "projekt", "CLAUDE.md"), `Ein ${DASH} Strich, siehe \`~/gibt-es-nicht/x\`\n`);
    const k = await kontext();
    expect(await pruefeGedankenstriche(k)).toHaveLength(1);
    expect(await pruefeVerweise(k)).toHaveLength(1);
  });

  it("die Regelzeile mit dem Wort Gedankenstrich zählt nicht, eine zweite Zeile mit Strich weiterhin", async () => {
    const md = path.join(w.claude, "CLAUDE.md");
    await schreibe(md, `- **Keine Gedankenstriche** (${DASH} oder \u2014) in Inhalten.\n`);
    expect(await pruefeGedankenstriche(await kontext())).toEqual([]);
    await schreibe(md, `- **Keine Gedankenstriche** (${DASH} oder \u2014) in Inhalten.\nEin Strich ${DASH} hier.\n`);
    const b = await pruefeGedankenstriche(await kontext());
    expect(b).toHaveLength(1);
    expect(b[0].titel).toMatch(/^1 Gedankenstrich in/);
    expect(b[0].zeile).toBe(2);
  });
});

describe("Befund Projekte ohne CLAUDE.md", () => {
  it("trägt einen Auftrag, der die Projekte nennt", async () => {
    await fs.mkdir(path.join(w.arbeit, "Claude", "projekt", ".git"), { recursive: true });
    const b = (await pruefeAufraeumen(await kontext())).find((x) => x.id === "projekte-ohne-claude-md");
    expect(b?.auftrag).toMatch(/CLAUDE\.md/);
    expect(b?.auftrag).toContain("CLAUDE.md: projekt.");
  });
});
