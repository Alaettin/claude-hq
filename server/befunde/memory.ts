// Ordnung im Memory: Index, Frontmatter, Verknüpfungen, Dubletten, Alter.
import fs from "node:fs/promises";
import path from "node:path";
import { leseFrontmatter } from "../frontmatter.ts";
import { indexVerweise } from "../inventar.ts";
import { ARCHIV_VERWEIS_ZIEL, MEMORY_ARCHIV } from "../archiv-liste.ts";
import type { Befund, Pruefung } from "./typen.ts";

export const ALT_NACH_TAGEN = 120;
export const AEHNLICH_AB = 0.55;

function trigramme(text: string) {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim()} `;
  const menge = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) menge.add(t.slice(i, i + 3));
  return menge;
}

export function aehnlichkeit(a: string, b: string) {
  const x = trigramme(a), y = trigramme(b);
  if (!x.size || !y.size) return 0;
  let schnitt = 0;
  for (const g of x) if (y.has(g)) schnitt++;
  return schnitt / (x.size + y.size - schnitt);
}

export const linkSchluessel = (s: string) => s.trim().replace(/\.md$/i, "").replace(/-/g, "_").toLowerCase();

// [[Ziel]]-Verknüpfungen außerhalb von Code (Codeblöcke und `inline`)
export function verknuepfungen(text: string): string[] {
  const ohneCode = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  return [...ohneCode.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
}

export const pruefeMemory: Pruefung = async (k) => {
  const befunde: Befund[] = [];
  const dateien = k.inventar.filter((d) => d.gruppe === "memory" && d.name !== "MEMORY.md");
  const index = k.inventar.find((d) => d.gruppe === "memory" && d.name === "MEMORY.md");
  const ordner = index ? path.dirname(index.pfad) : dateien[0] ? path.dirname(dateien[0].pfad) : undefined;
  const namen = new Set(dateien.map((d) => d.name));

  if (index) {
    const text = await k.text(index.pfad);
    for (const ziel of indexVerweise(text)) {
      // Der Verweis aufs Archiv zeigt in den Unterordner und gehört nicht zu den aktiven Dateien
      if (namen.has(ziel) || ziel === ARCHIV_VERWEIS_ZIEL) continue;
      const pos = text.indexOf(`(${ziel})`);
      befunde.push({
        id: `memory-index-tot-${ziel}`, pruefung: "Memory", schwere: "hoch", datei: index.pfad,
        zeile: text.slice(0, pos).split("\n").length,
        titel: `Index verweist auf ${ziel}, die Datei fehlt`,
        detail: "Claude liest den Eintrag beim Start, findet aber keinen Inhalt dazu.",
        auftrag: `Im Memory-Index ${index.pfad} steht ein Verweis auf ${ziel}, die Datei gibt es nicht. Prüf, ob sie umbenannt wurde, und korrigiere den Verweis, sonst entferne die Zeile.`,
        ordner,
      });
    }
  }
  for (const d of dateien.filter((d) => !d.imIndex)) {
    befunde.push({
      id: `memory-ohne-index-${d.name}`, pruefung: "Memory", schwere: "mittel", datei: d.pfad,
      titel: `${d.name} steht nicht im Index`,
      detail: "Ohne Indexzeile weiß Claude nicht, dass es diese Erinnerung gibt.",
      auftrag: `Die Memory-Datei ${d.pfad} fehlt im Index MEMORY.md. Lies sie und füge eine passende Indexzeile in die richtige Rubrik ein, oder lösch sie, falls sie überholt ist. Frag vor dem Löschen.`,
      ordner,
    });
  }

  const slugs = new Map<string, string>();
  const frontmatter = new Map<string, ReturnType<typeof leseFrontmatter>>();
  for (const d of dateien) {
    const fm = leseFrontmatter(await k.text(d.pfad));
    frontmatter.set(d.pfad, fm);
    if (fm.felder.name) slugs.set(fm.felder.name, d.name);
    const fehlt = ["name", "description"].filter((f) => !fm.felder[f]);
    if (!fm.felder["metadata.type"] && !fm.felder.type) fehlt.push("type");
    if (!fm.vorhanden || fehlt.length) {
      befunde.push({
        id: `memory-frontmatter-${d.name}`, pruefung: "Memory", schwere: "mittel", datei: d.pfad, zeile: 1,
        titel: fm.vorhanden ? `${d.name}: Frontmatter ohne ${fehlt.join(", ")}` : `${d.name}: kein Frontmatter`,
        detail: "Name, Beschreibung und Typ entscheiden, ob Claude die Erinnerung im richtigen Moment abruft.",
        auftrag: `Ergänze in ${d.pfad} das Frontmatter (name, description, metadata.type) passend zum Inhalt.`,
        ordner,
      });
    }
  }

  // Verknüpfungen ins Leere sind erlaubt (sie markieren Lücken), deshalb nur als Hinweis.
  // Ein Ziel gilt als geschrieben, wenn Frontmatter-Name oder Dateiname passt (auch im Memory-Archiv);
  // "-" und "_" sowie Groß- und Kleinschreibung zählen nicht. [[…]] in Backticks ist Text, keine Verknüpfung.
  const ziele = new Set([...slugs.keys(), ...dateien.map((d) => d.name)].map(linkSchluessel));
  if (ordner) {
    try {
      for (const n of await fs.readdir(path.join(ordner, MEMORY_ARCHIV))) if (n.endsWith(".md")) ziele.add(linkSchluessel(n));
    } catch {}
  }
  const offen: string[] = [];
  for (const d of dateien) {
    for (const ziel of verknuepfungen(frontmatter.get(d.pfad)!.koerper)) {
      if (!ziele.has(linkSchluessel(ziel))) offen.push(`${d.name} → ${ziel}`);
    }
  }
  if (offen.length) {
    befunde.push({
      id: "memory-offene-links", pruefung: "Memory", schwere: "hinweis",
      titel: `${offen.length} Verknüpfungen zeigen auf noch nicht geschriebene Erinnerungen`,
      detail: offen.slice(0, 12).join("\n") + (offen.length > 12 ? `\n… und ${offen.length - 12} weitere` : ""),
    });
  }

  const paare: [string, string, number][] = [];
  for (let i = 0; i < dateien.length; i++) {
    for (let j = i + 1; j < dateien.length; j++) {
      const a = dateien[i], b = dateien[j];
      const wert = aehnlichkeit(`${a.name} ${a.beschreibung ?? ""}`, `${b.name} ${b.beschreibung ?? ""}`);
      if (wert >= AEHNLICH_AB) paare.push([a.pfad, b.pfad, wert]);
    }
  }
  for (const [a, b, wert] of paare.sort((x, y) => y[2] - x[2])) {
    befunde.push({
      id: `memory-dublette-${path.basename(a)}-${path.basename(b)}`, pruefung: "Memory", schwere: "niedrig", datei: a,
      titel: `${path.basename(a)} und ${path.basename(b)} ähneln sich (${Math.round(wert * 100)} %)`,
      detail: "Vielleicht dieselbe Erkenntnis zweimal. Zusammengelegt spart es eine Indexzeile.",
      auftrag: `Vergleiche die Memory-Dateien ${a} und ${b}. Wenn sie dasselbe sagen, leg sie zu einer zusammen und pass den Index MEMORY.md an. Zeig mir das Ergebnis vor dem Schreiben.`,
      ordner,
    });
  }

  const grenze = k.jetzt - ALT_NACH_TAGEN * 86_400_000;
  const alt = dateien.filter((d) => d.geaendert < grenze);
  if (alt.length) {
    befunde.push({
      id: "memory-alt", pruefung: "Memory", schwere: "hinweis",
      titel: `${alt.length} Erinnerungen seit über ${ALT_NACH_TAGEN} Tagen unverändert`,
      detail: alt.sort((a, b) => a.geaendert - b.geaendert).slice(0, 12).map((d) => d.name).join("\n"),
      auftrag: `Geh die Memory-Dateien durch, die seit über ${ALT_NACH_TAGEN} Tagen unverändert sind (${alt.map((d) => d.name).join(", ")}). Prüf je Datei, ob sie noch stimmt (genannte Dateien, Flags, Projekte existieren noch). Liste, was überholt ist, und frag vor jeder Änderung.`,
      ordner,
    });
  }
  return befunde;
};
