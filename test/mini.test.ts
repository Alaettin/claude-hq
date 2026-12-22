import { describe, expect, it } from "vitest";
import { laufzeit, miniKopf, miniSignatur, miniZeilen, sichtbar, type LiveEintrag } from "../web/src/mini/mini-daten.ts";

const s = (x: Partial<LiveEintrag> & { id: string }): LiveEintrag => ({ titel: x.id, eltern: null, zustand: "denkt", seit: 0, arbeitet: true, ...x });

describe("Mini-Fenster", () => {
  it("zeigt nur Hauptsitzungen, die arbeiten, warten oder eben fertig sind", () => {
    const z = miniZeilen([
      s({ id: "a", zustand: "liest", seit: 10 }),
      s({ id: "ruht", zustand: "ruht", arbeitet: false }),
      s({ id: "f", zustand: "fertig", arbeitet: false, seit: 50 }),
      s({ id: "w", zustand: "freigabe", arbeitet: false, seit: 5 }),
      s({ id: "sub", eltern: "a", zustand: "schreibt" }),
    ]);
    expect(z.map((x) => x.id)).toEqual(["w", "a", "f"]);
    expect(z.map((x) => x.gruppe)).toEqual(["wartet", "arbeitet", "fertig"]);
  });

  it("zählt nur laufende Subagenten an ihrer Elternsitzung", () => {
    const z = miniZeilen([
      s({ id: "a" }),
      s({ id: "s1", eltern: "a" }),
      s({ id: "s2", eltern: "a" }),
      s({ id: "s3", eltern: "a", arbeitet: false, zustand: "fertig" }),
    ]);
    expect(z).toHaveLength(1);
    expect(z[0].helfer).toBe(2);
  });

  it("sortiert innerhalb einer Gruppe das Neueste nach oben", () => {
    expect(miniZeilen([s({ id: "alt", seit: 1 }), s({ id: "neu", seit: 9 })]).map((x) => x.id)).toEqual(["neu", "alt"]);
  });

  it("fasst den Stand in der Kopfzeile zusammen", () => {
    expect(miniKopf([])).toBe("Gerade läuft nichts");
    const z = miniZeilen([s({ id: "a" }), s({ id: "b" }), s({ id: "w", zustand: "fragt", arbeitet: false })]);
    expect(miniKopf(z)).toBe("2 arbeiten, 1 wartet auf dich");
  });

  it("formatiert die Laufzeit", () => {
    expect(laufzeit(-500)).toBe("0 s");
    expect(laufzeit(12_400)).toBe("12 s");
    expect(laufzeit(4 * 60_000 + 5_000)).toBe("4 min");
    expect(laufzeit(65 * 60_000)).toBe("1 h 5 min");
  });

  it("zeigt höchstens max Zeilen und macht für den Rest Platz", () => {
    expect(sichtbar([1, 2, 3], 3)).toEqual({ zeigen: [1, 2, 3], mehr: 0 });
    expect(sichtbar([1, 2, 3, 4], 3)).toEqual({ zeigen: [1, 2], mehr: 2 });
    expect(sichtbar([], 3)).toEqual({ zeigen: [], mehr: 0 });
  });

  it("Signatur ändert sich nur, wenn sich etwas Sichtbares ändert", () => {
    const z = miniZeilen([s({ id: "a", zustand: "liest", werkzeug: "Read", seit: 0 })]);
    const sig = (zeilen = z, jetzt = 5_000) => miniSignatur(zeilen, 3, jetzt);
    expect(sig(z, 5_100)).toBe(sig(z, 5_900));
    expect(sig(z, 5_000)).not.toBe(sig(z, 6_000));
    expect(sig(z, 125_000)).toBe(sig(z, 175_000));
    expect(sig(z, 125_000)).not.toBe(sig(z, 185_000));
    expect(sig(miniZeilen([s({ id: "a", zustand: "liest", werkzeug: "Grep", seit: 0 })]))).not.toBe(sig());
    expect(sig(miniZeilen([s({ id: "a", zustand: "freigabe", arbeitet: false, werkzeug: "Read", seit: 0 })]))).not.toBe(sig());
  });
});
