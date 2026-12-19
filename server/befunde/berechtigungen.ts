// Berechtigungsregeln in settings.json: doppelt, überdeckt, widersprüchlich.
import path from "node:path";
import type { Befund, Pruefung } from "./typen.ts";

type Liste = "allow" | "ask" | "deny";

// "Bash(git status*)" -> { werkzeug: "Bash", muster: "git status*" }
export function zerlege(regel: string) {
  const m = /^([^(]+)(?:\((.*)\))?$/.exec(regel.trim());
  return m ? { werkzeug: m[1], muster: m[2] ?? null } : { werkzeug: regel, muster: null };
}

// Deckt a die Regel b vollständig ab? Nur der eindeutige Fall: a endet auf * und b beginnt mit a ohne *.
export function deckt(a: string, b: string) {
  if (a === b) return false;
  const x = zerlege(a), y = zerlege(b);
  if (x.werkzeug !== y.werkzeug) return false;
  if (x.muster === null) return true; // "Bash" ohne Muster erlaubt alles von Bash
  if (y.muster === null || !x.muster.endsWith("*") || x.muster.slice(0, -1).includes("*")) return false;
  return y.muster.startsWith(x.muster.slice(0, -1));
}

export function analysiere(perm: Partial<Record<Liste, string[]>>) {
  const funde: { art: "doppelt" | "ueberdeckt" | "widerspruch"; liste: Liste; regel: string; durch?: string; andere?: Liste }[] = [];
  const listen: Liste[] = ["allow", "ask", "deny"];
  for (const l of listen) {
    const regeln = perm[l] ?? [];
    const gesehen = new Set<string>();
    for (const r of regeln) {
      if (gesehen.has(r)) funde.push({ art: "doppelt", liste: l, regel: r });
      gesehen.add(r);
      const breiter = regeln.find((a) => deckt(a, r));
      if (breiter) funde.push({ art: "ueberdeckt", liste: l, regel: r, durch: breiter });
    }
  }
  for (const [a, b] of [["allow", "deny"], ["allow", "ask"], ["ask", "deny"]] as [Liste, Liste][]) {
    for (const r of perm[a] ?? []) if ((perm[b] ?? []).includes(r)) funde.push({ art: "widerspruch", liste: a, regel: r, andere: b });
  }
  return funde;
}

const NAMEN: Record<Liste, string> = { allow: "erlaubt", ask: "nachfragen", deny: "verboten" };

export const pruefeBerechtigungen: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const dateien = k.inventar.filter((d) => d.name.startsWith("settings") && d.name.endsWith(".json") && !d.nurLesen);
  for (const d of dateien) {
    let json;
    try { json = JSON.parse(await k.text(d.pfad)); } catch {
      befunde.push({ id: `json-${d.pfad}`, pruefung: "Berechtigungen", schwere: "hoch", datei: d.pfad, titel: `${d.name} ist kein gültiges JSON`, detail: "Claude Code ignoriert die Datei dann ganz.", auftrag: `${d.pfad} lässt sich nicht als JSON lesen. Finde den Syntaxfehler und behebe ihn.`, ordner: path.dirname(d.pfad) });
      continue;
    }
    const funde = analysiere(json.permissions ?? {});
    const wo = d.projekt ? `${d.projekt}/${d.art}` : d.name;
    for (const f of funde) {
      const schwere = f.art === "widerspruch" ? "mittel" : "niedrig";
      const titel =
        f.art === "doppelt" ? `${f.regel} steht doppelt in „${NAMEN[f.liste]}“` :
        f.art === "ueberdeckt" ? `${f.regel} ist durch ${f.durch} schon abgedeckt` :
        `${f.regel} steht in „${NAMEN[f.liste]}“ und in „${NAMEN[f.andere!]}“`;
      befunde.push({
        id: `perm-${d.pfad}-${f.art}-${f.liste}-${f.regel}`, pruefung: "Berechtigungen", schwere, datei: d.pfad,
        titel: `${wo}: ${titel}`,
        detail: f.art === "widerspruch" ? "Verbote und Nachfragen haben Vorrang, die Erlaubnis wirkt also nie. Eine der beiden Zeilen ist überflüssig oder falsch." : "Die Zeile kann weg, ohne dass sich etwas ändert.",
        auftrag: `Räume die Berechtigungen in ${d.pfad} auf: ${titel}. Entferne nur, was wirklich wirkungslos ist, und zeig mir den Diff vorher.`,
        ordner: path.dirname(d.pfad),
      });
    }
  }
  return befunde;
};
