import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {
  Archive, BookMarked, Library, ChevronRight, Eye, FileClock, FilePen, GitCompare, Lock, Plug, Save, Search, Undo2, Zap, CircleAlert,
} from "lucide-react";
import { archivieren } from "../archivieren.tsx";
import type { ArchivArt } from "../archiv-typen.ts";
import "../design/monaco.ts";
import { OPTIONEN } from "../design/monaco.ts";
import { api, standNeuLaden, useStand, type Datei } from "../daten.ts";
import { gehe, useOrt } from "../navigation.ts";
import { Ansichtskopf, Knopf, Leer, Marke } from "../design/bausteine.tsx";
import { DetailBereich, zumDetail } from "../design/detail.tsx";
import { dateiName, groesse, kurzpfad, vor, zahl, zeitpunkt } from "../format.ts";

type Ast = { schluessel: string; wort: string; dateien: Datei[]; unter?: Ast[] };
const GRUPPEN: [Datei["gruppe"], string][] = [
  ["global", "Global"], ["team", "Team"], ["memory", "Memory"], ["projekte", "Projekte"], ["skills", "Skills"], ["plaene", "Pläne"],
];
const MEMORY_TYPEN: Record<string, string> = { feedback: "Rückmeldungen", project: "Projekte", reference: "Nachschlagen", user: "Über dich" };

function baum(dateien: Datei[]): Ast[] {
  return GRUPPEN.map(([g, wort]) => {
    const ds = dateien.filter((d) => d.gruppe === g);
    if (g === "memory") {
      const typen = new Map<string, Datei[]>();
      for (const d of ds) {
        if (d.name === "MEMORY.md") continue;
        const t = d.memoryTyp ?? "ohne";
        typen.set(t, [...(typen.get(t) ?? []), d]);
      }
      return {
        schluessel: g, wort, dateien: ds.filter((d) => d.name === "MEMORY.md"),
        unter: [...typen].sort((a, b) => b[1].length - a[1].length).map(([t, l]) => ({ schluessel: `memory/${t}`, wort: MEMORY_TYPEN[t] ?? "Ohne Typ", dateien: l })),
      };
    }
    if (g === "projekte") {
      const p = new Map<string, Datei[]>();
      for (const d of ds) p.set(d.projekt ?? "?", [...(p.get(d.projekt ?? "?") ?? []), d]);
      return { schluessel: g, wort, dateien: [], unter: [...p].sort().map(([n, l]) => ({ schluessel: `projekte/${n}`, wort: n.replace(/^Claude\//, ""), dateien: l })) };
    }
    return { schluessel: g, wort, dateien: ds.toSorted((a, b) => b.geaendert - a.geaendert) };
  });
}
const anzahl = (a: Ast): number => a.dateien.length + (a.unter ?? []).reduce((s, u) => s + anzahl(u), 0);

export function Dateien() {
  const stand = useStand();
  const { param } = useOrt();
  const [suche, setSuche] = useState("");
  const wunsch = param.get("pfad");
  const gewaehlt = useMemo(() => {
    if (wunsch?.startsWith("memory:")) return stand.dateien.find((d) => d.gruppe === "memory" && d.name === wunsch.slice(7));
    return stand.dateien.find((d) => d.pfad === wunsch) ?? stand.dateien.find((d) => d.gruppe === "global" && d.name === "CLAUDE.md");
  }, [wunsch, stand.dateien]);

  // Inhaltssuche läuft im Server, verzögert, damit nicht jeder Tastendruck alle Dateien liest
  const [inhaltTreffer, setInhaltTreffer] = useState<Set<string>>(new Set());
  useEffect(() => {
    const q = suche.trim();
    if (q.length < 2) { setInhaltTreffer(new Set()); return; }
    let aus = false;
    const t = setTimeout(() => {
      api<string[]>(`/api/suche?q=${encodeURIComponent(q)}`).then((l) => { if (!aus) setInhaltTreffer(new Set(l)); }).catch(() => {});
    }, 220);
    return () => { aus = true; clearTimeout(t); };
  }, [suche]);
  const gefiltert = useMemo(() => {
    const q = suche.trim().toLowerCase();
    if (!q) return stand.dateien;
    return stand.dateien.filter((d) => `${d.name} ${d.projekt ?? ""} ${d.beschreibung ?? ""}`.toLowerCase().includes(q) || inhaltTreffer.has(d.pfad));
  }, [suche, stand.dateien, inhaltTreffer]);
  const aeste = useMemo(() => baum(gefiltert), [gefiltert]);
  useEffect(() => { if (wunsch) zumDetail(); }, [wunsch]);

  return (
    <>
      <Ansichtskopf
        titel="Datei-Zentrale"
        unter={`${stand.dateien.length} Dateien, die Claude liest: Regeln, Erinnerungen, Projektanweisungen, Skills und Pläne. Lesen geht immer, gespeichert wird nur nach einem Vergleich und mit Sicherung.`}
      />
      <div className="grid h-[calc(100vh-13.5rem)] min-h-[560px] gap-5 handy:h-auto handy:grid-cols-[minmax(0,1fr)] handy:grid-rows-[min(60dvh,30rem)_auto] lg:grid-cols-[320px_minmax(0,1fr)]">
        <nav aria-label="Dateibaum" className="glas flex min-h-0 flex-col overflow-hidden">
          <label className="m-3 flex h-10 items-center gap-2 rounded-full border border-linie bg-black/20 px-3.5 focus-within:border-glut/50">
            <Search size={15} className="text-leise" aria-hidden />
            <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Namen und Inhalte durchsuchen" aria-label="Dateien durchsuchen"
              className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-still" />
            {suche && <span className="zahl text-[12px] text-leise">{gefiltert.length}</span>}
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {aeste.map((a) => <Zweig key={a.schluessel} ast={a} tiefe={0} gewaehlt={gewaehlt?.pfad} offenStart={!!suche || a.schluessel === gewaehlt?.gruppe || a.schluessel === "global"} suche={!!suche} />)}
          </div>
        </nav>
        <DetailBereich className="contents handy:block">
          <div className="contents handy:grid handy:h-[calc(100dvh-10.5rem)] handy:min-h-[420px]">
            {gewaehlt ? <Ansicht key={gewaehlt.pfad} d={gewaehlt} jetzt={stand.erstellt} mcp={stand.mcp} /> : <div className="glas"><Leer>Diese Datei gibt es nicht mehr.</Leer></div>}
          </div>
        </DetailBereich>
      </div>
    </>
  );
}

function Zweig({ ast, tiefe, gewaehlt, offenStart, suche }: { ast: Ast; tiefe: number; gewaehlt?: string; offenStart: boolean; suche: boolean }) {
  const enthaelt = (a: Ast): boolean => a.dateien.some((d) => d.pfad === gewaehlt) || (a.unter ?? []).some(enthaelt);
  const [offen, setOffen] = useState(offenStart || enthaelt(ast));
  useEffect(() => { if (suche || enthaelt(ast)) setOffen(true); }, [suche, gewaehlt]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = anzahl(ast);
  if (n === 0) return null;
  return (
    <div>
      <button type="button" onClick={() => setOffen(!offen)} aria-expanded={offen}
        className={`flex h-9 w-full items-center gap-1.5 handy:h-11 rounded-[10px] pr-2 text-left hover:bg-white/[0.04] ${tiefe === 0 ? "text-[14px] font-semibold text-text" : "text-[13px] text-[#c3cbe6]"}`}
        style={{ paddingLeft: 8 + tiefe * 14 }}>
        <ChevronRight size={15} className={`shrink-0 text-leise transition-transform ${offen ? "rotate-90" : ""}`} aria-hidden />
        <span className="truncate">{ast.wort}</span>
        <span className="zahl ml-auto text-[12px] font-normal text-still">{n}</span>
      </button>
      {offen && (
        <div>
          {ast.dateien.map((d) => <Blatt key={d.pfad} d={d} tiefe={tiefe + 1} an={d.pfad === gewaehlt} />)}
          {ast.unter?.map((u) => <Zweig key={u.schluessel} ast={u} tiefe={tiefe + 1} gewaehlt={gewaehlt} offenStart={suche} suche={suche} />)}
        </div>
      )}
    </div>
  );
}

function Blatt({ d, tiefe, an }: { d: Datei; tiefe: number; an: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (an) ref.current?.scrollIntoView({ block: "nearest" }); }, [an]);
  const wort = d.gruppe === "plaene" ? (d.beschreibung ?? d.name) : d.gruppe === "projekte" ? d.name : dateiName(d);
  return (
    <button ref={ref} type="button" onClick={() => gehe("dateien", { pfad: d.pfad })} aria-current={an ? "true" : undefined} title={kurzpfad(d.pfad)}
      className={`relative flex h-8 w-full items-center gap-2 handy:h-11 rounded-[8px] pr-2 text-left text-[13px] transition-colors ${an ? "bg-glut/10 text-text" : "text-leise hover:bg-white/[0.04] hover:text-text"}`}
      style={{ paddingLeft: 12 + tiefe * 14 }}>
      {an && <span className="absolute top-1.5 bottom-1.5 left-1 w-[2px] rounded-full bg-glut" aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{wort}</span>
      {d.gruppe === "memory" && d.imIndex === false && <CircleAlert size={13} className="shrink-0 text-warn" aria-label="nicht im Index" />}
      {d.laedtBeiStart && <Zap size={13} className="shrink-0 text-glut" aria-label="lädt bei jedem Start" />}
      {d.nurLesen && <Lock size={12} className="shrink-0 text-still" aria-label="nur lesen" />}
    </button>
  );
}

// Was sich an dieser Datei archivieren lässt: Memory-Einträge (nicht der Index), Skills, Agents, Pläne
function archivZiel(d: Datei): { art: ArchivArt; id: string; name: string } | null {
  if (d.gruppe === "memory" && d.name !== "MEMORY.md") return { art: "memory", id: d.name, name: d.name };
  if (d.gruppe === "team") return { art: "agent", id: d.projekt ?? d.name.replace(/\.md$/, ""), name: d.projekt ?? d.name };
  if (d.gruppe === "plaene") return { art: "plan", id: d.name, name: d.beschreibung ?? d.name };
  return null;
}

type MonacoDiff = editor.IStandaloneDiffEditor;
type Reiter = "vorschau" | "bearbeiten" | "vergleich" | "verlauf";

interface Geladen { inhalt: string; hash: string }
interface SicherungInfo { id: string; zeit: number; groesse: number }

function Ansicht({ d, jetzt, mcp }: { d: Datei; jetzt: number; mcp: { name: string; art: string; ziel: string }[] }) {
  const istMd = d.name.endsWith(".md");
  const ziel = archivZiel(d);
  const [reiter, setReiter] = useState<Reiter>("vorschau");
  const [geladen, setGeladen] = useState<Geladen | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [entwurf, setEntwurf] = useState("");
  const [hinweis, setHinweis] = useState<{ art: "gut" | "warn" | "alarm"; text: string } | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [verlaufNr, setVerlaufNr] = useState(0);

  useEffect(() => {
    if (d.nurLesen && d.gruppe === "global") return;
    let aus = false;
    api<Geladen>(`/api/datei?pfad=${encodeURIComponent(d.pfad)}`)
      .then((g) => { if (!aus) { setGeladen(g); setEntwurf(g.inhalt); } })
      .catch((e) => { if (!aus) setLadeFehler((e as Error).message); });
    return () => { aus = true; };
  }, [d.pfad, d.nurLesen, d.gruppe]);

  const inhalt = geladen?.inhalt;
  const geaendert = inhalt !== undefined && entwurf !== inhalt;
  const zeilenDiff = useMemo(() => (geaendert ? zaehleUnterschiede(inhalt ?? "", entwurf) : 0), [geaendert, inhalt, entwurf]);

  const speichern = async () => {
    if (!geladen) return;
    setSpeichert(true);
    try {
      const r = await api<{ hash: string; sicherung: { id: string } | null }>("/api/datei", {
        method: "PUT", json: { pfad: d.pfad, inhalt: entwurf, basis: geladen.hash },
      });
      setGeladen({ inhalt: entwurf, hash: r.hash });
      setReiter("vorschau");
      setVerlaufNr((n) => n + 1);
      setHinweis({ art: "gut", text: r.sicherung ? "Gespeichert. Der vorige Stand liegt unter Sicherungen." : "Gespeichert." });
      void standNeuLaden().catch(() => {});
    } catch (e) {
      const f = e as Error & { status?: number; daten?: { aktuell?: Geladen } };
      if (f.status === 409 && f.daten?.aktuell) {
        // Claude hat die Datei inzwischen geändert: Entwurf behalten, gegen den neuen Stand vergleichen
        setGeladen(f.daten.aktuell);
        setReiter("vergleich");
        setHinweis({ art: "warn", text: "Claude hat die Datei inzwischen geändert. Der Vergleich zeigt jetzt deinen Entwurf gegen den neuen Stand. Prüf ihn und speichere erneut." });
      } else {
        setHinweis({ art: "alarm", text: `Nicht gespeichert: ${f.message}` });
      }
    } finally {
      setSpeichert(false);
    }
  };

  // Strg+S speichert aus Bearbeiten und Vergleich
  const speichernRef = useRef(speichern);
  speichernRef.current = speichern;
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (geaendert && !speichert) { if (reiter === "vergleich") void speichernRef.current(); else setReiter("vergleich"); }
      }
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [geaendert, speichert, reiter]);

  const REITER: { id: Reiter; wort: string; Icon: typeof Eye; aus?: boolean }[] = [
    { id: "vorschau", wort: "Vorschau", Icon: Eye },
    { id: "bearbeiten", wort: "Bearbeiten", Icon: FilePen, aus: d.nurLesen || !geladen },
    { id: "vergleich", wort: geaendert ? `Vergleich, ${zeilenDiff} ${zeilenDiff === 1 ? "Zeile" : "Zeilen"}` : "Vergleich", Icon: GitCompare, aus: !geaendert },
    { id: "verlauf", wort: "Sicherungen", Icon: FileClock, aus: d.nurLesen },
  ];
  const HINWEIS_FARBE = { gut: "var(--color-gut)", warn: "var(--color-warn)", alarm: "var(--color-alarm)" };

  return (
    <section className="glas flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label={d.name}>
      <header className="border-b border-linie px-6 pt-5 pb-4">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[20px] font-semibold text-text">{d.gruppe === "plaene" ? (d.beschreibung ?? d.name) : dateiName(d)}</h2>
            <div className="mt-0.5 truncate font-mono text-[12px] text-leise" title={d.pfad}>{kurzpfad(d.pfad)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {d.laedtBeiStart && <Marke farbe="var(--color-glut)"><Zap size={12} aria-hidden />Lädt bei jedem Start</Marke>}
            {d.nurLesen && <Marke><Lock size={12} aria-hidden />Nur lesen</Marke>}
            {d.memoryTyp && <Marke farbe="#c7b8ff"><BookMarked size={12} aria-hidden />{MEMORY_TYPEN[d.memoryTyp] ?? d.memoryTyp}</Marke>}
            {d.gruppe === "memory" && d.imIndex === false && <Marke farbe="var(--color-warn)"><CircleAlert size={12} aria-hidden />Nicht im Index</Marke>}
            {d.archiviert && <Marke><Archive size={12} aria-hidden />Archiviert</Marke>}
            {ziel && <Knopf klein art="leise" onClick={() => archivieren(ziel.art, ziel.id, ziel.name)}><Archive size={14} aria-hidden />Archivieren</Knopf>}
            {d.gruppe === "skills" && d.projekt && !d.archiviert && <Knopf klein art="leise" onClick={() => gehe("skills")}><Library size={14} aria-hidden />In der Skill-Bibliothek schalten</Knopf>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-leise">
          <span><span className="zahl text-text">{zahl(d.tokens)}</span> Tokens</span>
          <span><span className="text-text">{groesse(d.groesse)}</span></span>
          <span>geändert <span className="text-text">{vor(d.geaendert, jetzt)}</span></span>
          {d.beschreibung && d.gruppe !== "plaene" && <span className="min-w-0 truncate">{d.beschreibung}</span>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-1" role="tablist">
          {REITER.map(({ id, wort, Icon, aus }) => (
            <button key={id} type="button" role="tab" aria-selected={reiter === id} disabled={aus} onClick={() => setReiter(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors handy:h-10 disabled:opacity-35 ${
                reiter === id ? "bg-white/[0.08] text-text" : "text-leise enabled:hover:text-text"}`}>
              <Icon size={14} aria-hidden />{wort}
            </button>
          ))}
          {geaendert && (
            <div className="ml-auto flex items-center gap-2">
              <Knopf klein art="leise" disabled={speichert} onClick={() => { setEntwurf(inhalt ?? ""); setHinweis(null); if (reiter === "vergleich") setReiter("bearbeiten"); }}><Undo2 size={14} aria-hidden />Verwerfen</Knopf>
              {reiter === "vergleich" ? (
                <Knopf klein art="haupt" disabled={speichert} onClick={speichern} title="Strg+S"><Save size={14} aria-hidden />{speichert ? "Speichert" : "Mit Sicherung speichern"}</Knopf>
              ) : (
                <Knopf klein art="haupt" onClick={() => setReiter("vergleich")} title="Strg+S"><GitCompare size={14} aria-hidden />Änderungen prüfen</Knopf>
              )}
            </div>
          )}
        </div>
        {hinweis && (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-[10px] border px-3 py-2 text-[13px]"
            style={{ borderColor: `color-mix(in srgb, ${HINWEIS_FARBE[hinweis.art]} 40%, transparent)`, color: HINWEIS_FARBE[hinweis.art] }}>
            <span className="flex-1">{hinweis.text}</span>
            <button type="button" onClick={() => setHinweis(null)} className="text-leise hover:text-text" aria-label="Hinweis schließen">×</button>
          </div>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {d.nurLesen && d.gruppe === "global" ? (
          <NurLesen mcp={mcp} />
        ) : ladeFehler ? (
          <Leer>Die Datei ließ sich nicht laden: {ladeFehler}</Leer>
        ) : !geladen ? (
          <Leer>Lade die Datei</Leer>
        ) : reiter === "vorschau" ? (
          istMd ? <Markdown text={entwurf} /> : <Editor value={entwurf} language="json" theme="hq" options={{ ...OPTIONEN, readOnly: true }} />
        ) : reiter === "bearbeiten" ? (
          <Editor value={entwurf} onChange={(v) => setEntwurf(v ?? "")} language={istMd ? "markdown" : "json"} theme="hq" options={OPTIONEN} />
        ) : reiter === "vergleich" ? (
          <Vergleich alt={geladen.inhalt} neu={entwurf} sprache={istMd ? "markdown" : "json"} />
        ) : (
          <Sicherungen key={verlaufNr} pfad={d.pfad} aktuell={geladen} sprache={istMd ? "markdown" : "json"}
            wiederhergestellt={(g) => { setGeladen(g); setEntwurf(g.inhalt); setVerlaufNr((n) => n + 1); setReiter("vorschau");
              setHinweis({ art: "gut", text: "Wiederhergestellt. Der Stand davor liegt ebenfalls unter Sicherungen." }); void standNeuLaden().catch(() => {}); }} />
        )}
      </div>
    </section>
  );
}

function Sicherungen({ pfad, aktuell, sprache, wiederhergestellt }: {
  pfad: string; aktuell: Geladen; sprache: string; wiederhergestellt: (g: Geladen) => void;
}) {
  const [liste, setListe] = useState<SicherungInfo[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [inhalt, setInhalt] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    api<SicherungInfo[]>(`/api/datei/verlauf?pfad=${encodeURIComponent(pfad)}`)
      .then((l) => { setListe(l); setGewaehlt(l[0]?.id ?? null); })
      .catch((e) => setFehler((e as Error).message));
  }, [pfad]);
  useEffect(() => {
    if (!gewaehlt) return;
    setInhalt(null);
    api<{ inhalt: string }>(`/api/datei/sicherung?pfad=${encodeURIComponent(pfad)}&id=${encodeURIComponent(gewaehlt)}`)
      .then((s) => setInhalt(s.inhalt)).catch((e) => setFehler((e as Error).message));
  }, [pfad, gewaehlt]);

  const zurueck = async () => {
    if (!gewaehlt) return;
    try {
      const r = await api<{ hash: string }>("/api/datei/wiederherstellen", { method: "POST", json: { pfad, id: gewaehlt, basis: aktuell.hash } });
      wiederhergestellt({ inhalt: inhalt ?? "", hash: r.hash });
    } catch (e) {
      const f = e as Error & { status?: number };
      setFehler(f.status === 409 ? "Die Datei wurde inzwischen geändert. Lade sie neu und versuch es noch einmal." : f.message);
    }
  };

  if (fehler) return <Leer>{fehler}</Leer>;
  if (!liste) return <Leer>Lade die Sicherungen</Leer>;
  if (liste.length === 0) return (
    <Leer>
      <span className="max-w-md">
        <FileClock size={28} className="mx-auto mb-3 text-violett" aria-hidden />
        Noch keine Sicherungen. Bevor HQ diese Datei überschreibt, legt es den alten Stand unter ~/.claude-hq/sicherungen ab. Von hier stellst du ihn mit einem Klick wieder her.
      </span>
    </Leer>
  );
  return (
    <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] handy:grid-cols-[minmax(0,1fr)] handy:grid-rows-[8rem_minmax(0,1fr)]">
      <ul className="overflow-y-auto border-r border-linie p-2" aria-label="Sicherungen">
        {liste.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => setGewaehlt(s.id)} aria-current={s.id === gewaehlt ? "true" : undefined}
              className={`w-full rounded-[8px] px-3 py-2 text-left text-[13px] ${s.id === gewaehlt ? "bg-glut/10 text-text" : "text-leise hover:bg-white/[0.04] hover:text-text"}`}>
              <div>{zeitpunkt(s.zeit)} Uhr</div>
              <div className="text-[12px] text-still">{vor(s.zeit)}, {groesse(s.groesse)}</div>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-linie px-4 py-2 text-[13px] text-leise">
          <span>Links die Sicherung, rechts der aktuelle Stand</span>
          <Knopf klein art="rand" disabled={inhalt === null} onClick={zurueck}><Undo2 size={14} aria-hidden />Diesen Stand wiederherstellen</Knopf>
        </div>
        <div className="min-h-0 flex-1">{inhalt !== null && <Vergleich alt={inhalt} neu={aktuell.inhalt} sprache={sprache} />}</div>
      </div>
    </div>
  );
}

// Der Wrapper verwirft beim Schließen die Modelle vor dem Diff-Widget, dann wirft Monaco.
// Deshalb hält er sie fest, und wir lösen sie hier selbst: erst vom Widget trennen, dann verwerfen.
function Vergleich({ alt, neu, sprache }: { alt: string; neu: string; sprache: string }) {
  const widget = useRef<MonacoDiff | null>(null);
  useEffect(() => () => {
    const w = widget.current;
    const m = w?.getModel();
    w?.setModel(null);
    m?.original.dispose();
    m?.modified.dispose();
  }, []);
  return (
    <DiffEditor original={alt} modified={neu} language={sprache} theme="hq" keepCurrentOriginalModel keepCurrentModifiedModel
      onMount={(w) => { widget.current = w; }}
      options={{ ...OPTIONEN, readOnly: true, renderSideBySide: true, originalEditable: false }} />
  );
}

function NurLesen({ mcp }: { mcp: { name: string; art: string; ziel: string }[] }) {
  return (
    <div className="h-full overflow-auto p-6">
      <p className="max-w-[70ch] text-[14px] text-leise">Diese Datei schreibt Claude Code laufend selbst. HQ ändert sie nie und zeigt daraus nur die verbundenen Dienste, Zugangsdaten bleiben verborgen.</p>
      <ul className="mt-5 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {mcp.map((m) => (
          <li key={m.name} className="rounded-[14px] border border-linie bg-white/[0.02] p-4">
            <div className="flex items-center gap-2 font-medium text-text"><Plug size={15} className="text-glut" aria-hidden />{m.name}</div>
            <div className="mt-1 text-[12px] text-leise">Verbindung über {m.art.toUpperCase()}</div>
            <div className="mt-2 truncate font-mono text-[12px] text-[#b9c3e0]" title={m.ziel}>{m.ziel}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Frontmatter als kleine Tabelle über dem Text, [[Verweise]] hervorgehoben, lokale .md-Links springen in die Zentrale.
function Markdown({ text }: { text: string }) {
  const { kopf, html } = useMemo(() => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    const kopf = m ? m[1].split(/\r?\n/).filter((z) => /^\s*[\w.-]+:/.test(z)).map((z) => {
      const i = z.indexOf(":");
      return [z.slice(0, i).trim(), z.slice(i + 1).trim().replace(/^["']|["']$/g, "")] as const;
    }) : [];
    const koerper = (m ? text.slice(m[0].length) : text).replace(/\[\[([^\]\n]+)\]\]/g, '<span class="verweis">$1</span>');
    return { kopf, html: DOMPurify.sanitize(marked.parse(koerper, { async: false, gfm: true }) as string) };
  }, [text]);

  const klick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href) return;
    if (/^[\w-]+\.md$/.test(href)) { e.preventDefault(); gehe("dateien", { pfad: `memory:${href}` }); return; }
    if (!/^https?:/.test(href)) { e.preventDefault(); return; }
    a!.setAttribute("target", "_blank");
    a!.setAttribute("rel", "noreferrer");
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      {kopf.length > 0 && (
        <dl className="mb-6 grid max-w-[76ch] grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1 rounded-[12px] border border-linie bg-black/15 px-4 py-3 text-[13px]">
          {kopf.map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-leise">{k}</dt><dd className="text-text">{v}</dd></div>
          ))}
        </dl>
      )}
      <div className="prosa" onClick={klick} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

// Gleichen Anfang und gleiches Ende abziehen: eine eingefügte Zeile zählt als eine, nicht als alle folgenden.
export function zaehleUnterschiede(a: string, b: string) {
  const x = a.split("\n"), y = b.split("\n");
  let vorn = 0;
  while (vorn < x.length && vorn < y.length && x[vorn] === y[vorn]) vorn++;
  let hinten = 0;
  while (hinten < x.length - vorn && hinten < y.length - vorn && x[x.length - 1 - hinten] === y[y.length - 1 - hinten]) hinten++;
  return Math.max(x.length, y.length) - vorn - hinten;
}
