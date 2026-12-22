// Kopf des Chats am Handy: statt der Tab-Zeile ein Titel, der die Liste aller Tabs öffnet, dazu Team und neuer Chat.
import { useState } from "react";
import { ChevronDown, FolderOpen, MessageSquareText, Plus, Sparkles, SquareTerminal, Users, X } from "lucide-react";
import { Blatt } from "../design/blatt.tsx";
import { FAMILIE } from "../team/modelle.tsx";
import { ordnerName, wartetWort, type TerminalInfo } from "./typen.ts";

const ort = (t: TerminalInfo) => (t.frei ? "ohne Projekt" : ordnerName(t.ordner));
const zustand = (t: TerminalInfo) => (t.wartet ? wartetWort(t.wartet).wort : t.laeuft ? "läuft" : "beendet");

function Punkt({ t }: { t: TerminalInfo }) {
  return <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.wartet ? "bg-warn shadow-[0_0_8px_var(--color-warn)]" : t.laeuft ? "bg-gut" : "bg-still"}`} />;
}

export function HandyKopf({ tabs, aktiv, onWaehlen, onSchliessen, onNeu, onMehr, onTeam }: {
  tabs: TerminalInfo[]; aktiv: TerminalInfo | null; onWaehlen: (id: string) => void; onSchliessen: (id: string) => void;
  onNeu: () => void; onMehr: () => void; onTeam?: () => void;
}) {
  const [offen, setOffen] = useState(false);
  const andere = tabs.filter((t) => t.wartet && t.id !== aktiv?.id).length;
  // Wer wartet, steht oben; sonst bleibt die Reihenfolge der Tabs
  const sortiert = tabs.toSorted((a, b) => Number(!!b.wartet) - Number(!!a.wartet));
  const rund = "grid h-11 w-11 shrink-0 place-items-center rounded-full text-leise hover:bg-white/[0.06] hover:text-text";
  return (
    <div className="flex h-13 shrink-0 items-center gap-0.5 border-b border-linie bg-[#0b1122] pr-1 pl-2">
      <button type="button" onClick={() => setOffen(true)} aria-haspopup="dialog" aria-label={`Chat wechseln, offen: ${aktiv?.titel ?? "keiner"}${andere ? `, ${andere} warten auf dich` : ""}`}
        className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[12px] px-2 text-left">
        {aktiv && <Punkt t={aktiv} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] leading-tight font-medium text-text">{aktiv?.titel ?? "Kein Chat gewählt"}</span>
          {aktiv && <span className="block truncate text-[12px] leading-tight text-leise">{ort(aktiv)}, {zustand(aktiv)}</span>}
        </span>
        {andere > 0
          ? <span className="zahl shrink-0 rounded-full bg-warn/15 px-2 py-0.5 text-[12px] font-semibold text-warn">{andere} {andere === 1 ? "wartet" : "warten"}</span>
          : tabs.length > 1 && <span className="zahl shrink-0 rounded-full border border-linie px-2 py-0.5 text-[12px] text-leise">{tabs.length}</span>}
        <ChevronDown size={16} className="shrink-0 text-still" aria-hidden />
      </button>
      {onTeam && <button type="button" onClick={onTeam} aria-label="Team anzeigen" className={rund}><Users size={19} aria-hidden /></button>}
      <button type="button" onClick={onNeu} aria-label="Neuer Chat" className={rund}><Plus size={21} aria-hidden /></button>

      {offen && (
        <Blatt titel="Chats und Terminals" onZu={() => setOffen(false)}>
          <ul className="p-2">
            {sortiert.map((t) => {
              const Icon = t.art === "chat" ? MessageSquareText : t.art === "claude" ? Sparkles : SquareTerminal;
              return (
                <li key={t.id} className={`flex items-center rounded-[14px] ${t.wartet ? "bg-warn/[0.09]" : t.id === aktiv?.id ? "bg-glut/10" : ""}`}>
                  <button type="button" aria-current={t.id === aktiv?.id ? "true" : undefined} onClick={() => { setOffen(false); onWaehlen(t.id); }}
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                    <Icon size={18} className={`shrink-0 ${t.art === "powershell" ? "text-leise" : "text-glut"}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] text-text">{t.titel}</span>
                      <span className="block truncate text-[12.5px] text-leise">{ort(t)}{t.modell ? `, ${FAMILIE[t.modell].wort}` : ""}</span>
                    </span>
                    <span className={`flex shrink-0 items-center gap-2 text-[12.5px] ${t.wartet ? "font-medium text-warn" : "text-leise"}`}><Punkt t={t} />{zustand(t)}</span>
                  </button>
                  <button type="button" onClick={() => { setOffen(false); onSchliessen(t.id); }} aria-label={`${t.titel} schließen`} className={rund}><X size={17} aria-hidden /></button>
                </li>
              );
            })}
          </ul>
          <div className="grid gap-2 border-t border-linie px-4 pt-3">
            <button type="button" onClick={() => { setOffen(false); onMehr(); }} className="flex h-12 items-center justify-center gap-2 rounded-full border border-linie-stark text-[14px] text-text">
              <FolderOpen size={17} className="text-glut" aria-hidden />In einem Projekt starten
            </button>
          </div>
        </Blatt>
      )}
    </div>
  );
}
