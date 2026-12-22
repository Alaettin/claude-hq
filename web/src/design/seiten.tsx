// Seitenleiste unter langen Listen: Zurück, Seitenzahlen, Weiter und „21 bis 40 von 133“.
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { seite, seiteVon, seitenzahlen, type Seite } from "../seiten.ts";

export interface Blaettern<T> extends Seite<T> {
  gehe: (nr: number) => void;
  /** Blättert zur Seite des Eintrags mit diesem Index in der ganzen Liste */
  zeige: (index: number) => void;
}

/** Die Seite ist abgeleitet: ändert sich der Schlüssel (Filter, Suche, Sortierung), gilt wieder Seite 1. */
export function useSeiten<T>(liste: readonly T[], groesse: number, schluessel = ""): Blaettern<T> {
  const [z, setZ] = useState({ nr: 1, schluessel });
  // Beim Rendern nachziehen (kein Effekt): sonst käme die alte Seite zurück, sobald der Schlüssel wieder der frühere ist
  if (z.schluessel !== schluessel) setZ({ nr: 1, schluessel });
  const s = seite(liste, z.schluessel === schluessel ? z.nr : 1, groesse);
  const gehe = (nr: number) => setZ({ nr, schluessel });
  return { ...s, gehe, zeige: (index) => gehe(seiteVon(index, groesse)) };
}

const KNOPF = "grid h-8 min-w-8 handy:h-10 handy:min-w-10 place-items-center rounded-full px-2 text-[13px] transition-colors";

export function Seiten<T>({ s, label, className = "mt-4" }: { s: Blaettern<T>; label: string; className?: string }) {
  if (s.seiten <= 1) return null;
  return (
    <nav aria-label={label} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${className}`}>
      <span className="zahl text-[12.5px] text-leise">{s.von} bis {s.bis} von {s.gesamt}</span>
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          <button type="button" onClick={() => s.gehe(s.nr - 1)} disabled={s.nr === 1} aria-label="Vorherige Seite"
            className={`${KNOPF} text-leise hover:bg-white/[0.05] hover:text-text disabled:opacity-35 disabled:hover:bg-transparent`}>
            <ChevronLeft size={16} aria-hidden />
          </button>
        </li>
        {seitenzahlen(s.nr, s.seiten).map((n, i) => (
          <li key={n ?? `luecke-${i}`}>
            {n === null ? <span className="px-1 text-[13px] text-still" aria-hidden>…</span> : (
              <button type="button" onClick={() => s.gehe(n)} aria-label={`Seite ${n}`} aria-current={n === s.nr ? "page" : undefined}
                className={`${KNOPF} zahl ${n === s.nr ? "border border-glut/50 bg-glut/10 text-text" : "text-leise hover:bg-white/[0.05] hover:text-text"}`}>
                {n}
              </button>
            )}
          </li>
        ))}
        <li>
          <button type="button" onClick={() => s.gehe(s.nr + 1)} disabled={s.nr === s.seiten} aria-label="Nächste Seite"
            className={`${KNOPF} text-leise hover:bg-white/[0.05] hover:text-text disabled:opacity-35 disabled:hover:bg-transparent`}>
            <ChevronRight size={16} aria-hidden />
          </button>
        </li>
      </ul>
    </nav>
  );
}
