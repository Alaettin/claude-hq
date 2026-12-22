// Liste und Detail stehen am Desktop nebeneinander, am Handy untereinander: Ein Tipp in der Liste rollt dort zum Detail,
// „Zurück zur Liste“ an die alte Stelle. Am Desktop ändert sich nichts.
import type { ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { istHandy } from "../handy.ts";

const ID = "hq-detail";
let vorher = 0;

/** Nach der Auswahl aufrufen; wartet das Rendern des neuen Details ab */
export function zumDetail() {
  if (!istHandy()) return;
  vorher = window.scrollY;
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(ID)?.scrollIntoView({ block: "start" })));
}

export function DetailBereich({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div id={ID} className={`scroll-mt-14 ${className}`}>
      <button type="button" onClick={() => window.scrollTo({ top: vorher })}
        className="mb-2 hidden h-11 items-center gap-2 rounded-full px-3 text-[14px] text-glut handy:inline-flex"><ArrowUp size={16} aria-hidden />Zurück zur Liste</button>
      {children}
    </div>
  );
}
