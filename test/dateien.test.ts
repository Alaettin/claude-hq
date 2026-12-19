import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Konflikt, hashVon, lese, schreibe, verlauf, wiederherstellen, sicherungLesen } from "../server/dateien.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
let datei: string;
beforeEach(async () => {
  w = await tempWurzeln();
  datei = path.join(w.claude, "CLAUDE.md");
  await fs.writeFile(datei, "alt\n");
});
afterEach(async () => { await w.aufraeumen(); });

describe("schreiben mit Sicherung", () => {
  it("sichert den alten Stand und schreibt den neuen", async () => {
    const { hash } = await lese(datei);
    const r = await schreibe(datei, "neu\n", hash);
    expect(await fs.readFile(datei, "utf8")).toBe("neu\n");
    expect(r.hash).toBe(hashVon("neu\n"));
    expect(r.sicherung).not.toBeNull();
    expect(await fs.readFile(r.sicherung!.datei, "utf8")).toBe("alt\n");
    expect(r.sicherung!.datei.startsWith(path.join(w.home, ".claude-hq", "sicherungen"))).toBe(true);
    const v = await verlauf(datei);
    expect(v.map((s) => s.id)).toEqual([r.sicherung!.id]);
  });

  it("Konflikt, wenn die Datei inzwischen geändert wurde, und nichts wird überschrieben", async () => {
    const { hash } = await lese(datei);
    await fs.writeFile(datei, "von Claude\n");
    const e = await schreibe(datei, "meins\n", hash).catch((x) => x);
    expect(e).toBeInstanceOf(Konflikt);
    expect((e as Konflikt).aktuell.inhalt).toBe("von Claude\n");
    expect(await fs.readFile(datei, "utf8")).toBe("von Claude\n");
    expect(await verlauf(datei)).toEqual([]);
  });

  it("ungültiges JSON wird nicht gespeichert", async () => {
    const j = path.join(w.claude, "settings.json");
    await fs.writeFile(j, "{}");
    const { hash } = await lese(j);
    const e = await schreibe(j, "{kaputt", hash).catch((x) => x);
    expect(e.status).toBe(400);
    expect(await fs.readFile(j, "utf8")).toBe("{}");
  });

  it("Wiederherstellen bringt den alten Inhalt zurück und sichert den aktuellen", async () => {
    const r1 = await schreibe(datei, "neu\n", hashVon("alt\n"));
    const r2 = await wiederherstellen(datei, r1.sicherung!.id, r1.hash);
    expect(await fs.readFile(datei, "utf8")).toBe("alt\n");
    expect((await sicherungLesen(datei, r2.sicherung!.id)).inhalt).toBe("neu\n");
    expect((await verlauf(datei)).length).toBe(2);
  });

  it("keine Reste der Zwischendatei", async () => {
    await schreibe(datei, "neu\n", hashVon("alt\n"));
    expect((await fs.readdir(w.claude)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});
