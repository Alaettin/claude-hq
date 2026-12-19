// Befunde zum Team-Modus: Delegation ohne Modell, teure Modelle für Lese- und Suchaufträge, Rollen ohne Beschreibung.
import path from "node:path";
import type { Befund } from "./typen.ts";
import { teuerGeerbt, type Teamauswertung } from "../team.ts";

const ZEITRAUM = 14 * 86_400_000;
const LESEROLLEN = new Set(["erkunder", "rechercheur", "Explore"]);

export function pruefeTeam(t: Teamauswertung, jetzt = Date.now()): Befund[] {
  const befunde: Befund[] = [];
  const neu = t.laeufe.filter((l) => (l.beginn ?? 0) > jetzt - ZEITRAUM);

  // Ohne Modell, aber mit eigener Vorgabe der Rolle (etwa Haiku) ist kein Problem; teuer wird es erst beim Erbe
  const ohne = neu.filter(teuerGeerbt);
  if (ohne.length) {
    befunde.push({
      id: "team-ohne-modell", pruefung: "Team", schwere: "mittel",
      titel: `${ohne.length} Delegation${ohne.length === 1 ? "" : "en"} ohne Modellwahl auf Fable oder Opus in 14 Tagen`,
      detail: [
        "Ohne Modell erbt der Subagent das Modell des Kopfes, also das teuerste. Der Hook modell-pflicht lehnt solche Aufrufe seit dem 19.12.2026 ab.",
        ...ohne.slice(0, 12).map((l) => `${l.rolle}: ${l.beschreibung ?? "ohne Beschreibung"} (${l.familie})`),
      ].join("\n"),
    });
  }

  const teuer = neu.filter((l) => LESEROLLEN.has(l.rolle) && (l.familie === "opus" || l.familie === "fable"));
  if (teuer.length) {
    befunde.push({
      id: "team-teure-leser", pruefung: "Team", schwere: "niedrig",
      titel: `${teuer.length} Lese- oder Suchauftr${teuer.length === 1 ? "ag" : "äge"} auf ${teuer.some((l) => l.familie === "fable") ? "Fable oder Opus" : "Opus"}`,
      detail: [
        "Suchen und Lesen schafft Haiku zu einem Bruchteil der Kosten; Opus lohnt sich für schwere Fehler, Architektur und Sicherheit.",
        ...teuer.slice(0, 12).map((l) => `${l.rolle}: ${l.beschreibung ?? "ohne Beschreibung"} (${l.familie})`),
      ].join("\n"),
    });
  }

  for (const r of t.rollen.filter((x) => !x.beschreibung)) {
    befunde.push({
      id: `team-rolle-ohne-beschreibung-${r.pfad}`, pruefung: "Team", schwere: "mittel",
      titel: `Rolle ${r.name} hat keine Beschreibung`,
      detail: "Claude wählt Rollen anhand der Beschreibung. Ohne sie wird die Rolle nie gezielt eingesetzt.",
      datei: r.pfad,
      auftrag: `Die Rolle in ${r.pfad} hat kein description-Feld im Frontmatter. Lies die Rolle, schlag eine Beschreibung vor (wofür sie da ist, wann sie passt, was sie zurückgibt) und trag sie nach meiner Freigabe ein.`,
      ordner: path.dirname(r.pfad),
    });
  }
  return befunde;
}
