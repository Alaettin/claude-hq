import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Info } from "lucide-react";

export function Paneel({ titel, rechts, children, className = "", innen = "p-5 handy:p-4", id }: {
  titel?: ReactNode; rechts?: ReactNode; children: ReactNode; className?: string; innen?: string; id?: string;
}) {
  return (
    <section className={`glas flex min-w-0 flex-col ${className}`} aria-labelledby={titel && id ? id : undefined}>
      {(titel || rechts) && (
        <header className="flex items-center justify-between gap-4 px-5 pt-4 handy:flex-wrap handy:gap-x-4 handy:gap-y-1 handy:px-4">
          {titel && <h2 id={id} className="text-[15px] font-semibold text-text">{titel}</h2>}
          {rechts && <div className="flex items-center gap-2 text-[13px] text-leise">{rechts}</div>}
        </header>
      )}
      <div className={`min-h-0 flex-1 ${innen}`}>{children}</div>
    </section>
  );
}

export function Ansichtskopf({ titel, unter, rechts }: { titel: string; unter?: ReactNode; rechts?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-titel text-[30px] handy:text-[22px] leading-tight font-medium tracking-[-0.01em] text-text">{titel}</h1>
        {unter && <p className="mt-1.5 max-w-[80ch] text-[15px] handy:text-[14px] text-leise">{unter}</p>}
      </div>
      {rechts && <div className="flex items-center gap-2 handy:flex-wrap">{rechts}</div>}
    </div>
  );
}

type KnopfArt = "haupt" | "leise" | "rand";
const KNOPF: Record<KnopfArt, string> = {
  haupt:
    "bg-[linear-gradient(135deg,#5ee6ff,#9b7bff)] text-[#071021] font-semibold shadow-[0_0_24px_-6px_rgb(94_230_255/0.7)] hover:brightness-110",
  rand: "border border-linie-stark text-text hover:border-glut/60 hover:bg-glut/5",
  leise: "text-leise hover:text-text hover:bg-white/5",
};
export function Knopf({ art = "rand", klein, className = "", ...rest }: ComponentProps<"button"> & { art?: KnopfArt; klein?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap transition-[filter,background-color,border-color,color] disabled:cursor-not-allowed disabled:opacity-45 ${
        klein ? "h-8 px-3 text-[13px] handy:h-10" : "h-10 px-4 text-[14px] handy:h-11"
      } ${KNOPF[art]} ${className}`}
      {...rest}
    />
  );
}

export function Chip({ aktiv, children, ...rest }: ComponentProps<"button"> & { aktiv?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={aktiv}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors handy:h-10 ${
        aktiv ? "border-glut/50 bg-glut/10 text-text" : "border-linie text-leise hover:border-linie-stark hover:text-text"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Marke({ children, farbe = "var(--color-leise)" }: { children: ReactNode; farbe?: string }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-linie px-2.5 text-[12px] font-medium" style={{ color: farbe }}>
      {children}
    </span>
  );
}

// Kurze Meldung unten im Bild (Fehler und Hinweise), der Text ist Pflicht.
export function vorschau(text: string) {
  window.dispatchEvent(new CustomEvent("hq-meldung", { detail: text }));
}

export function Meldungen() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const zeige = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      clearTimeout(t);
      t = setTimeout(() => setText(null), 3200);
    };
    window.addEventListener("hq-meldung", zeige);
    return () => { window.removeEventListener("hq-meldung", zeige); clearTimeout(t); };
  }, []);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center in-data-[leiste]:bottom-28 handy:bottom-[calc(var(--leiste)+1rem)] handy:px-4" role="status" aria-live="polite">
      <AnimatePresence>
        {text && (
          <motion.div
            key={text}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="glas flex items-center gap-3 rounded-full! px-5 py-3 text-[14px]"
          >
            <Info size={16} className="text-warn" aria-hidden />
            {text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Leer({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-32 items-center justify-center px-6 text-center text-[14px] text-leise">{children}</div>;
}
