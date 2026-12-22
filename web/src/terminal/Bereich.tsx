// Ein Bereich der Terminal-Ansicht: eigene Tabzeile und das aktive Terminal darunter.
import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, ChevronDown, Hand, MessageCircleQuestion, MessageSquareText, Play, Plus, Sparkles, SquareTerminal, X } from "lucide-react";
import { Knopf } from "../design/bausteine.tsx";
import { FAMILIE } from "../team/modelle.tsx";
import { Chat } from "./Chat.tsx";
import { MODUS } from "./ChatEingabe.tsx";
import { Xterm } from "./Xterm.tsx";
import { ordnerName, wartetWort, type TerminalArt, type TerminalInfo } from "./typen.ts";

/** Modell und Modus eines Chat-Tabs als kleine Marke: Punkt in der Farbe des Modells, Wort in der Farbe des Modus */
function TabMarke({ t }: { t: TerminalInfo }) {
  if (t.art !== "chat" || !t.modell || !t.modus) return null;
  const m = MODUS[t.modus];
  return (
    <span data-testid="tab-marke" title={`Modell ${FAMILIE[t.modell].wort}, Modus ${m.wort}: ${m.folge}`}
      style={{ "--m": m.rgb } as React.CSSProperties}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[rgb(var(--m)/0.4)] bg-[rgb(var(--m)/0.1)] py-px pr-1.5 pl-1.5 text-[11px] leading-[1.35] @[720px]:pr-2">
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: FAMILIE[t.modell].farbe }} aria-hidden />
      {/* Schmaler Bereich: nur zwei Farbpunkte, die Worte bleiben für Screenreader und im title */}
      <span className="h-[7px] w-[7px] rounded-full @[720px]:hidden" style={{ background: m.farbe }} aria-hidden />
      <span className="sr-only text-leise @[720px]:not-sr-only">{FAMILIE[t.modell].wort}</span>
      <span className="sr-only @[720px]:not-sr-only" style={{ color: m.farbe }}>{t.modus === "acceptEdits" ? "Edits" : m.wort}</span>
      <span className="sr-only">, {m.folge}</span>
    </span>
  );
}

function TabSymbol({ art }: { art: TerminalArt }) {
  if (art === "chat") return <MessageSquareText size={14} className="shrink-0 text-glut" aria-label="Claude-Chat" />;
  if (art === "claude") return <Sparkles size={14} className="shrink-0 text-glut" aria-label="Claude im Terminal" />;
  return <SquareTerminal size={14} className="shrink-0" aria-label="PowerShell" />;
}

export const TAB_MIME = "application/x-hq-terminal-tab";

export interface BereichProps {
  /** Ersetzt die Tab-Zeile (Handy) */
  kopf?: React.ReactNode;
  tabs: TerminalInfo[];
  aktivId: string | null;
  /** Dieser Bereich hat den Fokus der Ansicht */
  istAktiv: boolean;
  geteilt: boolean;
  fokus: number;
  onWaehlen: (id: string) => void;
  onSchliessen: (id: string) => void;
  onUmbenennen: (id: string, titel: string) => void;
  onVerschieben: (id: string) => void;
  /** Darf ein Promise liefern: Solange es läuft, ist „Fortsetzen“ gesperrt */
  onFortsetzen: (id: string) => void | Promise<void>;
  onInfo: (info: TerminalInfo) => void;
  onEnde: (id: string, code: number | null) => void;
  onWeg: (id: string) => void;
  onBereichAktiv: () => void;
  onAblegen: (id: string) => void;
  /** Startet sofort einen neuen Chat */
  onNeu: () => void;
  /** Öffnet den Schnellstart (anderes Projekt, Terminal, PowerShell) */
  onMehr: () => void;
}

export function Bereich(p: BereichProps) {
  const [umbenennen, setUmbenennen] = useState<string | null>(null);
  const [ueber, setUeber] = useState(false);
  const [setztFort, setSetztFort] = useState(false);
  // Ref zusätzlich zum State: Zwei Klicks im selben Takt sehen den State noch nicht
  const fortLaeuft = useRef(false);
  const fortsetzen = async (id: string) => {
    if (fortLaeuft.current) return;
    fortLaeuft.current = true; setSetztFort(true);
    try { await p.onFortsetzen(id); } finally { fortLaeuft.current = false; setSetztFort(false); }
  };
  const aktiv = p.tabs.find((t) => t.id === p.aktivId) ?? null;

  const ablegbar = (e: React.DragEvent) => e.dataTransfer.types.includes(TAB_MIME);
  const dragProps = {
    onDragOver: (e: React.DragEvent) => { if (ablegbar(e)) { e.preventDefault(); setUeber(true); } },
    onDragLeave: () => setUeber(false),
    onDrop: (e: React.DragEvent) => {
      setUeber(false);
      const id = e.dataTransfer.getData(TAB_MIME);
      if (id) { e.preventDefault(); p.onAblegen(id); }
    },
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col" onPointerDownCapture={p.onBereichAktiv} onFocusCapture={p.onBereichAktiv}
      data-bereich-aktiv={p.istAktiv} {...dragProps}>
      {p.kopf ?? <div className="@container flex items-end gap-1 border-b border-linie px-3 pt-2.5" role="tablist" aria-label="Terminal-Tabs">
        <div className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
          {p.tabs.map((t) => {
            const an = t.id === p.aktivId;
            const warte = t.wartet ? wartetWort(t.wartet) : null;
            return (
              <div key={t.id} draggable={umbenennen !== t.id} data-wartet={warte ? t.wartet : undefined}
                onDragStart={(e) => { e.dataTransfer.setData(TAB_MIME, t.id); e.dataTransfer.effectAllowed = "move"; }}
                className={`group flex h-10 shrink-0 items-center gap-2 rounded-t-[12px] border border-b-0 pr-1 pl-3 text-[13px] ${
                  warte ? "border-warn/55 bg-warn/[0.09] text-text shadow-[0_-2px_16px_-4px_rgb(255_181_71/0.45)]"
                  : an ? "border-linie bg-[#080d1a] text-text" : "border-transparent text-leise hover:text-text"}`}>
                {umbenennen === t.id ? (
                  <span className="flex items-center gap-2">
                    <TabSymbol art={t.art} />
                    <Umbenennen start={t.titel} fertig={(neu) => { setUmbenennen(null); if (neu && neu !== t.titel) p.onUmbenennen(t.id, neu); }} />
                  </span>
                ) : (
                  <button type="button" role="tab" aria-selected={an} onClick={() => p.onWaehlen(t.id)}
                    onDoubleClick={() => setUmbenennen(t.id)} title={`${t.titel} in ${t.ordner}${warte ? `, wartet auf dich: ${warte.wort}` : ""}`} className="flex min-w-0 items-center gap-2">
                    <TabSymbol art={t.art} />
                    <span className="max-w-[160px] truncate">{t.titel}</span>
                    {warte && (
                      <span data-testid="tab-wartet" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warn/15 py-px pr-2 pl-1.5 text-[11px] leading-[1.35] font-medium text-warn">
                        {warte.frage ? <MessageCircleQuestion size={12} strokeWidth={2.2} aria-hidden /> : <Hand size={12} strokeWidth={2.2} aria-hidden />}
                        {warte.wort}
                      </span>
                    )}
                    <TabMarke t={t} />
                    {(t.frei || ordnerName(t.ordner).toLowerCase() !== t.titel.trim().toLowerCase()) && (
                      <span className="max-w-[90px] truncate text-[11px] text-leise">{t.frei ? "frei" : ordnerName(t.ordner)}</span>
                    )}
                    {warte ? (
                      <span role="img" aria-label={`wartet auf dich: ${warte.wort}`} className="puls relative h-2 w-2 shrink-0 rounded-full bg-warn text-warn" />
                    ) : (
                      <span role="img" aria-label={t.laeuft ? "läuft" : "beendet"} title={t.laeuft ? "läuft" : "beendet"}
                        className={`h-2 w-2 shrink-0 rounded-full ${t.laeuft ? "bg-gut shadow-[0_0_8px_var(--color-gut)]" : "bg-still"}`} />
                    )}
                  </button>
                )}
                <button type="button" onClick={() => p.onVerschieben(t.id)} title="In anderen Bereich" aria-label={`${t.titel} in anderen Bereich verschieben`}
                  className="grid h-6 w-6 place-items-center rounded-full text-still opacity-0 group-hover:opacity-100 hover:bg-white/10 hover:text-text focus-visible:opacity-100">
                  <ArrowRightLeft size={12} aria-hidden />
                </button>
                <button type="button" onClick={() => p.onSchliessen(t.id)} aria-label={`${t.titel} schließen`} title="Schließen (Strg+W)"
                  className="grid h-6 w-6 place-items-center rounded-full text-still hover:bg-white/10 hover:text-text">
                  <X size={13} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <div className="mb-1.5 flex shrink-0 items-center gap-0.5">
          <Knopf art="leise" klein onClick={p.onNeu} title="Neuer Chat (Strg+T)" aria-label="Neuer Chat (Strg+T)">
            <Plus size={14} aria-hidden /><span className="hidden @[640px]:inline">Neuer Chat</span>
            <kbd className="hidden rounded border border-linie px-1 text-[10px] text-still @[860px]:inline">Strg+T</kbd>
          </Knopf>
          <Knopf art="leise" klein onClick={p.onMehr} title="Anderes Projekt, Terminal oder PowerShell (Strg+K)"
            aria-label="Anderes Projekt, Terminal oder PowerShell (Strg+K)">
            <ChevronDown size={14} aria-hidden />
          </Knopf>
        </div>
      </div>}

      <div className={`min-h-0 flex-1 bg-[#080d1a] ${aktiv?.art === "chat" ? "" : "p-3 handy:p-1.5"}`} role="tabpanel">
        {aktiv?.art === "chat" ? (
          <Chat key={aktiv.id} id={aktiv.id} aktiv={p.istAktiv} fokus={p.fokus} laeuft={aktiv.laeuft}
            onInfo={p.onInfo} onEnde={(c) => p.onEnde(aktiv.id, c)} onWeg={() => p.onWeg(aktiv.id)} />
        ) : aktiv ? (
          <Xterm key={aktiv.id} id={aktiv.id} aktiv={p.istAktiv} fokus={p.fokus} laeuft={aktiv.laeuft}
            onInfo={p.onInfo} onEnde={(c) => p.onEnde(aktiv.id, c)} onWeg={() => p.onWeg(aktiv.id)} />
        ) : (
          <div className="grid h-full place-items-center px-6 text-center text-[14px] text-leise">
            <div>
              <p>Dieser Bereich ist leer.</p>
              <p className="mt-1 text-[13px] text-still handy:hidden">Neuer Chat mit Strg+T oder ziehe einen Tab hierher.</p>
            </div>
          </div>
        )}
      </div>

      {aktiv && !aktiv.laeuft && (
        <div className="flex items-center gap-3 border-t border-linie bg-[#0b1122] px-4 py-2 text-[13px]" role="status">
          <span className="h-2 w-2 rounded-full bg-still" aria-hidden />
          <span className="text-leise">Beendet{aktiv.code != null ? ` mit Code ${aktiv.code}` : ""}.</span>
          <Knopf art="rand" klein className="ml-auto" disabled={setztFort} aria-busy={setztFort} onClick={() => void fortsetzen(aktiv.id)}>
            <Play size={13} aria-hidden />Fortsetzen
          </Knopf>
        </div>
      )}

      {ueber && <div className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] border-2 border-dashed border-violett/70 bg-violett/10" aria-hidden />}
      {p.geteilt && p.istAktiv && <div className="pointer-events-none absolute inset-0 z-10 shadow-[inset_0_0_0_2px_var(--color-glut)]" aria-hidden data-testid="fokusrahmen" />}
    </div>
  );
}

function Umbenennen({ start, fertig }: { start: string; fertig: (titel: string) => void }) {
  const [wert, setWert] = useState(start);
  const ref = useRef<HTMLInputElement>(null);
  const erledigt = useRef(false);
  useEffect(() => { ref.current?.select(); }, []);
  const ende = (ok: boolean) => { if (erledigt.current) return; erledigt.current = true; fertig(ok ? wert.trim() : ""); };
  return (
    <input ref={ref} value={wert} onChange={(e) => setWert(e.target.value)} maxLength={80} aria-label="Neuer Titel" autoFocus
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") ende(true); else if (e.key === "Escape") ende(false); }}
      onBlur={() => ende(true)}
      className="h-6 w-[140px] rounded-md border border-glut/50 bg-[#0c1222] px-1.5 text-[13px] text-text outline-none" />
  );
}
