// Liest das YAML-Frontmatter der Memory- und Skill-Dateien. Bewusst klein: Schlüssel, Werte,
// eine Ebene Verschachtelung (metadata:). Mehr kommt in diesen Dateien nicht vor.

export interface Frontmatter {
  felder: Record<string, string>;
  koerper: string;
  vorhanden: boolean;
}

function wert(roh: string) {
  const w = roh.trim();
  if ((w.startsWith('"') && w.endsWith('"')) || (w.startsWith("'") && w.endsWith("'"))) return w.slice(1, -1);
  return w;
}

export function leseFrontmatter(text: string): Frontmatter {
  const t = text.replace(/^\uFEFF/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(t);
  if (!m) return { felder: {}, koerper: t, vorhanden: false };
  const felder: Record<string, string> = {};
  let eltern: string | null = null;
  for (const zeile of m[1].split(/\r?\n/)) {
    if (!zeile.trim() || zeile.trim().startsWith("#")) continue;
    const eingerueckt = /^\s+/.test(zeile);
    const i = zeile.indexOf(":");
    if (i === -1) continue;
    const schluessel = zeile.slice(0, i).trim();
    const rest = zeile.slice(i + 1);
    if (!eingerueckt) {
      if (rest.trim() === "") {
        eltern = schluessel;
        continue;
      }
      eltern = null;
      felder[schluessel] = wert(rest);
    } else if (eltern) {
      felder[`${eltern}.${schluessel}`] = wert(rest);
    }
  }
  return { felder, koerper: t.slice(m[0].length), vorhanden: true };
}
