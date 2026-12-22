// Blatt für das Handy: schiebt sich von unten über die Seite. Tippen daneben, das X, Esc und die Zurück-Taste schließen es.
// Per Portal an document.body, weil backdrop-filter in Vorfahren position:fixed einsperrt.
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export function Blatt({ titel, onZu, children, rechts }: { titel: string; onZu: () => void; children: ReactNode; rechts?: ReactNode }) {
  const kasten = useRef<HTMLDivElement>(null);
  const zu = useRef(onZu);
  useEffect(() => { zu.current = onZu; });
  useEffect(() => {
    const davor = document.activeElement as HTMLElement | null;
    kasten.current?.focus();
    const taste = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); zu.current(); } };
    // Ein Wechsel der Ansicht (auch über die Zurück-Taste) schließt das Blatt
    const weg = () => zu.current();
    window.addEventListener("keydown", taste, true);
    window.addEventListener("hashchange", weg);
    return () => {
      window.removeEventListener("keydown", taste, true);
      window.removeEventListener("hashchange", weg);
      if (davor?.tagName !== "TEXTAREA" && davor?.tagName !== "INPUT") davor?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[58] flex items-end bg-[#04070f]/70" onClick={(e) => { if (e.target === e.currentTarget) onZu(); }}>
      <div ref={kasten} role="dialog" aria-modal="true" aria-label={titel} tabIndex={-1}
        className="flex max-h-[85dvh] w-full flex-col rounded-t-[22px] border-t border-linie-stark bg-[#0f1628] shadow-[0_-20px_60px_-20px_rgb(0_0_0/0.9)] outline-none">
        <header className="flex shrink-0 items-center gap-2 border-b border-linie py-2 pr-2 pl-5">
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-text">{titel}</h2>
          {rechts}
          <button type="button" onClick={onZu} aria-label="Schließen" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-leise hover:text-text"><X size={20} aria-hidden /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
