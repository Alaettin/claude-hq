// Bilder in Nutzer-Nachrichten: Vorschaubilder mit Großansicht. Die Daten sind die eigenen des Nutzers und laufen
// bewusst nicht über DOMPurify (chat-text.ts); die Data-URL wird nur aus geprüften Typen gebildet.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, ImageOff, X } from "lucide-react";
import { CHAT_BILDTYPEN, type ChatBild } from "./chat-typen.ts";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Data-URL nur für erlaubte Typen und gültiges base64, sonst null */
export function bildUrl(b: ChatBild): string | null {
  if (!(CHAT_BILDTYPEN as readonly string[]).includes(b.typ) || !b.daten || !BASE64.test(b.daten)) return null;
  return `data:${b.typ};base64,${b.daten}`;
}

export function NutzerBilder({ bilder }: { bilder: ChatBild[] }) {
  const [offen, setOffen] = useState<number | null>(null);
  const knoepfe = useRef<(HTMLButtonElement | null)[]>([]);
  const schliessen = () => { const i = offen; setOffen(null); if (i !== null) knoepfe.current[i]?.focus(); };
  const aktuell = offen !== null ? bilder[offen] : undefined;
  const url = aktuell ? bildUrl(aktuell) : null;
  return (
    <>
      <ul className="mt-2 flex flex-wrap gap-2" aria-label="Angehängte Bilder">
        {bilder.map((b, i) => {
          const u = bildUrl(b);
          return (
            <li key={i}>
              {u ? (
                <button type="button" ref={(el) => { knoepfe.current[i] = el; }} onClick={() => setOffen(i)} aria-label={`Angehängtes Bild ${i + 1} vergrößern`}
                  className="block overflow-hidden rounded-[8px] border border-linie-stark hover:border-glut/60">
                  <img src={u} alt={`Angehängtes Bild ${i + 1}`} className="block max-h-[120px] max-w-[200px] object-cover" />
                </button>
              ) : (
                <span className="flex h-[60px] items-center gap-2 rounded-[8px] border border-dashed border-linie-stark px-3 text-[12.5px] text-still">
                  <ImageOff size={14} aria-hidden />Bild nicht darstellbar
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {aktuell && url && <Grossansicht url={url} n={(offen ?? 0) + 1} onZu={schliessen} />}
    </>
  );
}

/** Dialog per Portal an document.body (backdrop-filter in der Seite würde position:fixed einsperren). Esc schließt, der Fokus bleibt im Dialog. */
export function Grossansicht({ url, n, onZu, label, download }: { url: string; n: number; onZu: () => void; label?: string; download?: { href: string } }) {
  const text = label ?? `Angehängtes Bild ${n}`;
  const zu = useRef<HTMLButtonElement>(null);
  const zuRef = useRef(onZu);
  zuRef.current = onZu;
  useEffect(() => {
    zu.current?.focus();
    // Auf dem document in der Capture-Phase, solange der Dialog offen ist: Ein Klick auf das Bild legt den Fokus auf body,
    // eine Taste am Dialog käme dann nie an. stopPropagation hält Esc vom Chat fern, sonst stoppt es Claude.
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); zuRef.current(); }
      else if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); zu.current?.focus(); }
    };
    document.addEventListener("keydown", taste, true);
    return () => document.removeEventListener("keydown", taste, true);
  }, []);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={text} data-testid="bild-gross"
      onClick={onZu}
      className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-6">
      <img src={url} alt={text} onClick={(e) => { e.stopPropagation(); zu.current?.focus(); }} className="max-h-full max-w-full rounded-[8px] object-contain shadow-[0_20px_60px_-10px_rgb(0_0_0/0.9)]" />
      <button ref={zu} type="button" onClick={onZu} aria-label="Großansicht schließen (Esc)"
        className="absolute top-4 right-4 grid h-9 w-9 place-items-center rounded-full border border-linie-stark bg-[#0d1428] text-text hover:border-glut/60">
        <X size={16} aria-hidden />
      </button>
      {download && (
        <a href={download.href} download onClick={(e) => e.stopPropagation()} aria-label="Bild herunterladen"
          className="absolute top-4 right-16 grid h-9 w-9 place-items-center rounded-full border border-linie-stark bg-[#0d1428] text-text hover:border-glut/60">
          <Download size={16} aria-hidden />
        </a>
      )}
    </div>,
    document.body,
  );
}
