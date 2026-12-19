import { describe, expect, it } from "vitest";
import { baueSammelauftrag, passtAuftrag, sammelOrdner, zuViele } from "../web/src/sammelauftrag.ts";
import { AUFTRAG_MAX } from "../web/src/terminal/chat-typen.ts";

const a = { titel: "Erster", datei: "C:/x/a.md", auftrag: "Mach A." };
const b = { titel: "Zweiter", auftrag: "Mach B.\nZweite Zeile." };

describe("Sammelauftrag", () => {
  it("ein Befund gibt den Auftrag unverändert zurück", () => {
    expect(baueSammelauftrag([a])).toBe("Mach A.");
  });

  it("mehrere Befunde: Kopfzeile mit Anzahl, dann nummeriert in der übergebenen Reihenfolge", () => {
    const t = baueSammelauftrag([b, a]);
    const [kopf, leer, ...rest] = t.split("\n");
    expect(kopf).toBe("Behebe diese 2 Befunde aus Claude HQ. Unabhängiges parallel an Rollen delegieren. Melde am Ende je Befund: behoben oder übersprungen mit Grund.");
    expect(leer).toBe("");
    expect(rest).toEqual(["1. Zweiter", "   Auftrag: Mach B.", "   Zweite Zeile.", "2. Erster", "   Datei: C:/x/a.md", "   Auftrag: Mach A."]);
  });

  it("die Datei ist optional und fehlt dann ganz", () => {
    expect(baueSammelauftrag([a, b])).not.toMatch(/Datei: undefined/);
    expect(baueSammelauftrag([b, b]).match(/Datei:/g)).toBeNull();
  });

  it("Zielwahl: gleicher Ordner bei allen ergibt diesen Ordner, sonst frei (undefined)", () => {
    expect(sammelOrdner([{ ordner: "C:/p" }, { ordner: "C:/p" }])).toBe("C:/p");
    expect(sammelOrdner([{ ordner: "C:/p" }])).toBe("C:/p");
    expect(sammelOrdner([{ ordner: "C:/p" }, { ordner: "C:/q" }])).toBeUndefined();
    expect(sammelOrdner([{ ordner: "C:/p" }, {}])).toBeUndefined();
    expect(sammelOrdner([{}, {}])).toBeUndefined();
    expect(sammelOrdner([])).toBeUndefined();
  });

  it("enthält keine Gedankenstriche", () => {
    expect(baueSammelauftrag([a, b])).not.toMatch(/[\u2013\u2014]/);
  });

  it("Längengrenze: passtAuftrag trennt bei AUFTRAG_MAX, zuViele zählt die überzähligen Befunde", () => {
    expect(passtAuftrag("x".repeat(AUFTRAG_MAX))).toBe(true);
    expect(passtAuftrag("x".repeat(AUFTRAG_MAX + 1))).toBe(false);
    const gross = { titel: "G", auftrag: "x".repeat(Math.floor(AUFTRAG_MAX / 3)) };
    expect(zuViele([gross, gross])).toBe(0);
    expect(zuViele([gross, gross, gross, gross])).toBe(2);
    expect(zuViele([{ titel: "Riese", auftrag: "x".repeat(AUFTRAG_MAX + 5) }])).toBe(1);
  });
});
