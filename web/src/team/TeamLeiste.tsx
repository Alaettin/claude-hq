// Team-Seitenleiste am Claude-Tab: Subagenten der Sitzung mit Rolle, Modell, Zustand, Dauer und Tokens.
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../daten.ts";
import { dauer, kurz } from "../format.ts";
import { zuSubagent } from "../terminal/chat-sprung.ts";
import { Chip } from "../design/bausteine.tsx";
import { FAMILIE, FAMILIEN, ModellMarke, Wahl, summe, type Familie, type Kopf, type Lauf } from "./modelle.tsx";

type Filter = "alle" | "aktiv" | "fertig";
const FILTER: { wert: Filter; wort: string }[] = [{ wert: "alle", wort: "Alle" }, { wert: "aktiv", wort: "Aktiv" }, { wert: "fertig", wort: "Fertig" }];
const FILTER_SCHLUESSEL = "hq-team-filter";
const passt = (f: Filter, l: Lauf) => f === "alle" || (f === "aktiv" ? !l.fertig : l.fertig);

function gespeicherterFilter(): Filter {
  try {
    const w = localStorage.getItem(FILTER_SCHLUESSEL);
    return FILTER.some((f) => f.wert === w) ? (w as Filter) : "alle";
  } catch { return "alle"; }
}

function useLaeufe(sitzung: string | null) {
  const [antwort, setAntwort] = useState<{ laeufe: Lauf[]; kopf: Kopf | null } | null>(null);
  useEffect(() => {
    setAntwort(null);
    if (!sitzung) return;
    let aus = false;
    const holen = () => {
      if (document.visibilityState !== "visible") return;
      api<{ laeufe: Lauf[]; kopf: Kopf | null }>(`/api/team/sitzung/${sitzung}`).then((a) => { if (!aus) setAntwort(a); }).catch(() => {});
    };
    holen();
    const t = setInterval(holen, 3000);
    return () => { aus = true; clearInterval(t); };
  }, [sitzung]);
  return antwort;
}

/**
 * tab: id des Chat-Tabs. Nur bei Chat-Tabs führt ein Klick auf einen Lauf zur Karte im Verlauf;
 * bei Terminal-Tabs (tab fehlt) bleibt die Leiste eine reine Anzeige.
 */
export function TeamLeiste({ sitzung, tab }: { sitzung: string | null; ordner: string; tab?: string }) {
  const antwort = useLaeufe(sitzung);
  const laeufe = antwort?.laeufe ?? null;
  const kopf = antwort?.kopf ?? null;
  const jetzt = Date.now();
  const [filter, setFilter] = useState<Filter>(gespeicherterFilter);
  const waehle = (f: Filter) => { setFilter(f); try { localStorage.setItem(FILTER_SCHLUESSEL, f); } catch { /* Speicher gesperrt */ } };

  if (!sitzung) return <p className="p-4 text-[13px] text-leise">Sobald Claude die Sitzung angelegt hat, erscheint hier das Team.</p>;
  if (!laeufe) return <p className="p-4 text-[13px] text-leise">Lade das Team</p>;
  if (laeufe.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <p className="min-h-0 flex-1 p-4 text-[13px] leading-relaxed text-leise">
          Noch keine Delegation in dieser Sitzung. Gibt der Kopf eine Aufgabe an eine Rolle ab, steht sie hier mit Modell und Verbrauch.
        </p>
        {kopf && <div className="border-t border-linie px-4 py-3"><KopfVerteilung kopf={kopf} /></div>}
      </div>
    );
  }

  const neu = laeufe.filter((l) => passt(filter, l)).toSorted((a, b) => (b.beginn ?? 0) - (a.beginn ?? 0));
  const anzahl = (f: Filter) => laeufe.filter((l) => passt(f, l)).length;
  // Ohne tool_use-ID ordnet der Chat über Rolle plus Beschreibung in Reihenfolge zu: dafür Platz des Laufs unter den gleichartigen
  const gleichartig = (l: Lauf) => laeufe.filter((x) => x.rolle === l.rolle && x.beschreibung === l.beschreibung);
  const springen = (l: Lauf) => {
    if (!tab) return;
    const alle = gleichartig(l);
    zuSubagent({ tab, toolUseId: l.toolUseId, rolle: l.rolle, beschreibung: l.beschreibung, nr: alle.indexOf(l), von: alle.length });
  };
  const jeFamilie = new Map<Familie, number>();
  for (const l of laeufe) jeFamilie.set(l.familie, (jeFamilie.get(l.familie) ?? 0) + summe(l.tokens));
  const laufend = laeufe.filter((l) => !l.fertig).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-linie px-4 py-3 text-[13px] text-leise">
        <span className="text-text">{laeufe.length}</span> Delegation{laeufe.length === 1 ? "" : "en"}
        {laufend > 0 && <>, <span className="text-glut">{laufend} läuft</span></>}
      </div>
      <div role="group" aria-label="Delegationen filtern" className="flex flex-wrap gap-1.5 border-b border-linie px-4 py-2.5">
        {FILTER.map((f) => (
          <Chip key={f.wert} aktiv={filter === f.wert} onClick={() => waehle(f.wert)}>
            {f.wort} <span className="zahl text-leise">{anzahl(f.wert)}</span>
          </Chip>
        ))}
      </div>
      {neu.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px] leading-relaxed text-leise">
          <p>{filter === "aktiv" ? `Gerade läuft kein Subagent. ${anzahl("fertig")} fertige.` : `Noch ist kein Subagent fertig. ${anzahl("aktiv")} laufen.`}</p>
          <button type="button" onClick={() => waehle("alle")} className="mt-2 text-glut underline-offset-2 hover:underline">Alle zeigen</button>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-linie overflow-y-auto" aria-label="Subagenten dieser Sitzung">
          {neu.map((l) => (
            <li key={l.id}>
              <Zeile l={l} jetzt={jetzt} onKlick={tab ? () => springen(l) : undefined} />
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-linie px-4 py-3">
        {kopf && <KopfVerteilung kopf={kopf} />}
        <Verteilung titel={kopf ? "Team" : "Tokens je Modell"} jeFamilie={jeFamilie} />
      </div>
    </div>
  );
}

/** Tokens je Modellfamilie als Balken mit Liste darunter; gleiche Darstellung für Kopf und Team */
function Verteilung({ titel, rechts, jeFamilie, title }: { titel: string; rechts?: ReactNode; jeFamilie: Map<Familie, number>; title?: string }) {
  const da = FAMILIEN.filter((f) => jeFamilie.has(f));
  const gesamt = [...jeFamilie.values()].reduce((a, b) => a + b, 0) || 1;
  return (
    <div title={title}>
      <div className="mb-2 flex items-center justify-between text-[12px] text-leise"><span>{titel}</span>{rechts}</div>
      <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.05]" role="img"
        aria-label={`${titel}: ${da.map((f) => `${FAMILIE[f].wort} ${Math.round((jeFamilie.get(f)! / gesamt) * 100)} Prozent`).join(", ")}`}>
        {da.map((f) => (
          <span key={f} className="h-full border-r-2 border-[#080d1a] last:border-r-0" style={{ width: `${(jeFamilie.get(f)! / gesamt) * 100}%`, background: FAMILIE[f].farbe }} />
        ))}
      </div>
      <ul className="mt-2 space-y-1">
        {da.map((f) => (
          <li key={f} className="flex items-center justify-between text-[12px]">
            <ModellMarke familie={f} />
            <span className="zahl text-leise">{kurz(jeFamilie.get(f)!)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Kopf der Sitzung: Tokens je Modell wie beim Team; rechts das Modell, das gerade antwortet */
function KopfVerteilung({ kopf }: { kopf: Kopf }) {
  const jeFamilie = new Map<Familie, number>();
  for (const f of FAMILIEN) if (kopf.jeFamilie?.[f]) jeFamilie.set(f, summe(kopf.jeFamilie[f]!));
  if (jeFamilie.size === 0) return null;
  return (
    <div className="mb-4">
      <Verteilung titel="Kopf" jeFamilie={jeFamilie}
        title="Der Kopf zählt jede Runde den ganzen Verlauf neu mit (Cache-Lesen), deshalb die großen Zahlen."
        rechts={<span className="flex items-center gap-1.5">jetzt <ModellMarke familie={kopf.familie} /></span>} />
    </div>
  );
}

/** Ein Lauf in der Leiste; mit onKlick eine Schaltfläche, die im Chat zur Karte springt */
function Zeile({ l, jetzt, onKlick }: { l: Lauf; jetzt: number; onKlick?: () => void }) {
  const inhalt = (
    <>
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${l.fertig ? "bg-still" : "animate-pulse bg-glut shadow-[0_0_8px_#5ee6ff]"}`}
          aria-label={l.fertig ? "fertig" : "läuft"} />
        <span className="truncate text-[13px] font-medium text-text">{l.rolle}</span>
        <span className="ml-auto shrink-0"><ModellMarke familie={l.familie} /></span>
      </div>
      {l.beschreibung && <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-leise">{l.beschreibung}</p>}
      <div className="mt-1.5 flex items-center gap-3 text-[12px] text-still">
        <span className="zahl">{kurz(summe(l.tokens))} Tokens</span>
        {l.beginn && <span>{dauer((l.fertig ? (l.ende ?? jetzt) : jetzt) - l.beginn)}</span>}
        <span className="ml-auto"><Wahl genannt={l.modellGenannt} familie={l.familie} /></span>
      </div>
    </>
  );
  if (!onKlick) return <div className="px-4 py-3">{inhalt}</div>;
  return (
    <button type="button" onClick={onKlick} title="Im Chat zeigen" aria-label={`${l.rolle}${l.beschreibung ? `: ${l.beschreibung}` : ""}, im Chat zeigen`}
      className="block w-full px-4 py-3 text-left hover:bg-white/[0.04] focus-visible:bg-white/[0.04] focus-visible:outline-offset-[-2px]">
      {inhalt}
    </button>
  );
}
