// Aktionsleiste für Mehrfachauswahl: schwebt unten im Bild über dem Inhalt.
// Per Portal an document.body, weil backdrop-filter (.glas) für position:fixed in Vorfahren einen Enthaltungsblock bildet.
// Während sie steht, rückt die Meldung nach oben (data-leiste am body, siehe Meldungen).
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Platzhalter am Ende der Seite, damit die Leiste nichts verdeckt */
export const LEISTE_PLATZ = <div className="h-28" aria-hidden />;

export function Aktionsleiste({ label, children }: { label: string; children: ReactNode }) {
  useEffect(() => {
    document.body.dataset.leiste = "";
    return () => { delete document.body.dataset.leiste; };
  }, []);
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 pl-[92px] handy:bottom-[calc(var(--leiste)+0.5rem)] handy:px-3 xl:pl-[264px]">
      <div role="region" aria-label={label}
        className="glas pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-[22px]! px-5 py-3 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.85)]">
        {children}
      </div>
    </div>,
    document.body,
  );
}
