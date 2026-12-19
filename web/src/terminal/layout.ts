// Aufteilung der Terminal-Ansicht: höchstens zwei Bereiche, Tab-Reihenfolge je Bereich, Teilerposition.
// Die Tab-Liste selbst kommt vom Server; hier steht nur, wo welcher Tab liegt. Alles reine Funktionen.
export type Richtung = "quer" | "hoch";
export type Seite = 0 | 1;
export interface Layout {
  geteilt: boolean;
  richtung: Richtung;
  /** Anteil des ersten Bereichs in Prozent (20 bis 80) */
  teiler: number;
  bereiche: [string[], string[]];
  aktivTab: [string | null, string | null];
  aktiv: Seite;
}

export const SCHLUESSEL = "hq-terminal-layout";
export const TEILER_MIN = 20;
export const TEILER_MAX = 80;

export const LEER: Layout = { geteilt: false, richtung: "quer", teiler: 50, bereiche: [[], []], aktivTab: [null, null], aktiv: 0 };

export function laden(): Layout {
  try {
    const roh = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? "null");
    const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []);
    if (!roh || typeof roh !== "object") return LEER;
    const l: Layout = {
      geteilt: roh.geteilt === true,
      richtung: roh.richtung === "hoch" ? "hoch" : "quer",
      teiler: Math.min(TEILER_MAX, Math.max(TEILER_MIN, Number(roh.teiler) || 50)),
      bereiche: [ids(roh.bereiche?.[0]), ids(roh.bereiche?.[1])],
      aktivTab: [typeof roh.aktivTab?.[0] === "string" ? roh.aktivTab[0] : null, typeof roh.aktivTab?.[1] === "string" ? roh.aktivTab[1] : null],
      aktiv: roh.aktiv === 1 ? 1 : 0,
    };
    return bereinigen(l);
  } catch { return LEER; }
}

export function speichern(l: Layout) {
  try { localStorage.setItem(SCHLUESSEL, JSON.stringify(l)); } catch { /* Speicher voll oder gesperrt */ }
}

export const aktiverTab = (l: Layout) => l.aktivTab[l.aktiv];
const andere = (s: Seite): Seite => (s === 0 ? 1 : 0);

function zusammen(l: Layout): Layout {
  const ids = [...l.bereiche[0], ...l.bereiche[1]];
  const tab = l.aktivTab[l.aktiv] ?? l.aktivTab[0] ?? l.aktivTab[1];
  return { ...l, geteilt: false, aktiv: 0, bereiche: [ids, []], aktivTab: [tab && ids.includes(tab) ? tab : (ids[0] ?? null), null] };
}

// Gültige aktive Tabs sicherstellen; verlor ein zuvor gefüllter Bereich seine Tabs, verschwindet die Teilung.
function bereinigen(l: Layout, vorher?: Layout): Layout {
  let n = l;
  if (!n.geteilt) n = zusammen(n);
  else if (vorher?.geteilt && ([0, 1] as Seite[]).some((s) => n.bereiche[s].length === 0 && vorher.bereiche[s].length > 0)) n = zusammen(n);
  else if (n.bereiche[0].length === 0 && n.bereiche[1].length === 0) n = zusammen(n);
  const aktivTab = ([0, 1] as Seite[]).map((s) => {
    const a = n.aktivTab[s];
    return a && n.bereiche[s].includes(a) ? a : (n.bereiche[s][0] ?? null);
  }) as [string | null, string | null];
  return { ...n, aktivTab };
}

export function abgleichen(l: Layout, ids: string[]): Layout {
  const da = new Set(ids);
  const bereiche: [string[], string[]] = [l.bereiche[0].filter((i) => da.has(i)), l.bereiche[1].filter((i) => da.has(i))];
  const bekannt = new Set([...bereiche[0], ...bereiche[1]]);
  const neu = ids.filter((i) => !bekannt.has(i));
  const s = l.geteilt ? l.aktiv : 0;
  bereiche[s] = [...bereiche[s], ...neu];
  const n = { ...l, bereiche };
  if (neu.length && !n.aktivTab[s]) n.aktivTab = s === 0 ? [neu[0], n.aktivTab[1]] : [n.aktivTab[0], neu[0]];
  return bereinigen(n, l);
}

export function tabAktivieren(l: Layout, id: string): Layout {
  const s = l.bereiche[0].includes(id) ? 0 : l.bereiche[1].includes(id) ? 1 : null;
  if (s === null) return l;
  const aktivTab: [string | null, string | null] = [...l.aktivTab];
  aktivTab[s] = id;
  return { ...l, aktivTab, aktiv: s };
}

export function seiteAktivieren(l: Layout, s: Seite): Layout {
  return l.aktiv === s || (s === 1 && !l.geteilt) ? l : { ...l, aktiv: s };
}

export function entfernen(l: Layout, id: string): Layout {
  const s: Seite | null = l.bereiche[0].includes(id) ? 0 : l.bereiche[1].includes(id) ? 1 : null;
  if (s === null) return l;
  const alt = l.bereiche[s];
  const rest = alt.filter((i) => i !== id);
  const bereiche: [string[], string[]] = s === 0 ? [rest, l.bereiche[1]] : [l.bereiche[0], rest];
  const aktivTab: [string | null, string | null] = [...l.aktivTab];
  if (aktivTab[s] === id) aktivTab[s] = rest[Math.min(alt.indexOf(id), rest.length - 1)] ?? null;
  return bereinigen({ ...l, bereiche, aktivTab }, l);
}

export function verschieben(l: Layout, id: string, nach: Seite): Layout {
  const von: Seite | null = l.bereiche[0].includes(id) ? 0 : l.bereiche[1].includes(id) ? 1 : null;
  if (von === null) return l;
  if (!l.geteilt) {
    if (l.bereiche[0].length < 2) return l;
    nach = 1;
  }
  if (von === nach) return tabAktivieren(l, id);
  const geteilt: Layout = { ...l, geteilt: true };
  const g = entfernen({ ...geteilt, bereiche: [...geteilt.bereiche] as [string[], string[]] }, id);
  // entfernen kann die Teilung auflösen, wenn die Quelle leer wird: dann liegt alles in einem Bereich
  if (!g.geteilt) return tabAktivieren(g, id);
  const bereiche: [string[], string[]] = [[...g.bereiche[0]], [...g.bereiche[1]]];
  bereiche[nach].push(id);
  return tabAktivieren({ ...g, bereiche }, id);
}

// Teilen: Hat der aktive Bereich mehrere Tabs, wandert der aktive Tab in den neuen Bereich, sonst entsteht ein leerer.
export function teilen(l: Layout): Layout {
  if (l.geteilt) return zusammen(l);
  const ids = l.bereiche[0];
  const a = l.aktivTab[0];
  if (ids.length >= 2 && a) {
    return { ...l, geteilt: true, aktiv: 1, bereiche: [ids.filter((i) => i !== a), [a]], aktivTab: [ids.filter((i) => i !== a).at(-1) ?? null, a] };
  }
  return { ...l, geteilt: true, aktiv: 1, bereiche: [ids, []], aktivTab: [a, null] };
}

export const richtungWechseln = (l: Layout): Layout => ({ ...l, richtung: l.richtung === "quer" ? "hoch" : "quer" });
export const teilerSetzen = (l: Layout, p: number): Layout => ({ ...l, teiler: Math.round(Math.min(TEILER_MAX, Math.max(TEILER_MIN, p)) * 10) / 10 });

export function tabWechseln(l: Layout, delta: number): Layout {
  const ids = l.bereiche[l.aktiv];
  if (ids.length < 2) return l;
  const i = Math.max(0, ids.indexOf(l.aktivTab[l.aktiv] ?? ""));
  return tabAktivieren(l, ids[(i + delta + ids.length) % ids.length]);
}

export const andereSeite = andere;
