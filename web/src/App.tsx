import { Component, Suspense, lazy, useState, type ReactNode } from "react";
import { Activity, Archive, FolderTree, LayoutGrid, Radar, SquareTerminal, WandSparkles, Plug, Users, Settings, Library, Menu, RotateCw } from "lucide-react";
import { NichtAngemeldet, standNeuLaden, useStand } from "./daten.ts";
import { ANSICHTEN, useOrt, type Ansicht } from "./navigation.ts";
import { Meldungen } from "./design/bausteine.tsx";
import { Schnellstart } from "./Schnellstart.tsx";
import { Abonutzung } from "./Abonutzung.tsx";
import { MiniKnopf } from "./mini/Mini.tsx";
import { ArchivHost } from "./archivieren.tsx";
import { Pulspunkt, zustandGruppe, zustandWort } from "./design/zustand.tsx";
import { uhrzeit } from "./format.ts";
import { useHandy } from "./handy.ts";
import { Blatt } from "./design/blatt.tsx";
import { Kommandozentrum } from "./ansichten/Kommandozentrum.tsx";
import { Sitzungen } from "./ansichten/Sitzungen.tsx";
import { Optimieren } from "./ansichten/Optimieren.tsx";
import { Archiv } from "./ansichten/Archiv.tsx";
import { Projekte } from "./ansichten/Projekte.tsx";
import { Team } from "./ansichten/Team.tsx";
import { Dienste } from "./ansichten/Dienste.tsx";

// Monaco und xterm sind groß und werden erst geladen, wenn man die Ansicht öffnet.
const Dateien = lazy(() => import("./ansichten/Dateien.tsx").then((m) => ({ default: m.Dateien })));
const Einstellungen = lazy(() => import("./ansichten/Einstellungen.tsx").then((m) => ({ default: m.Einstellungen })));
const Skills = lazy(() => import("./ansichten/Skills.tsx").then((m) => ({ default: m.Skills })));
const Terminals = lazy(() => import("./ansichten/Terminals.tsx").then((m) => ({ default: m.Terminals })));

const MENUE: Record<Ansicht, { wort: string; Icon: typeof Radar }> = {
  zentrale: { wort: "Kommandozentrum", Icon: Radar },
  sitzungen: { wort: "Sitzungen", Icon: Activity },
  terminals: { wort: "Terminals", Icon: SquareTerminal },
  projekte: { wort: "Projekte", Icon: LayoutGrid },
  team: { wort: "Team", Icon: Users },
  skills: { wort: "Skills", Icon: Library },
  dienste: { wort: "Dienste", Icon: Plug },
  dateien: { wort: "Datei-Zentrale", Icon: FolderTree },
  archiv: { wort: "Archiv", Icon: Archive },
  optimieren: { wort: "Optimieren", Icon: WandSparkles },
  einstellungen: { wort: "Einstellungen", Icon: Settings },
};

// Seitenleiste in Gruppen; Einstellungen steht getrennt ganz unten
const GRUPPEN: { titel: string; ansichten: Ansicht[] }[] = [
  { titel: "Arbeiten", ansichten: ["zentrale", "sitzungen", "terminals", "projekte"] },
  { titel: "Claude einrichten", ansichten: ["team", "skills", "dienste"] },
  { titel: "Bestand", ansichten: ["dateien", "archiv", "optimieren"] },
];

// Leiste unten am Handy: das Tägliche, der Rest steht unter „Mehr“
const HANDY_LEISTE: { a: Ansicht; wort: string }[] = [
  { a: "terminals", wort: "Chats" }, { a: "sitzungen", wort: "Sitzungen" }, { a: "projekte", wort: "Projekte" },
];

function HandyLeiste({ ansicht, wartet, arbeitet, offen, version }: { ansicht: Ansicht; wartet: boolean; arbeitet: boolean; offen: number; version: string }) {
  const [mehr, setMehr] = useState(false);
  const vorn = HANDY_LEISTE.some((e) => e.a === ansicht);
  const knopf = (an: boolean) => `relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11.5px] ${an ? "text-glut" : "text-leise"}`;
  return (
    <>
      <nav aria-label="Bereiche" className="handy-leiste fixed inset-x-0 bottom-0 z-40 flex h-[var(--leiste)] border-t border-linie-stark bg-[#0b1122] pb-[env(safe-area-inset-bottom)]">
        {HANDY_LEISTE.map(({ a, wort }) => {
          const { Icon } = MENUE[a];
          return (
            <a key={a} href={`#/${a}`} aria-current={a === ansicht ? "page" : undefined} className={knopf(a === ansicht)}>
              <span className="relative"><Icon size={21} strokeWidth={a === ansicht ? 2.2 : 1.8} aria-hidden />
                {a === "terminals" && wartet && <span role="img" aria-label="Claude wartet auf dich" className="absolute -top-1 -right-1.5 h-2.5 w-2.5 rounded-full bg-warn" />}
                {a === "sitzungen" && arbeitet && <span role="img" aria-label="Claude arbeitet" className="absolute -top-1 -right-1.5 h-2.5 w-2.5 rounded-full bg-glut" />}
              </span>
              {wort}
            </a>
          );
        })}
        <button type="button" onClick={() => setMehr(true)} aria-haspopup="dialog" aria-expanded={mehr} className={knopf(!vorn)}><Menu size={21} aria-hidden />Mehr</button>
      </nav>
      {mehr && (
        <Blatt titel="Alle Bereiche" onZu={() => setMehr(false)}>
          <ul className="grid grid-cols-2 gap-2 p-3">
            {ANSICHTEN.filter((a) => !HANDY_LEISTE.some((e) => e.a === a)).map((a) => {
              const { wort, Icon } = MENUE[a];
              return (
                <li key={a}>
                  <a href={`#/${a}`} onClick={() => setMehr(false)} aria-current={a === ansicht ? "page" : undefined}
                    className={`flex h-13 items-center gap-3 rounded-[14px] border px-3.5 text-[14px] ${a === ansicht ? "border-glut/50 bg-glut/10 text-text" : "border-linie text-text"}`}>
                    <Icon size={18} className="shrink-0 text-glut" aria-hidden /><span className="truncate">{wort}</span>
                    {a === "optimieren" && offen > 0 && <span className="zahl ml-auto rounded-full bg-warn/15 px-1.5 text-[12px] font-semibold text-warn">{offen}</span>}
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="px-5 pb-2 text-[13px] text-leise"><div>Claude Code: <span className="text-text">{version}</span></div><Abonutzung /></div>
        </Blatt>
      )}
    </>
  );
}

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
  const handy = useHandy();
  const offen = stand.befunde.filter((b) => b.schwere === "hoch" || b.schwere === "mittel").length;
  const neueste = stand.claude[0];
  // Nur Hauptsitzungen zählen, Subagenten hängen an ihrer Elternsitzung
  const offene = stand.live.filter((l) => !l.eltern);
  const arbeitende = offene.filter((l) => l.arbeitet);
  const vorn = arbeitende[0] ?? offene[0];
  const version = neueste ? `Version ${neueste.version}` : "nicht gefunden";

  const eintrag = (a: Ansicht) => {
    const { wort, Icon } = MENUE[a];
    const an = a === ansicht;
    return (
      <a
        href={`#/${a}`}
        aria-current={an ? "page" : undefined}
        title={wort}
        className={`group relative flex h-10 items-center gap-3 rounded-[12px] px-3 text-[14px] transition-colors ${
          an ? "bg-[linear-gradient(90deg,rgb(94_230_255/0.14),rgb(155_123_255/0.06))] text-text" : "text-leise hover:bg-white/[0.04] hover:text-text"
        }`}
      >
        {an && <span className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-full bg-glut shadow-[0_0_12px_#5ee6ff]" />}
        <Icon size={19} strokeWidth={an ? 2.2 : 1.8} className={`shrink-0 ${an ? "text-glut" : ""}`} aria-hidden />
        <span className="hidden truncate xl:inline">{wort}</span>
        {a === "optimieren" && offen > 0 && (
          <span className="zahl absolute top-1.5 right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-warn/15 px-1.5 text-[11px] font-semibold text-warn xl:static xl:ml-auto">
            {offen}
          </span>
        )}
        {a === "sitzungen" && arbeitende.length > 0 && (
          <span className="absolute top-2 right-2 xl:static xl:ml-auto"><Pulspunkt zustand={arbeitende[0].zustand} groesse={7} /></span>
        )}
      </a>
    );
  };

  return (
    <div className="grid min-h-screen grid-cols-[76px_minmax(0,1fr)] handy:grid-cols-[minmax(0,1fr)] xl:grid-cols-[248px_minmax(0,1fr)]">
      {handy ? <HandyLeiste ansicht={ansicht} wartet={offene.some((l) => zustandGruppe(l.zustand) === "wartet")} arbeitet={arbeitende.length > 0} offen={offen} version={version} /> :
      <nav aria-label="Bereiche" className="sticky top-0 flex h-screen flex-col border-r border-linie bg-[#0b1122]/70 px-3 py-5 backdrop-blur-xl xl:px-4">
        <a href="#/zentrale" className="mb-6 flex shrink-0 items-center gap-3 px-2">
          <Zeichen />
          <span className="hidden font-titel text-[17px] font-medium tracking-[-0.01em] xl:inline">Claude HQ</span>
        </a>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          {GRUPPEN.map((g, i) => (
            <section key={g.titel} aria-labelledby={`nav-${i}`}>
              {/* Schmal steht eine Linie statt der Überschrift, der Name bleibt für Vorleser */}
              <h2 id={`nav-${i}`} className="mb-1.5 px-3 text-[11px] font-medium tracking-[0.08em] text-still uppercase max-xl:sr-only">{g.titel}</h2>
              {i > 0 && <div className="mx-3 mb-3 h-px bg-linie xl:hidden" aria-hidden />}
              <ul className="space-y-0.5">
                {g.ansichten.map((a) => <li key={a}>{eintrag(a)}</li>)}
              </ul>
            </section>
          ))}
        </div>

        <div className="mt-3 border-t border-linie pt-3">
          {eintrag("einstellungen")}
          <div className="mt-3 hidden px-3 text-[12px] text-leise xl:block">
            <div className="text-still">Claude Code</div>
            <div className="text-text" title={neueste?.pfad}>{version}</div>
            <Abonutzung />
          </div>
        </div>
      </nav>}

      <div className="raster min-w-0">
        {/* Am Handy hat der Chat seinen eigenen Kopf, dort zählt jede Zeile */}
        <header className={`sticky top-0 z-20 flex h-12 items-center gap-5 border-b border-linie bg-tiefsee/70 px-6 text-[13px] text-leise backdrop-blur-xl handy:gap-2 handy:pr-1 handy:pl-4 lg:px-10 ${ansicht === "terminals" ? "handy:hidden" : ""}`}>
          {vorn ? (
            <a href="#/sitzungen" className="flex min-w-0 items-center gap-2.5 hover:text-text">
              <Pulspunkt zustand={vorn.zustand} />
              <span className="shrink-0 text-text">
                {offene.length === 1 ? "1 Sitzung offen" : `${offene.length} Sitzungen offen`}
                {arbeitende.length > 0 && `, ${arbeitende.length} ${arbeitende.length === 1 ? "arbeitet" : "arbeiten"}`}
              </span>
              <span className="truncate handy:hidden">{vorn.titel}, {zustandWort(vorn.zustand)}</span>
            </a>
          ) : (
            <span>Keine Sitzung offen</span>
          )}
          <span className="ml-auto" />
          {!handy && <MiniKnopf />}
          <button type="button" onClick={() => void standNeuLaden().catch(() => {})} title="Bestand jetzt neu einlesen"
            className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 hover:bg-white/[0.05] hover:text-text handy:h-11">{handy ? <><RotateCw size={14} aria-hidden /><span className="sr-only">Neu einlesen, Stand</span>{uhrzeit(stand.erstellt)}</> : <>Stand {uhrzeit(stand.erstellt)} Uhr</>}</button>
        </header>
        {/* Terminals füllt die ganze Breite: Dort zählt jeder Pixel für den Verlauf, die anderen Ansichten bleiben gedeckelt */}
        <main id="hq-haupt" tabIndex={-1} className={`outline-none ${ansicht === "terminals" ? "w-full px-3 py-3 handy:p-0 lg:px-4" : "mx-auto w-full max-w-[1680px] px-6 py-8 handy:px-4 handy:pt-5 handy:pb-[calc(var(--leiste)+1.5rem)] lg:px-10"}`}>
          <Suspense fallback={<Laden />}>
            {ansicht === "zentrale" && <Kommandozentrum />}
            {ansicht === "sitzungen" && <Sitzungen />}
            {ansicht === "terminals" && <Terminals />}
            {ansicht === "team" && <Team />}
            {ansicht === "dateien" && <Dateien />}
            {ansicht === "archiv" && <Archiv />}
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
              <p className="mt-3 text-leise">Starte Claude HQ über start.bat. Am Handy ist die Anmeldung nach 30 Tagen abgelaufen und braucht einen neuen Anmeldelink vom PC. Der Anmeldelink steht auch in ~/.claude-hq/anmelden.txt.</p>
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
