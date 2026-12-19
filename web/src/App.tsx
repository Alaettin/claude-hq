import { Component, Suspense, lazy, useEffect, type ReactNode } from "react";
import { Activity, FolderTree, LayoutGrid, Radar, SquareTerminal, WandSparkles, Plug, Users, Settings, Library } from "lucide-react";
import { NichtAngemeldet, standNeuLaden, useStand } from "./daten.ts";
import { ANSICHTEN, useOrt, type Ansicht } from "./navigation.ts";
import { Meldungen } from "./design/bausteine.tsx";
import { Schnellstart } from "./Schnellstart.tsx";
import { ArchivHost } from "./archivieren.tsx";
import { Pulspunkt, zustandWort } from "./design/zustand.tsx";
import { uhrzeit } from "./format.ts";
import { Kommandozentrum } from "./ansichten/Kommandozentrum.tsx";
import { Sitzungen } from "./ansichten/Sitzungen.tsx";
import { Optimieren } from "./ansichten/Optimieren.tsx";
import { Projekte } from "./ansichten/Projekte.tsx";
import { Team } from "./ansichten/Team.tsx";
import { Dienste } from "./ansichten/Dienste.tsx";
import { diensteLaden, useDienste } from "./dienste.ts";

// Monaco und xterm sind groß und werden erst geladen, wenn man die Ansicht öffnet.
const Dateien = lazy(() => import("./ansichten/Dateien.tsx").then((m) => ({ default: m.Dateien })));
const Einstellungen = lazy(() => import("./ansichten/Einstellungen.tsx").then((m) => ({ default: m.Einstellungen })));
const Skills = lazy(() => import("./ansichten/Skills.tsx").then((m) => ({ default: m.Skills })));
const Terminals = lazy(() => import("./ansichten/Terminals.tsx").then((m) => ({ default: m.Terminals })));

const MENUE: Record<Ansicht, { wort: string; Icon: typeof Radar }> = {
  zentrale: { wort: "Kommandozentrum", Icon: Radar },
  sitzungen: { wort: "Sitzungen", Icon: Activity },
  terminals: { wort: "Terminals", Icon: SquareTerminal },
  team: { wort: "Team", Icon: Users },
  dateien: { wort: "Datei-Zentrale", Icon: FolderTree },
  optimieren: { wort: "Optimieren", Icon: WandSparkles },
  skills: { wort: "Skills", Icon: Library },
  projekte: { wort: "Projekte", Icon: LayoutGrid },
  dienste: { wort: "Dienste", Icon: Plug },
  einstellungen: { wort: "Einstellungen", Icon: Settings },
};

export function App() {
  return (
    <Fehlerfang>
      <Suspense fallback={<Laden />}>
        <Rahmen />
      </Suspense>
      <Meldungen />
      <ArchivHost />
      <Schnellstart />
    </Fehlerfang>
  );
}

function Zeichen() {
  return (
    <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
      <circle cx="16" cy="16" r="12" fill="none" stroke="#5ee6ff" strokeWidth="3" strokeDasharray="52 6 14 4" style={{ filter: "drop-shadow(0 0 6px rgb(94 230 255 / .7))" }} />
      <circle cx="16" cy="16" r="5" fill="#9b7bff" />
    </svg>
  );
}

function Rahmen() {
  const stand = useStand();
  const { ansicht } = useOrt();
  const offen = stand.befunde.filter((b) => b.schwere === "hoch" || b.schwere === "mittel").length;
  const neueste = stand.claude[0];
  // Zahl der claude.ai-Konnektoren für die Navigation: ein Abruf ohne Statuslauf, Fehler bleiben still
  const diensteDaten = useDienste();
  useEffect(() => { if (!diensteDaten) diensteLaden().catch(() => {}); }, [diensteDaten]);
  const konnektoren = diensteDaten?.dienste.filter((d) => d.quelle === "claude.ai").length ?? 0;

  return (
    <div className="grid min-h-screen grid-cols-[76px_minmax(0,1fr)] xl:grid-cols-[248px_minmax(0,1fr)]">
      <nav aria-label="Bereiche" className="sticky top-0 flex h-screen flex-col border-r border-linie bg-[#0b1122]/70 px-3 py-5 backdrop-blur-xl xl:px-4">
        <a href="#/zentrale" className="mb-8 flex items-center gap-3 px-2">
          <Zeichen />
          <span className="hidden font-titel text-[17px] font-medium tracking-[-0.01em] xl:inline">Claude HQ</span>
        </a>
        <ul className="space-y-1">
          {ANSICHTEN.map((a) => {
            const { wort, Icon } = MENUE[a];
            const an = a === ansicht;
            return (
              <li key={a}>
                <a
                  href={`#/${a}`}
                  aria-current={an ? "page" : undefined}
                  title={wort}
                  className={`group relative flex h-11 items-center gap-3 rounded-[12px] px-3 text-[14px] transition-colors ${
                    an ? "bg-[linear-gradient(90deg,rgb(94_230_255/0.14),rgb(155_123_255/0.06))] text-text" : "text-leise hover:bg-white/[0.04] hover:text-text"
                  }`}
                >
                  {an && <span className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-full bg-glut shadow-[0_0_12px_#5ee6ff]" />}
                  <Icon size={19} strokeWidth={an ? 2.2 : 1.8} className={an ? "text-glut" : ""} aria-hidden />
                  <span className="hidden xl:inline">{wort}</span>
                  {a === "optimieren" && offen > 0 && (
                    <span className="zahl absolute top-1.5 right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-warn/15 px-1.5 text-[11px] font-semibold text-warn xl:static xl:ml-auto">
                      {offen}
                    </span>
                  )}
                  {a === "sitzungen" && stand.live.length > 0 && (
                    <span className="absolute top-2 right-2 xl:static xl:ml-auto"><Pulspunkt zustand={stand.live[0].zustand} groesse={7} /></span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>

        <div className="mt-auto hidden space-y-3 px-2 text-[12px] text-leise xl:block">
          <div>
            <div className="text-still">Claude Code</div>
            <div className="text-text" title={neueste?.pfad}>{neueste ? `Version ${neueste.version}` : "nicht gefunden"}</div>
          </div>
          <div>
            <a href="#/dienste" className="text-still hover:text-text">Verbundene Dienste</a>
            {stand.mcp.map((m) => (
              <div key={m.name} className="flex items-center gap-1.5 text-text" title={m.ziel}><Plug size={12} className="text-leise" aria-hidden />{m.name}</div>
            ))}
            {konnektoren > 0 && <a href="#/dienste" className="mt-0.5 block text-leise hover:text-text">und {konnektoren} aus claude.ai</a>}
          </div>
        </div>
      </nav>

      <div className="raster min-w-0">
        <header className="sticky top-0 z-20 flex h-12 items-center gap-5 border-b border-linie bg-tiefsee/70 px-6 text-[13px] text-leise backdrop-blur-xl lg:px-10">
          {stand.live.length > 0 ? (
            <a href="#/sitzungen" className="flex min-w-0 items-center gap-2.5 hover:text-text">
              <Pulspunkt zustand={stand.live[0].zustand} />
              <span className="text-text">{stand.live.length === 1 ? "1 Sitzung aktiv" : `${stand.live.length} Sitzungen aktiv`}</span>
              <span className="truncate">{stand.live[0].titel}, {zustandWort(stand.live[0].zustand)}</span>
            </a>
          ) : (
            <span>Keine Sitzung aktiv</span>
          )}
          <button type="button" onClick={() => void standNeuLaden().catch(() => {})} title="Bestand jetzt neu einlesen"
            className="ml-auto shrink-0 rounded-full px-2.5 py-0.5 hover:bg-white/[0.05] hover:text-text">Stand {uhrzeit(stand.erstellt)} Uhr</button>
        </header>
        {/* Terminals füllt die ganze Breite: Dort zählt jeder Pixel für den Verlauf, die anderen Ansichten bleiben gedeckelt */}
        <main id="hq-haupt" tabIndex={-1} className={`outline-none ${ansicht === "terminals" ? "w-full px-3 py-3 lg:px-4" : "mx-auto w-full max-w-[1680px] px-6 py-8 lg:px-10"}`}>
          <Suspense fallback={<Laden />}>
            {ansicht === "zentrale" && <Kommandozentrum />}
            {ansicht === "sitzungen" && <Sitzungen />}
            {ansicht === "terminals" && <Terminals />}
            {ansicht === "team" && <Team />}
            {ansicht === "dateien" && <Dateien />}
            {ansicht === "optimieren" && <Optimieren />}
            {ansicht === "skills" && <Skills />}
            {ansicht === "projekte" && <Projekte />}
            {ansicht === "dienste" && <Dienste />}
            {ansicht === "einstellungen" && <Einstellungen />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function Laden() {
  return (
    <div className="grid min-h-[50vh] place-items-center text-[14px] text-leise">
      <div className="flex items-center gap-3">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-glut border-t-transparent" aria-hidden />
        Lade den Bestand
      </div>
    </div>
  );
}

class Fehlerfang extends Component<{ children: ReactNode }, { fehler: Error | null }> {
  state = { fehler: null as Error | null };
  static getDerivedStateFromError(fehler: Error) { return { fehler }; }
  render() {
    if (!this.state.fehler) return this.props.children;
    return (
      <div className="grid min-h-screen place-items-center p-8">
        <div className="glas max-w-lg p-8">
          {this.state.fehler instanceof NichtAngemeldet ? (
            <>
              <h1 className="font-titel text-[22px]">Claude HQ ist gesperrt</h1>
              <p className="mt-3 text-leise">Starte Claude HQ über start.bat. Der Anmeldelink steht auch in ~/.claude-hq/anmelden.txt.</p>
            </>
          ) : (
            <>
              <h1 className="font-titel text-[22px]">Claude HQ konnte nicht laden</h1>
              <p className="mt-3 text-leise">{this.state.fehler.message}</p>
            </>
          )}
          <button type="button" className="mt-6 text-glut underline" onClick={() => location.reload()}>Neu laden</button>
        </div>
      </div>
    );
  }
}
