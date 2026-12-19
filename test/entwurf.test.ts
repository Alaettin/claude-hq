import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as e from "../web/src/terminal/entwurf.ts";
import { platzFuer, unveraendert, zielGroesse } from "../web/src/terminal/bild.ts";

class Speicher {
  daten = new Map<string, string>();
  get length() { return this.daten.size; }
  key(i: number) { return [...this.daten.keys()][i] ?? null; }
  getItem(k: string) { return this.daten.get(k) ?? null; }
  setItem(k: string, v: string) { this.daten.set(k, v); }
  removeItem(k: string) { this.daten.delete(k); }
}

describe("Entwurf", () => {
  let ls: Speicher;
  beforeEach(() => { vi.useFakeTimers(); ls = new Speicher(); vi.stubGlobal("localStorage", ls); e.zuruecksetzenFuerTest(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("je Terminal-ID getrennt, gleiche Referenz ohne Änderung", () => {
    e.textSetzen("a", "eins");
    e.textSetzen("b", "zwei");
    expect(e.holen("a").text).toBe("eins");
    expect(e.holen("b").text).toBe("zwei");
    expect(e.holen("c").text).toBe("");
    expect(e.holen("a")).toBe(e.holen("a"));
    e.bilderAnhaengen("a", [{ id: "1", typ: "image/png", daten: "AAAA" }]);
    expect(e.holen("a").bilder).toHaveLength(1);
    expect(e.holen("b").bilder).toHaveLength(0);
  });

  it("Text wird verzögert gespiegelt, Bilder nie; ein neuer Start liest den Text zurück", () => {
    e.textSetzen("a", "Entwurf");
    e.bilderAnhaengen("a", [{ id: "1", typ: "image/png", daten: "AAAA" }]);
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBeNull();
    vi.advanceTimersByTime(e.SCHREIB_VERZOEGERUNG_MS + 1);
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBe("Entwurf");
    expect([...ls.daten.values()].join("")).not.toContain("AAAA");
    e.zuruecksetzenFuerTest(); // wie Neuladen der Seite
    expect(e.holen("a")).toMatchObject({ text: "Entwurf", bilder: [] });
  });

  it("schnelles Tippen schreibt einmal; alleSchreiben holt Ausstehendes nach", () => {
    const set = vi.spyOn(ls, "setItem");
    for (const t of ["a", "ab", "abc"]) e.textSetzen("a", t);
    vi.advanceTimersByTime(e.SCHREIB_VERZOEGERUNG_MS + 1);
    expect(set).toHaveBeenCalledTimes(1);
    e.textSetzen("a", "abcd");
    e.alleSchreiben();
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBe("abcd");
  });

  it("Leeren nach dem Senden: Text, Bilder und Speicherwert weg", () => {
    e.textSetzen("a", "x");
    e.bilderAnhaengen("a", [{ id: "1", typ: "image/png", daten: "AAAA" }]);
    e.alleSchreiben();
    e.leeren("a");
    expect(e.holen("a")).toMatchObject({ text: "", bilder: [] });
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBeNull();
  });

  it("Bild entfernen trifft nur dieses Bild", () => {
    e.bilderAnhaengen("a", [{ id: "1", typ: "image/png", daten: "AAAA" }, { id: "2", typ: "image/png", daten: "BBBB" }]);
    e.bildEntfernen("a", "1");
    expect(e.holen("a").bilder.map((b) => b.id)).toEqual(["2"]);
  });

  it("Entfernen beim Schließen löscht Speicher und localStorage, auch einen ausstehenden Schreibvorgang", () => {
    e.textSetzen("a", "x");
    e.entfernen("a");
    vi.advanceTimersByTime(1000);
    expect(ls.getItem(`${e.PRAEFIX}a`)).toBeNull();
    expect(e.holen("a").text).toBe("");
  });

  it("Aufräumen: verwaiste Schlüssel weg, fremde Schlüssel und gültige bleiben", () => {
    ls.setItem(`${e.PRAEFIX}alt`, "verwaist");
    ls.setItem(`${e.PRAEFIX}lebt`, "bleibt");
    ls.setItem("hq-terminal-layout", "{}");
    e.textSetzen("im-speicher-weg", "x");
    e.aufraeumen(["lebt"]);
    expect([...ls.daten.keys()].sort()).toEqual(["hq-entwurf:lebt", "hq-terminal-layout"]);
    expect(e.holen("im-speicher-weg").text).toBe("");
    expect(e.holen("lebt").text).toBe("bleibt");
  });

  it("jede Änderung liefert eine neue Referenz", () => {
    const vorher = e.holen("a");
    e.textSetzen("a", "x");
    expect(e.holen("a")).not.toBe(vorher);
  });
});

describe("Bild verkleinern", () => {
  it("Zielgröße: Querformat, Hochformat, Quadrat", () => {
    expect(zielGroesse(3136, 1568)).toEqual({ breite: 1568, hoehe: 784 });
    expect(zielGroesse(1000, 4000)).toEqual({ breite: 392, hoehe: 1568 });
    expect(zielGroesse(3000, 3000)).toEqual({ breite: 1568, hoehe: 1568 });
  });
  it("kleiner als die Grenze bleibt, Sonderfälle", () => {
    expect(zielGroesse(800, 600)).toEqual({ breite: 800, hoehe: 600 });
    expect(zielGroesse(1568, 1568)).toEqual({ breite: 1568, hoehe: 1568 });
    expect(zielGroesse(10000, 1)).toEqual({ breite: 1568, hoehe: 1 });
    expect(zielGroesse(0, 5)).toEqual({ breite: 0, hoehe: 0 });
  });
  it("unverändert nur für PNG und JPEG in Kante und Größe", () => {
    expect(unveraendert("image/png", 1000, 800, 1000)).toBe(true);
    expect(unveraendert("image/jpeg", 1568, 100, 1000)).toBe(true);
    expect(unveraendert("image/png", 1569, 100, 1000)).toBe(false);
    expect(unveraendert("image/png", 100, 100, 5 * 1024 * 1024 + 1)).toBe(false);
    expect(unveraendert("image/gif", 100, 100, 100)).toBe(false);
    expect(unveraendert("image/webp", 100, 100, 100)).toBe(false);
  });
  it("Platz für höchstens zehn Bilder", () => {
    expect(platzFuer(0, 3)).toBe(3);
    expect(platzFuer(8, 5)).toBe(2);
    expect(platzFuer(10, 1)).toBe(0);
  });
});
