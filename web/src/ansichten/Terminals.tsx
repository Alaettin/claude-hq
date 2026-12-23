// Terminals: echte Shells (Claude und PowerShell) aus dem HQ-Server, bis zu zwei Bereiche nebeneinander oder untereinander.
// Die Tab-Liste kommt immer vom Server; im Browser (localStorage) steht nur die Aufteilung.
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, MessageSquareText, PanelRightClose, Plus, Sparkles, Users, X } from "lucide-react";
import { api, useStand } from "../daten.ts";
import { Knopf, vorschau } from "../design/bausteine.tsx";
import { useHandy } from "../handy.ts";
import { Blatt } from "../design/blatt.tsx";
import { useOrt } from "../navigation.ts";
import { schnellstartOeffnen, terminalStarten } from "../Schnellstart.tsx";
import { TeamLeiste } from "../team/TeamLeiste.tsx";
import { Bereich } from "../terminal/Bereich.tsx";
import { HandyKopf } from "../terminal/HandyKopf.tsx";
import * as diktat from "../terminal/diktat.ts";
import * as entwurf from "../terminal/entwurf.ts";
import {
  abgleichen, aktiverTab, entfernen, laden as layoutLaden, richtungWechseln, seiteAktivieren, speichern as layoutSpeichern,
  tabAktivieren, tabWechseln, teilen, teilerSetzen, TEILER_MAX, TEILER_MIN, verschieben, type Layout, type Seite,
} from "../terminal/layout.ts";
import { istClaude, ordnerName, type TerminalInfo } from "../terminal/typen.ts";

const TEAM_SCHLUESSEL = "hq-terminal-team-offen";

const KUERZEL: [string, string][] = [
  ["Strg+K", "Schnellstart öffnen (überall im HQ)"],
  ["Strg+T oder Alt+T", "Neuer Chat im aktiven Bereich (im Ordner des aktiven Tabs, sonst ohne Projekt)"],
  ["Strg+W oder Alt+W", "Aktiven Tab schließen"],
  ["Strg+Tab, Strg+Umschalt+Tab", "Tab im aktiven Bereich wechseln (Alt+Bild auf/ab als Ausweich)"],
  ["Strg+\\ oder Alt+S", "Ansicht teilen oder Teilung aufheben"],
  ["Strg+Umschalt+\\ oder Alt+Umschalt+S", "Teilung zwischen nebeneinander und untereinander wechseln"],
  ["Enter (im Chat)", "Nachricht senden, auch während Claude arbeitet (wirkt sofort); bei offener Freigabe und leerem Feld: erlauben"],
  ["Umschalt+Enter (im Chat)", "Neue Zeile im Eingabefeld"],
  ["Umschalt+Tab (im Chat)", "Modus wechseln: Nachfragen, Edits annehmen, Auto, Planen"],
  ["Esc (im Chat)", "Freigabe ablehnen, sonst die laufende Antwort stoppen"],
  ["Strg+C (im Terminal)", "Kopiert bei Auswahl, sonst geht es an die Shell"],
  ["Strg+V (im Terminal)", "Fügt aus der Zwischenablage ein"],
  ["Doppelklick auf Tabtitel", "Tab umbenennen"],
  ["?", "Diese Hilfe ein- oder ausblenden"],
];

export function Terminals() {
  const stand = useStand();
  const { param } = useOrt();
  const wunsch = param.get("tab");

  const [liste, setListe] = useState<TerminalInfo[]>([]);
  const [geladen, setGeladen] = useState(false);
  const [layout, setLayout] = useState<Layout>(layoutLaden);
  const [fokus, setFokus] = useState(0);
  const [teamOffen, setTeamOffen] = useState(() => localStorage.getItem(TEAM_SCHLUESSEL) !== "0");
  const handy = useHandy();
  // Am Handy ist das Team ein Blatt über dem Chat und beim Öffnen immer zu
  const [teamBlatt, setTeamBlatt] = useState(false);
  const [frage, setFrage] = useState<string | null>(null);
  const [hilfe, setHilfe] = useState(false);
  const behaelter = useRef<HTMLDivElement>(null);

  const ctx = useRef({ liste, layout });
  ctx.current = { liste, layout };

  useEffect(() => layoutSpeichern(layout), [layout]);
  useEffect(() => { try { localStorage.setItem(TEAM_SCHLUESSEL, teamOffen ? "1" : "0"); } catch { /* egal */ } }, [teamOffen]);

  const laden = useCallback(async () => {
    const l = await api<TerminalInfo[]>("/api/terminals");
    setListe(l);
    entwurf.aufraeumen(l.map((i) => i.id));
    setLayout((x) => abgleichen(x, l.map((i) => i.id)));
    setGeladen(true);
    return l;
  }, []);

  // Beim Öffnen und wenn der Schnellstart einen neuen Tab per #/terminals?tab=<id> meldet
  useEffect(() => {
    let weg = false;
    laden().then((l) => {
      if (weg || !wunsch || !l.some((i) => i.id === wunsch)) return;
      setLayout((x) => tabAktivieren(x, wunsch));
      setFokus((f) => f + 1);
    }).catch((e) => vorschau((e as Error).message));
    return () => { weg = true; };
  }, [laden, wunsch]);

  useEffect(() => {
    const sichtbar = () => { if (document.visibilityState === "visible") void laden().catch(() => {}); };
    document.addEventListener("visibilitychange", sichtbar);
    return () => document.removeEventListener("visibilitychange", sichtbar);
  }, [laden]);

  const info = useCallback((i: TerminalInfo) => setListe((l) => l.map((t) => (t.id === i.id ? i : t))), []);

  // Änderungen an allen Tabs, auch ohne offene Verbindung (wartet auf dich, beendet, Titel)
  useEffect(() => {
    const q = new EventSource("/api/terminals/ereignisse");
    q.addEventListener("info", (e) => {
      try { info(JSON.parse((e as MessageEvent).data) as TerminalInfo); } catch { /* kaputte Meldung ignorieren */ }
    });
    return () => q.close();
  }, [info]);
  const ende = useCallback((id: string, code: number | null) =>
    setListe((l) => l.map((t) => (t.id === id ? { ...t, laeuft: false, code, ende: Date.now() } : t))), []);
  const verschwunden = useCallback((id: string) => {
    setListe((l) => l.filter((t) => t.id !== id));
    // Zuerst das Diktat: sein Text legte den Entwurf sonst wieder an
    diktat.verwerfen(id);
    entwurf.entfernen(id);
    setLayout((x) => entfernen(x, id));
  }, []);

  const loeschen = useCallback(async (id: string) => {
    try { await api(`/api/terminals/${id}`, { method: "DELETE" }); }
    catch (e) { if ((e as { status?: number }).status !== 404) { vorschau((e as Error).message); return; } }
    verschwunden(id);
    setFokus((f) => f + 1);
  }, [verschwunden]);

  const schliessen = useCallback((id: string) => {
    const t = ctx.current.liste.find((x) => x.id === id);
    if (t?.laeuft) setFrage(id); else void loeschen(id);
  }, [loeschen]);

  const fortsetzen = async (id: string) => {
    try {
      info(await api<TerminalInfo>(`/api/terminals/${id}/fortsetzen`, { method: "POST" }));
      setFokus((f) => f + 1);
    } catch (e) { vorschau((e as Error).message); }
  };

  const umbenennen = async (id: string, titel: string) => {
    try { info(await api<TerminalInfo>(`/api/terminals/${id}`, { method: "PATCH", json: { titel } })); }
    catch (e) { vorschau((e as Error).message); }
  };

  // Neuer Chat in Seite s: im Ordner des dort aktiven Tabs, ohne offenen Tab im freien Ordner.
  // Ref gegen Doppelstarts (gehaltene Taste, Doppelklick), solange die Anfrage läuft.
  const neuLaeuft = useRef(false);
  const neuIn = async (s: Seite) => {
    if (neuLaeuft.current) return;
    neuLaeuft.current = true;
    try {
      const { liste: l, layout: lay } = ctx.current;
      const aktiv = l.find((t) => t.id === lay.aktivTab[s]);
      setLayout((x) => seiteAktivieren(x, s));
      await (aktiv && !aktiv.frei ? terminalStarten({ art: "chat", ordner: aktiv.ordner }) : terminalStarten({ art: "chat", frei: true }));
    } finally { neuLaeuft.current = false; }
  };

  // Tastenkürzel nur in dieser Ansicht, im Capture-Modus, damit xterm und Chrome sie nicht vorher bekommen
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-label="Schnellstart"], [role="alertdialog"]')) return;
      const k = e.key.toLowerCase();
      const strg = e.ctrlKey && !e.metaKey, alt = e.altKey && !e.ctrlKey && !e.metaKey;
      const ziel = e.target as HTMLElement | null;
      const tippt = !!ziel && (ziel.tagName === "INPUT" || ziel.tagName === "TEXTAREA" || ziel.isContentEditable);
      const backslash = e.key === "\\" || e.key === "|" || e.code === "Backslash";
      let getan = true;
      if ((strg && !e.altKey && !e.shiftKey && k === "t") || (alt && !e.shiftKey && k === "t")) { if (!e.repeat) void neuIn(ctx.current.layout.aktiv); }
      else if ((strg && !e.altKey && !e.shiftKey && k === "w") || (alt && !e.shiftKey && k === "w")) {
        const id = aktiverTab(ctx.current.layout);
        if (id) schliessen(id);
      }
      else if (strg && !e.altKey && e.key === "Tab") setLayout((x) => tabWechseln(x, e.shiftKey ? -1 : 1));
      else if (alt && (e.key === "PageDown" || e.key === "PageUp")) setLayout((x) => tabWechseln(x, e.key === "PageDown" ? 1 : -1));
      else if (strg && backslash) setLayout((x) => (e.shiftKey ? (x.geteilt ? richtungWechseln(x) : x) : teilen(x)));
      else if (alt && k === "s") setLayout((x) => (e.shiftKey ? (x.geteilt ? richtungWechseln(x) : x) : teilen(x)));
      else if (e.key === "?" && !tippt && !strg && !e.altKey) setHilfe((h) => !h);
      else if (e.key === "Escape" && hilfe) setHilfe(false);
      else getan = false;
      if (getan) { e.preventDefault(); e.stopPropagation(); setFokus((f) => f + 1); }
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [schliessen, hilfe]);

  const quer = layout.richtung === "quer";
  // Am Handy steht immer nur ein Bereich da, seine Liste zeigt die Tabs beider Bereiche
  const geteilt = layout.geteilt && !handy;
  const seiten: Seite[] = handy ? [layout.aktiv] : geteilt ? [0, 1] : [0];
  const tabsVon = (s: Seite) => layout.bereiche[s].map((id) => liste.find((t) => t.id === id)).filter((t): t is TerminalInfo => !!t);
  const aktivInfo = liste.find((t) => t.id === aktiverTab(layout)) ?? null;
  const team = !!aktivInfo && istClaude(aktivInfo.art);
  const letzte = stand.projekte.toSorted((a, b) => (b.geaendert ?? 0) - (a.geaendert ?? 0)).slice(0, 3);

  const ziehen = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !behaelter.current) return;
    const r = behaelter.current.getBoundingClientRect();
    const p = quer ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100;
    setLayout((x) => teilerSetzen(x, p));
  };
  const teilerTaste = (e: React.KeyboardEvent) => {
    const minus = quer ? "ArrowLeft" : "ArrowUp", plus = quer ? "ArrowRight" : "ArrowDown";
    if (e.key !== minus && e.key !== plus) return;
    e.preventDefault();
    const schritt = e.shiftKey ? 10 : 5;
    setLayout((x) => teilerSetzen(x, x.teiler + (e.key === plus ? schritt : -schritt)));
  };

  return (
    <>
      {/* Schmale Titelzeile: Die Höhe gehört dem Verlauf. Kopfzeile 3rem + Polster 2 x 0,75rem + diese Zeile 1,875rem */}
      <h1 className="mb-1.5 flex h-6 items-center handy:sr-only font-titel text-[14px] font-medium text-leise" title="Alles läuft im HQ-Server weiter, auch wenn du die Seite neu lädst">Terminals</h1>
      <div className="flex h-[calc(100dvh-6.375rem)] min-h-[480px] gap-3 handy:h-[calc(var(--hoehe,100dvh)-var(--leiste))] handy:min-h-0">
        <section className="glas relative flex min-w-0 flex-1 flex-col overflow-hidden handy:rounded-none! handy:border-0! handy:shadow-none!" aria-label="Terminal">
          {geladen && liste.length === 0 ? (
            <div className="grid min-h-0 flex-1 place-items-center bg-[#080d1a] px-6">
              <div className="max-w-[460px] text-center">
                <Sparkles size={28} className="mx-auto text-glut" aria-hidden />
                <h2 className="mt-4 font-titel text-[20px] text-text">Noch kein Terminal offen</h2>
                <p className="mt-2 text-[14px] text-leise">Starte einen Claude-Chat, mit oder ohne Projekt.{!handy && " Claude im Terminal und PowerShell gibt es im Schnellstart, mit Strg+K von überall im HQ."}</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Knopf art="haupt" onClick={() => void neuIn(layout.aktiv)}><Plus size={16} aria-hidden />Neuer Chat</Knopf>
                  <Knopf onClick={schnellstartOeffnen}>In einem Projekt starten</Knopf>
                </div>
                {letzte.length > 0 && (
                  <div className="mt-6">
                    <p className="text-[12px] text-still">Zuletzt bearbeitet</p>
                    <div className="mt-2 flex flex-wrap justify-center gap-2">
                      {letzte.map((p) => (
                        <Knopf key={p.pfad} klein onClick={() => void terminalStarten({ art: "chat", ordner: p.pfad })}>
                          <MessageSquareText size={13} className="text-glut" aria-hidden />{p.name}
                        </Knopf>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div ref={behaelter} className={`flex min-h-0 flex-1 ${quer ? "flex-row" : "flex-col"}`}>
              {seiten.map((s) => (
                <div key={s} className="contents">
                  {s === 1 && (
                    <div role="separator" tabIndex={0} aria-label="Teiler zwischen den Bereichen" aria-orientation={quer ? "vertical" : "horizontal"}
                      aria-valuenow={Math.round(layout.teiler)} aria-valuemin={TEILER_MIN} aria-valuemax={TEILER_MAX}
                      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={ziehen} onKeyDown={teilerTaste}
                      className={`shrink-0 touch-none bg-linie transition-colors hover:bg-glut/50 focus-visible:bg-glut ${quer ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize"}`} />
                  )}
                  <div className="flex min-h-0 min-w-0" style={{ flex: geteilt ? (s === 0 ? `0 0 calc(${layout.teiler}% - 3px)` : "1 1 0") : "1 1 0" }}>
                    <Bereich
                      kopf={handy ? <HandyKopf tabs={liste} aktiv={aktivInfo} onSchliessen={schliessen} onNeu={() => void neuIn(s)} onMehr={schnellstartOeffnen}
                        onWaehlen={(id) => setLayout((x) => tabAktivieren(x, id))} onTeam={team ? () => setTeamBlatt(true) : undefined} /> : undefined}
                      tabs={tabsVon(s)} aktivId={layout.aktivTab[s]} istAktiv={layout.aktiv === s} geteilt={geteilt} fokus={fokus}
                      onWaehlen={(id) => { setLayout((x) => tabAktivieren(x, id)); setFokus((f) => f + 1); }}
                      onSchliessen={schliessen} onUmbenennen={umbenennen}
                      onVerschieben={(id) => setLayout((x) => verschieben(x, id, s === 0 ? 1 : 0))}
                      onFortsetzen={fortsetzen} onInfo={info} onEnde={ende} onWeg={verschwunden}
                      onBereichAktiv={() => setLayout((x) => seiteAktivieren(x, s))}
                      onAblegen={(id) => setLayout((x) => verschieben(x, id, s))}
                      onNeu={() => void neuIn(s)} onMehr={() => { setLayout((x) => seiteAktivieren(x, s)); schnellstartOeffnen(); }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <footer className="relative flex items-center gap-4 handy:hidden border-t border-linie bg-[#0b1122] px-4 py-1.5 text-[12px] text-leise">
            <span><kbd className="text-text">Strg+T</kbd> neuer Chat</span>
            <span><kbd className="text-text">Strg+K</kbd> Schnellstart</span>
            <span className="hidden md:inline"><kbd className="text-text">Strg+\</kbd> teilen</span>
            <span className="hidden md:inline"><kbd className="text-text">Strg+W</kbd> schließen</span>
            {layout.geteilt && <span className="hidden lg:inline">Teiler mit Pfeiltasten verschieben</span>}
            <button type="button" onClick={() => setHilfe((h) => !h)} aria-expanded={hilfe} aria-controls="kuerzel-hilfe"
              className="ml-auto flex items-center gap-1.5 rounded-full px-2 py-0.5 hover:bg-white/[0.06] hover:text-text">
              <Keyboard size={13} aria-hidden />Kürzel<kbd className="text-still">?</kbd>
            </button>
            {hilfe && (
              <div id="kuerzel-hilfe" role="region" aria-label="Tastenkürzel" className="glas absolute right-3 bottom-full z-30 mb-2 w-[460px] max-w-[calc(100%-1.5rem)] p-4 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.8)]">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-text">Tastenkürzel</h3>
                  <button type="button" onClick={() => setHilfe(false)} aria-label="Hilfe schließen" className="grid h-6 w-6 place-items-center rounded-full hover:bg-white/10"><X size={13} aria-hidden /></button>
                </div>
                <dl className="space-y-1.5 text-[12px]">
                  {KUERZEL.map(([k, w]) => (
                    <div key={k} className="grid grid-cols-[170px_minmax(0,1fr)] gap-3"><dt className="text-text">{k}</dt><dd>{w}</dd></div>
                  ))}
                </dl>
                <p className="mt-3 text-[11px] text-still">Chrome fängt Strg+T und Strg+W im normalen Tab manchmal selbst ab: dann gelten die Alt-Kürzel.</p>
              </div>
            )}
          </footer>
        </section>

        {team && aktivInfo && !handy && (teamOffen ? (
          <aside className="glas flex w-[300px] shrink-0 flex-col overflow-hidden min-[1900px]:w-[380px] min-[2600px]:w-[460px]" aria-labelledby="team-titel">
            <header className="flex items-center justify-between gap-3 border-b border-linie px-4 py-3">
              <h2 id="team-titel" className="text-[15px] font-semibold text-text">Team</h2>
              <button type="button" onClick={() => setTeamOffen(false)} aria-label="Team-Leiste einklappen" title="Einklappen"
                className="grid h-7 w-7 place-items-center rounded-full text-leise hover:bg-white/10 hover:text-text"><PanelRightClose size={15} aria-hidden /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <TeamLeiste sitzung={aktivInfo.sitzung} ordner={aktivInfo.ordner} tab={aktivInfo.art === "chat" ? aktivInfo.id : undefined} />
            </div>
          </aside>
        ) : (
          <button type="button" onClick={() => setTeamOffen(true)} aria-label="Team-Leiste aufklappen" title="Team"
            className="glas flex w-11 shrink-0 flex-col items-center gap-3 py-4 text-leise hover:text-text">
            <Users size={17} aria-hidden />
            <span className="text-[12px] [writing-mode:vertical-rl]">Team</span>
          </button>
        ))}
      </div>

      {handy && teamBlatt && team && aktivInfo && (
        <Blatt titel="Team" onZu={() => setTeamBlatt(false)}>
          <TeamLeiste sitzung={aktivInfo.sitzung} ordner={aktivInfo.ordner} tab={aktivInfo.art === "chat" ? aktivInfo.id : undefined} />
        </Blatt>
      )}

      {frage && <SchliessenFrage info={liste.find((t) => t.id === frage)} abbrechen={() => { setFrage(null); setFokus((f) => f + 1); }}
        bestaetigen={() => { const id = frage; setFrage(null); void loeschen(id); }} />}
    </>
  );
}

function SchliessenFrage({ info, abbrechen, bestaetigen }: { info?: TerminalInfo; abbrechen: () => void; bestaetigen: () => void }) {
  const abbruch = useRef<HTMLButtonElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => { abbruch.current?.focus(); }, []);
  if (!info) return null;
  const taste = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); abbrechen(); }
    else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === abbruch.current ? ok.current : abbruch.current)?.focus(); }
  };
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-[#04070f]/70 px-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) abbrechen(); }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="frage-titel" aria-describedby="frage-text" onKeyDown={taste} className="glas w-full max-w-[420px] p-6">
        <h2 id="frage-titel" className="font-titel text-[18px] text-text">Terminal beenden?</h2>
        <p id="frage-text" className="mt-2 text-[14px] text-leise">
          In „{info.titel}“ ({ordnerName(info.ordner)}) läuft noch ein Prozess. Beim Schließen wird er beendet.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Knopf ref={abbruch} onClick={abbrechen}>Abbrechen</Knopf>
          <Knopf ref={ok} art="haupt" onClick={bestaetigen}>Beenden und schließen</Knopf>
        </div>
      </div>
    </div>
  );
}
