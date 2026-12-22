import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, BookOpen, Brain, ExternalLink, GitBranch, GitCommitHorizontal, Search, SquareTerminal, Sparkles, UploadCloud } from "lucide-react";
import { useStand, type Projekt } from "../daten.ts";
import { gehe } from "../navigation.ts";
import { Ansichtskopf, Chip, Leer } from "../design/bausteine.tsx";
import { kurzpfad, vor } from "../format.ts";
import { archivieren, useArchiv, wiederherstellen } from "../archivieren.tsx";
import { terminalStarten } from "../Schnellstart.tsx";

type Filter = "alle" | "offen" | "ohneRegeln" | "mitAkte";
const FILTER: { id: Filter; wort: string; passt: (p: Projekt) => boolean }[] = [
  { id: "alle", wort: "Alle", passt: () => true },
  { id: "offen", wort: "Ungesicherte Änderungen", passt: (p) => !!p.git && (p.git.geaendert > 0 || (p.git.voraus ?? 0) > 0) },
  { id: "ohneRegeln", wort: "Ohne CLAUDE.md", passt: (p) => !p.claudeMd && !p.agentsMd },
  { id: "mitAkte", wort: "Mit Akte", passt: (p) => !!p.akte },
];

type Bereich = "aktiv" | "archiv";

export function Projekte() {
  const stand = useStand();
  const { daten: archiv } = useArchiv();
  const [bereich, setBereich] = useState<Bereich>("aktiv");
  const [filter, setFilter] = useState<Filter>("alle");
  const [suche, setSuche] = useState("");
  const aktive = useMemo(() => stand.projekte.filter((p) => !p.archiviert), [stand.projekte]);
  const archivierte = useMemo(() => stand.projekte.filter((p) => p.archiviert), [stand.projekte]);
  const imBereich = bereich === "aktiv" ? aktive : archivierte;
  const liste = useMemo(() => {
    const q = suche.trim().toLowerCase();
    const passt = FILTER.find((f) => f.id === filter)!.passt;
    return imBereich.filter((p) => passt(p) && (!q || `${p.name} ${p.memory?.beschreibung ?? ""} ${p.akte ?? ""}`.toLowerCase().includes(q)));
  }, [imBereich, filter, suche]);
  const offen = aktive.filter(FILTER[1].passt).length;
  const eintragFuer = (p: Projekt) => archiv?.eintraege.find((e) => e.art === "projekt" && e.name === p.name);

  return (
    <>
      <Ansichtskopf
        titel="Projekte"
        unter={`${aktive.length} aktive Projektordner unter Arbeit/Claude und Codex, ${archivierte.length} archiviert. ${offen} aktive haben Änderungen, die noch nicht im Git gesichert sind.`}
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Chip aktiv={bereich === "aktiv"} onClick={() => setBereich("aktiv")}>Aktiv<span className="zahl text-leise">{aktive.length}</span></Chip>
        <Chip aktiv={bereich === "archiv"} onClick={() => setBereich("archiv")}><Archive size={13} aria-hidden />Archiv<span className="zahl text-leise">{archivierte.length}</span></Chip>
        <span className="mx-2 h-5 w-px bg-linie" aria-hidden />
        {FILTER.map((f) => (
          <Chip key={f.id} aktiv={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.wort}<span className="zahl text-leise">{imBereich.filter(f.passt).length}</span>
          </Chip>
        ))}
        <label className="ml-auto flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-72">
          <Search size={15} className="text-leise" aria-hidden />
          <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Projekt suchen" aria-label="Projekte durchsuchen"
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-still" />
        </label>
      </div>
      {liste.length === 0 ? (
        <div className="glas"><Leer>{bereich === "archiv" && archivierte.length === 0
          ? "Noch kein Projekt archiviert. Archivierte Projekte verschwinden aus der Liste und dem Schnellstart, ihr Ordner bleibt."
          : "Kein Projekt passt zu dieser Auswahl."}</Leer></div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3 min-[2200px]:grid-cols-4">
          {liste.map((p) => <Karte key={p.pfad} p={p} jetzt={stand.erstellt} eintrag={eintragFuer(p)} archivGeladen={!!archiv} />)}
        </ul>
      )}
    </>
  );
}

function Karte({ p, jetzt, eintrag, archivGeladen }: { p: Projekt; jetzt: number; eintrag?: { id: string; name: string }; archivGeladen: boolean }) {
  const g = p.git;
  const zuletzt = g?.letzterCommitZeit ?? p.geaendert;
  const offen = !!g && g.geaendert > 0;
  const [laeuft, setLaeuft] = useState(false);
  const zurueck = async () => {
    if (!eintrag) return;
    setLaeuft(true);
    await wiederherstellen(eintrag);
    setLaeuft(false);
  };
  return (
    <li className={`glas group flex min-w-0 flex-col rounded-[18px]! p-5 transition-colors hover:border-linie-stark ${p.archiviert ? "opacity-70 hover:opacity-100 focus-within:opacity-100" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[16px] font-semibold text-text">{p.name}</h2>
          <div className="truncate text-[12px] text-leise">{kurzpfad(p.pfad)}</div>
        </div>
        <span className="shrink-0 text-[12px] text-leise">{vor(zuletzt, jetzt)}</span>
      </div>

      {p.memory?.beschreibung && <p className="mt-3 line-clamp-2 text-[13px] leading-relaxed text-[#b9c3e0]">{p.memory.beschreibung.replace(/;?\s*Akte\s*`?[^`]*`?$/, "")}</p>}

      <div className="mt-4 space-y-1.5 text-[13px]">
        {g ? (
          <>
            <div className="flex items-center gap-2 text-leise">
              <GitBranch size={14} aria-hidden />
              <span className="text-text">{g.zweig === "?" ? "noch kein Commit" : g.zweig}</span>
              {offen && <span className="text-warn">{g.geaendert} {g.geaendert === 1 ? "Änderung" : "Änderungen"} offen</span>}
              {(g.voraus ?? 0) > 0 && <span className="inline-flex items-center gap-1 text-violett"><UploadCloud size={13} aria-hidden />{g.voraus} nicht gepusht</span>}
            </div>
            {g.letzterCommit && (
              <div className="flex min-w-0 items-center gap-2 text-leise">
                <GitCommitHorizontal size={14} className="shrink-0" aria-hidden />
                <span className="truncate">{g.letzterCommit}</span>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center gap-2 text-still"><GitBranch size={14} aria-hidden />Kein Git</div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        <Kennung an={p.claudeMd || p.agentsMd} wort={p.claudeMd ? "CLAUDE.md" : p.agentsMd ? "AGENTS.md" : "Keine Regeln"} />
        {p.memory && (
          <button type="button" onClick={() => gehe("dateien", { pfad: `memory:${p.memory!.datei}` })}
            className="inline-flex h-6 items-center gap-1.5 rounded-full bg-violett/10 px-2.5 text-[12px] font-medium text-[#c7b8ff] hover:bg-violett/20">
            <Brain size={12} aria-hidden />Memory
          </button>
        )}
        {p.akte && (
          <a href={`https://outline.adogan.de/search?query=${encodeURIComponent(p.akte)}`} target="_blank" rel="noreferrer"
            className="inline-flex h-6 items-center gap-1.5 rounded-full bg-reihe-1/10 px-2.5 text-[12px] font-medium text-[#8fdcef] hover:bg-reihe-1/20">
            <BookOpen size={12} aria-hidden />Akte {p.akte}
          </a>
        )}
        {g?.repo && (
          <a href={g.repo} target="_blank" rel="noreferrer" title={g.repo}
            className="inline-flex h-6 items-center gap-1.5 rounded-full bg-white/5 px-2.5 text-[12px] font-medium text-text hover:bg-white/10">
            <ExternalLink size={12} aria-hidden />{new URL(g.repo).host === "github.com" ? "GitHub" : new URL(g.repo).host}
          </a>
        )}
      </div>

      <div className="mt-auto pt-5"><div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-linie pt-3">
        {p.archiviert ? (
          eintrag ? (
            <Aktion Icon={ArchiveRestore} wort={laeuft ? "Stelle wieder her …" : "Wiederherstellen"} haupt disabled={laeuft} onClick={() => void zurueck()} />
          ) : (
            <span className="inline-flex h-8 items-center gap-1.5 px-1 text-[13px] text-leise">
              <Archive size={14} aria-hidden />
              {!archivGeladen ? "Prüfe das Archiv …" : p.pfad.split(/[\\/]/).includes("_Archiv") ? "Liegt in _Archiv" : "Archiviert"}
            </span>
          )
        ) : (
          <>
            <Aktion Icon={Sparkles} wort="Claude starten" haupt onClick={() => void terminalStarten({ art: "chat", ordner: p.pfad })} />
            <Aktion Icon={SquareTerminal} wort="Terminal" onClick={() => void terminalStarten({ art: "powershell", ordner: p.pfad })} />
            <Aktion Icon={Archive} wort="Archivieren" onClick={() => archivieren("projekt", p.name)} aussen />
          </>
        )}
      </div></div>
    </li>
  );
}

function Kennung({ an, wort }: { an: boolean; wort: string }) {
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium ${an ? "bg-gut/10 text-gut" : "bg-white/5 text-still"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${an ? "bg-gut" : "bg-still"}`} aria-hidden />{wort}
    </span>
  );
}

function Aktion({ Icon, wort, haupt, aussen, onClick, disabled }: { Icon: typeof Sparkles; wort: string; haupt?: boolean; aussen?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors handy:h-10 disabled:opacity-50 ${aussen ? "ml-auto" : ""} ${haupt ? "bg-glut/10 text-glut hover:bg-glut/20" : "text-leise hover:bg-white/5 hover:text-text"}`}>
      <Icon size={14} aria-hidden />{wort}
    </button>
  );
}
