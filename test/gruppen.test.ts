import { describe, expect, it } from "vitest";
import type { ChatEintrag, FreigabeEintrag, TextEintrag, WerkzeugEintrag } from "../web/src/terminal/chat-typen.ts";
import { agentBericht, agentInfo, darfEnterFreigeben, findeKarte, gleicheKnoten, gruppiere, laufenderSchritt, vorfahren, zaehleSchritte, type Knoten } from "../web/src/terminal/chat-zustand.ts";

let zeit = 0;
const text = (id: string, eltern?: string): TextEintrag => ({ id, art: "text", zeit: ++zeit, text: id, fertig: true, ...(eltern ? { eltern } : {}) });
const werkzeug = (id: string, name: string, eltern?: string, extra: Partial<WerkzeugEintrag> = {}): WerkzeugEintrag => ({
  id, art: "werkzeug", zeit: ++zeit, name, eingabe: {}, ergebnis: null, fehler: false, fertig: true, ...(eltern ? { eltern } : {}), ...extra,
});
const agent = (id: string, eltern?: string, eingabe: Record<string, unknown> = { subagent_type: "umsetzer", description: "Aufgabe " + id, model: "sonnet", prompt: "Mach es." }) =>
  werkzeug(id, "Agent", eltern, { eingabe });
const freigabe = (id: string, eltern: string | undefined, antwort: FreigabeEintrag["antwort"] = null): FreigabeEintrag => ({
  id, art: "freigabe", zeit: ++zeit, werkzeug: "Bash", eingabe: { command: "ls" }, titel: null, beschreibung: null, immerMoeglich: false,
  antwort, werkzeugId: null, ohneKuerzel: false, pfad: null, antworten: null, ...(eltern ? { eltern } : {}),
});

const ids = (k: Knoten[]): string[] => k.map((x) => x.e.id);

describe("gruppiere", () => {
  it("hängt Schritte eines Subagenten unter seinen Agent-Aufruf", () => {
    const k = gruppiere([text("t1"), agent("a1"), text("s1", "a1"), werkzeug("s2", "Read", "a1"), text("t2")]);
    expect(ids(k)).toEqual(["t1", "a1", "t2"]);
    expect(ids(k[1]!.kinder)).toEqual(["s1", "s2"]);
    expect(zaehleSchritte(k[1]!.kinder)).toBe(1);
  });

  it("verschachtelt Subagenten in Subagenten", () => {
    const k = gruppiere([agent("a1"), agent("a2", "a1"), werkzeug("s1", "Grep", "a2"), werkzeug("s0", "Read", "a1")]);
    expect(ids(k)).toEqual(["a1"]);
    expect(ids(k[0]!.kinder)).toEqual(["a2", "s0"]);
    expect(ids(k[0]!.kinder[0]!.kinder)).toEqual(["s1"]);
    // Zählt auch den verschachtelten Aufruf und dessen Schritte
    expect(zaehleSchritte(k[0]!.kinder)).toBe(3);
  });

  it("lässt eine Freigabe aus dem Subagenten oben stehen und nennt die Rolle", () => {
    const k = gruppiere([agent("a1"), werkzeug("s1", "Bash", "a1", { fertig: false }), freigabe("f1", "a1"), text("t1")]);
    expect(ids(k)).toEqual(["a1", "f1", "t1"]);
    expect(ids(k[0]!.kinder)).toEqual(["s1"]);
    expect(k[1]!.von).toBe("umsetzer");
    expect(k[0]!.fragt).toBe(1);
  });

  it("zählt offene Freigaben bis in die äußeren Karten, beantwortete nicht", () => {
    const k = gruppiere([agent("a1"), agent("a2", "a1"), freigabe("f1", "a2"), freigabe("f2", "a2", "erlauben")]);
    expect(ids(k)).toEqual(["a1", "f1", "f2"]);
    expect(k[0]!.fragt).toBe(1);
    expect(k[0]!.kinder[0]!.fragt).toBe(1);
    expect(k[1]!.von).toBe("umsetzer");
  });

  it("zeigt Einträge, deren Eltern-Eintrag aus dem Puffer gefallen ist, oben", () => {
    const k = gruppiere([text("s1", "weg"), werkzeug("s2", "Read", "weg"), freigabe("f1", "weg"), agent("a1")]);
    expect(ids(k)).toEqual(["s1", "s2", "f1", "a1"]);
    expect(k[2]!.von).toBe("Subagent");
  });

  it("verliert nichts bei einem Kreis oder einem Eintrag, der sich selbst als Eltern nennt", () => {
    const a = agent("a", "b");
    const b = agent("b", "a");
    const c = text("c", "a");
    const selbst = text("x", "x");
    const k = gruppiere([a, b, c, selbst]);
    expect(ids(k).toSorted()).toEqual(["a", "b", "c", "x"]);
  });

  it("gibt für eine Liste ohne Subagenten dieselben Einträge in derselben Reihenfolge zurück", () => {
    const l: ChatEintrag[] = [text("t1"), werkzeug("w1", "Read"), text("t2")];
    const k = gruppiere(l);
    expect(k.map((x) => x.e)).toEqual(l);
    expect(k.every((x) => x.kinder.length === 0)).toBe(true);
  });

  it("verliert bei einem Agent-Aufruf ohne Schritte die Karte nicht", () => {
    const k = gruppiere([agent("a1")]);
    expect(ids(k)).toEqual(["a1"]);
    expect(k[0]!.kinder).toEqual([]);
  });
});

describe("Karte", () => {
  it("liest Rolle, Modell, Titel und Auftrag, ohne etwas zu erfinden", () => {
    expect(agentInfo(agent("a1"))).toEqual({ rolle: "umsetzer", modell: "sonnet", titel: "Aufgabe a1", auftrag: "Mach es." });
    expect(agentInfo(agent("a2", undefined, {}))).toEqual({ rolle: "Subagent", modell: null, titel: "", auftrag: "" });
  });

  it("findet den laufenden Schritt, auch verschachtelt", () => {
    const k = gruppiere([agent("a1"), werkzeug("s1", "Read", "a1"), agent("a2", "a1", {}), werkzeug("s2", "Grep", "a2", { fertig: false })]);
    expect(laufenderSchritt(k[0]!.kinder)?.id).toBe("s2");
    expect(laufenderSchritt(gruppiere([agent("a1"), werkzeug("s1", "Read", "a1")])[0]!.kinder)).toBeNull();
  });

  it("erkennt gleichen Zweig, nur wenn ein Eintrag gewachsen ist, nicht", () => {
    const a = text("s1", "a1");
    const vorher = gruppiere([agent("a1"), a]);
    const nachher = gruppiere([vorher[0]!.e, a]);
    expect(gleicheKnoten(vorher[0]!.kinder, nachher[0]!.kinder)).toBe(true);
    const gewachsen = gruppiere([vorher[0]!.e, { ...a, text: "mehr" }]);
    expect(gleicheKnoten(vorher[0]!.kinder, gewachsen[0]!.kinder)).toBe(false);
  });

  it("nennt die Vorfahren einer verschachtelten Karte, innerste zuerst", () => {
    const l = [agent("a1"), agent("a2", "a1"), agent("a3", "a2")];
    expect(vorfahren(l, "a3")).toEqual(["a2", "a1"]);
    expect(vorfahren(l, "a1")).toEqual([]);
    expect(vorfahren([agent("k1", "k2"), agent("k2", "k1")], "k1").length).toBeLessThanOrEqual(2);
  });
});

describe("findeKarte (Team-Leiste zu Karte)", () => {
  const l = [agent("a1", undefined, { subagent_type: "erkunder", description: "Suche" }), text("t"), agent("a2", undefined, { subagent_type: "erkunder", description: "Suche" })];

  it("nimmt mit tool_use-ID genau die Karte", () => {
    expect(findeKarte(l, { toolUseId: "a2", rolle: "erkunder", beschreibung: "Suche", nr: 0, von: 2 })).toBe("a2");
  });

  it("ordnet ohne ID über Rolle und Beschreibung in Reihenfolge zu", () => {
    expect(findeKarte(l, { rolle: "erkunder", beschreibung: "Suche", nr: 0, von: 2 })).toBe("a1");
    expect(findeKarte(l, { rolle: "erkunder", beschreibung: "Suche", nr: 1, von: 2 })).toBe("a2");
  });

  it("zählt vom Ende, wenn ältere Läufe aus dem Puffer gefallen sind", () => {
    expect(findeKarte(l, { rolle: "erkunder", beschreibung: "Suche", nr: 1, von: 3 })).toBe("a1");
    expect(findeKarte(l, { rolle: "erkunder", beschreibung: "Suche", nr: 0, von: 3 })).toBeNull();
  });

  it("fällt bei unbekannter ID auf Rolle und Beschreibung zurück, ohne Treffer auf nichts", () => {
    expect(findeKarte(l, { toolUseId: "unbekannt", rolle: "erkunder", beschreibung: "Suche", nr: 1, von: 2 })).toBe("a2");
    expect(findeKarte(l, { rolle: "pruefer", beschreibung: "Suche", nr: 0, von: 1 })).toBeNull();
  });
});

describe("Bericht des Subagenten", () => {
  const handback = (id: string, message: unknown, eltern = "a1") => werkzeug(id, "SubagentHandback", eltern, { eingabe: { message } });

  it("nimmt den Bericht aus dem SubagentHandback-Schritt und zählt ihn nicht als Schritt", () => {
    const k = gruppiere([agent("a1"), werkzeug("s1", "Read", "a1"), handback("h1", "Das ist der **Bericht**.")]);
    expect(agentBericht(k[0]!.kinder)).toBe("Das ist der **Bericht**.");
    expect(zaehleSchritte(k[0]!.kinder)).toBe(1);
  });

  it("ohne Handback oder ohne Text bleibt es beim tool_result", () => {
    expect(agentBericht(gruppiere([agent("a1"), werkzeug("s1", "Read", "a1")])[0]!.kinder)).toBeNull();
    expect(agentBericht(gruppiere([agent("a1"), handback("h1", 5)])[0]!.kinder)).toBeNull();
    expect(agentBericht(gruppiere([agent("a1"), handback("h1", "  ")])[0]!.kinder)).toBeNull();
  });
});

describe("Enter erlaubt eine Freigabe (Schonfrist)", () => {
  const basis = { repeat: false, ohneKuerzel: false, werkzeug: "Bash" };

  it("erlaubt nach der Frist, nicht davor, nicht bei Sperren", () => {
    expect(darfEnterFreigeben({ ...basis, jetzt: 1000, zielSeit: 100, letztesEnter: null })).toBe(true);
    expect(darfEnterFreigeben({ ...basis, jetzt: 800, zielSeit: 100, letztesEnter: null })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 1000, zielSeit: undefined, letztesEnter: null })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 1000, zielSeit: 100, letztesEnter: null, repeat: true })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 1000, zielSeit: 100, letztesEnter: null, ohneKuerzel: true })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 1000, zielSeit: 100, letztesEnter: null, werkzeug: "AskUserQuestion" })).toBe(false);
  });

  it("Ablauf a: Doppeltipp bei zwei Freigaben erlaubt nicht auch die ältere", () => {
    // beide seit Sekunden offen, die letzte ist das Ziel
    expect(darfEnterFreigeben({ ...basis, jetzt: 10_000, zielSeit: 1000, letztesEnter: null })).toBe(true);
    // zweiter Druck 100 ms später: Ziel ist noch dieselbe (Antwort unterwegs) oder schon die ältere (Frist neu ab Wechsel)
    expect(darfEnterFreigeben({ ...basis, jetzt: 10_100, zielSeit: 1000, letztesEnter: 10_000 })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 10_100, zielSeit: 10_050, letztesEnter: 10_000 })).toBe(false);
    // bewusst später
    expect(darfEnterFreigeben({ ...basis, jetzt: 11_000, zielSeit: 10_050, letztesEnter: 10_000 })).toBe(true);
  });

  it("Ablauf b: Enter, das eine Nachricht abschickt, erlaubt mit dem nächsten Enter nichts", () => {
    // Freigabe seit 5 s offen, Zwischenruf per Enter bei 5000, zweites Enter bei 5200
    expect(darfEnterFreigeben({ ...basis, jetzt: 5200, zielSeit: 0, letztesEnter: 5000 })).toBe(false);
    expect(darfEnterFreigeben({ ...basis, jetzt: 5900, zielSeit: 0, letztesEnter: 5000 })).toBe(true);
  });
});
