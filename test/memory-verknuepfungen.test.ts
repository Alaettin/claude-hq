import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pruefeMemory, verknuepfungen } from "../server/befunde/memory.ts";
import { neuerKontext } from "../server/befunde/typen.ts";
import type { Datei } from "../server/inventar.ts";

let ordner = "";
afterEach(async () => { if (ordner) await fs.rm(ordner, { recursive: true, force: true }); ordner = ""; });

const fm = (name: string, koerper: string) => `---\nname: ${name}\ndescription: x\ntype: feedback\n---\n${koerper}\n`;

async function offeneLinks(dateien: Record<string, string>, archiv: string[] = []) {
  ordner = await fs.mkdtemp(path.join(os.tmpdir(), "hq-mem-"));
  await fs.mkdir(path.join(ordner, "archiv"));
  for (const a of archiv) await fs.writeFile(path.join(ordner, "archiv", a), fm(a, ""));
  const inv: Datei[] = [];
  for (const [name, text] of Object.entries(dateien)) {
    const pfad = path.join(ordner, name);
    await fs.writeFile(pfad, text);
    inv.push({ pfad, name, gruppe: "memory", imIndex: true } as unknown as Datei);
  }
  const b = await pruefeMemory(neuerKontext(inv, []));
  return b.find((x) => x.id === "memory-offene-links")?.detail?.split("\n") ?? [];
}

describe("Memory-Verknüpfungen", () => {
  it("Ziel per Dateiname mit Bindestrichen, per Name und im Archiv gilt als geschrieben", async () => {
    const offen = await offeneLinks({
      "feedback_a_b.md": fm("feedback_a_b", "Siehe [[feedback-c-d]] und [[Projekt X]] und [[project-alt]]."),
      "feedback_c_d.md": fm("Projekt X", "Siehe [[feedback_a_b]]."),
    }, ["project_alt.md"]);
    expect(offen).toEqual([]);
  });

  it("echte Lücken bleiben gemeldet", async () => {
    const offen = await offeneLinks({ "feedback_a.md": fm("feedback_a", "Siehe [[feedback-fehlt]].") });
    expect(offen).toEqual(["feedback_a.md → feedback-fehlt"]);
  });

  it("[[…]] in Code ist keine Verknüpfung", () => {
    expect(verknuepfungen("Text `[[…]]` und\n```\n[[x]]\n```\nund [[echt]]")).toEqual(["echt"]);
  });
});
