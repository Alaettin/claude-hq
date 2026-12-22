import { describe, expect, it } from "vitest";
import { seite, seiteVon, seitenzahlen } from "../web/src/seiten.ts";

const liste = Array.from({ length: 45 }, (_, i) => i + 1);

describe("seite", () => {
  it("schneidet die Seite aus und nennt den Bereich", () => {
    const s = seite(liste, 2, 20);
    expect(s.eintraege).toEqual(liste.slice(20, 40));
    expect(s).toMatchObject({ nr: 2, seiten: 3, von: 21, bis: 40, gesamt: 45 });
  });

  it("zeigt auf der letzten Seite nur den Rest", () => {
    expect(seite(liste, 3, 20)).toMatchObject({ nr: 3, von: 41, bis: 45 });
    expect(seite(liste, 3, 20).eintraege).toHaveLength(5);
  });

  it("klemmt eine zu große, zu kleine oder ungültige Seitennummer", () => {
    expect(seite(liste, 99, 20).nr).toBe(3);
    expect(seite(liste, 0, 20).nr).toBe(1);
    expect(seite(liste, -4, 20).nr).toBe(1);
    expect(seite(liste, Number.NaN, 20).nr).toBe(1);
  });

  it("kommt mit einer leeren Liste zurecht", () => {
    expect(seite([], 1, 20)).toEqual({ eintraege: [], nr: 1, seiten: 1, von: 0, bis: 0, gesamt: 0 });
  });

  it("hat bei genau voller letzter Seite keine leere Seite dahinter", () => {
    expect(seite(liste.slice(0, 40), 2, 20)).toMatchObject({ seiten: 2, von: 21, bis: 40 });
  });
});

describe("seiteVon", () => {
  it("findet die Seite eines Eintrags", () => {
    expect(seiteVon(0, 20)).toBe(1);
    expect(seiteVon(19, 20)).toBe(1);
    expect(seiteVon(20, 20)).toBe(2);
    expect(seiteVon(44, 20)).toBe(3);
  });
  it("nimmt Seite 1, wenn der Eintrag fehlt", () => {
    expect(seiteVon(-1, 20)).toBe(1);
  });
});

describe("seitenzahlen", () => {
  it("zeigt bis sieben Seiten alle", () => {
    expect(seitenzahlen(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("lässt in der Mitte Lücken und behält erste und letzte Seite", () => {
    expect(seitenzahlen(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
  });
  it("füllt am Anfang und am Ende auf", () => {
    expect(seitenzahlen(1, 20)).toEqual([1, 2, 3, 4, null, 20]);
    expect(seitenzahlen(20, 20)).toEqual([1, null, 17, 18, 19, 20]);
  });
  it("schreibt eine einzelne fehlende Seite aus statt einer Lücke", () => {
    expect(seitenzahlen(4, 20)).toEqual([1, 2, 3, 4, 5, null, 20]);
  });
});
