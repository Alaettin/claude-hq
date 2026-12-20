// Schreibt den Gesamtstand einmal als JSON für das Mockup (web/public/schnappschuss.json, nicht im Git).
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gesamtstand } from "./stand.ts";

const start = Date.now();
const stand = await gesamtstand();
// Inhalte der Dateien fürs Mockup mitliefern (ohne ~/.claude.json, die nur als MCP-Liste erscheint).
const inhalte: Record<string, string> = {};
for (const d of stand.dateien) {
  if (d.nurLesen && d.gruppe === "global") continue;
  inhalte[d.pfad] = await fs.readFile(d.pfad, "utf8").catch(() => "");
}
const ziel = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "public", "schnappschuss.json");
await fs.mkdir(path.dirname(ziel), { recursive: true });
await fs.writeFile(ziel, JSON.stringify({ ...stand, inhalte }));
console.log(`Schnappschuss in ${((Date.now() - start) / 1000).toFixed(1)} s: ${stand.dateien.length} Dateien, ${stand.projekte.length} Projekte, ${stand.sitzungen.length} Sitzungen, ${stand.live.filter((l) => !l.eltern).length} offen, ${stand.live.filter((l) => !l.eltern && l.arbeitet).length} arbeiten,${stand.befunde.length} Befunde`);
console.log("Kontext:", stand.kontext.map((r) => `${r.name} ${r.tokens}`).join(", "));
console.log("claude:", stand.claude.map((c) => `${c.version} (${c.herkunft})`).join(", "));
const zaehle: Record<string, number> = {};
for (const b of stand.befunde) zaehle[`${b.pruefung}/${b.schwere}`] = (zaehle[`${b.pruefung}/${b.schwere}`] ?? 0) + 1;
console.log("Befunde:", zaehle);
