// Segment-Schalter als radiogroup: eine Wahl aus wenigen Optionen, immer alle sichtbar.
// Pfeiltasten bewegen den Fokus (Tab landet nur auf einer Option), Leertaste oder Enter wählen, damit Pfeilen nichts speichert.
import { useRef, type ReactNode } from "react";
import { FAMILIE } from "../team/modelle.tsx";
import { CHAT_MODELLE, type ChatModell } from "../terminal/chat-typen.ts";

export interface SegmentOption<T extends string> { wert: T; wort: ReactNode; farbe?: string; titel?: string }

export function Segment<T extends string>({ label, optionen, wert, onWahl, gesperrt, beschaeftigt, beschreibung, klein }: {
  label: string; optionen: readonly SegmentOption<T>[]; wert: T | null; onWahl: (w: T) => void;
  gesperrt?: boolean; beschaeftigt?: boolean; beschreibung?: string; klein?: boolean;
}) {
  const knoepfe = useRef<(HTMLButtonElement | null)[]>([]);
  const start = Math.max(0, optionen.findIndex((o) => o.wert === wert));
  const taste = (e: React.KeyboardEvent, i: number) => {
    const n = optionen.length;
    const ziel = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n
      : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (ziel < 0) return;
    e.preventDefault();
    knoepfe.current[ziel]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={gesperrt || undefined} aria-busy={beschaeftigt || undefined} aria-describedby={beschreibung}
      className={`inline-flex shrink-0 handy:max-w-full handy:shrink handy:overflow-x-auto rounded-full border border-linie-stark bg-black/20 p-0.5 ${gesperrt ? "opacity-55" : ""}`}>
      {optionen.map((o, i) => {
        const an = o.wert === wert;
        return (
          <button key={o.wert} ref={(el) => { knoepfe.current[i] = el; }} type="button" role="radio" aria-checked={an}
            aria-disabled={gesperrt || undefined} tabIndex={i === start ? 0 : -1} title={o.titel}
            onKeyDown={(e) => taste(e, i)}
            onClick={() => { if (!gesperrt && !beschaeftigt && !an) onWahl(o.wert); }}
            className={`inline-flex items-center gap-1.5 rounded-full whitespace-nowrap transition-colors ${klein ? "h-7 px-3 text-[12.5px] handy:h-9" : "h-8 px-3.5 text-[13px] handy:h-9 handy:px-2.5"} ${gesperrt ? "cursor-not-allowed" : "cursor-pointer"} ${
              an ? "bg-glut/15 text-text shadow-[inset_0_0_0_1px_rgb(94_230_255/0.45)]" : "text-leise hover:text-text"}`}>
            {o.farbe && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: o.farbe }} aria-hidden />}
            {o.wort}
          </button>
        );
      })}
    </div>
  );
}

const MODELL_OPTIONEN: SegmentOption<ChatModell>[] = CHAT_MODELLE.map((m) => ({
  wert: m, wort: FAMILIE[m].wort, farbe: FAMILIE[m].farbe, titel: FAMILIE[m].wofuer,
}));

/** Modellwahl mit denselben Farben und Namen wie im Chat */
export function ModellWahl(p: { label: string; wert: ChatModell | null; onWahl: (m: ChatModell) => void; gesperrt?: boolean; beschaeftigt?: boolean; klein?: boolean }) {
  return <Segment<ChatModell> {...p} optionen={MODELL_OPTIONEN} />;
}
