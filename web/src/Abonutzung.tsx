// Limits des Claude-Abos, klein unter der Version in der Seitenleiste.
import { RotateCw } from "lucide-react";
import { uhrzeit } from "./format.ts";
import { nutzungLaden, nutzungsFarbe, useNutzung, zurueckText } from "./nutzung.ts";

export function Abonutzung() {
  const { antwort, laedt } = useNutzung();
  const zeit = antwort?.zeit ?? null;
  const hinweis = !antwort ? "Wird abgefragt"
    : antwort.fehler ? (zeit === null ? "Nicht abrufbar" : `Stand ${uhrzeit(zeit)}, gerade nicht abrufbar`)
    : antwort.limits.length === 0 ? "Keine Limits gemeldet" : null;
  return (
    <section aria-label="Abo-Nutzung" className="mt-3">
      <div className="flex items-center justify-between">
        <span className="text-still">Abo-Nutzung</span>
        <button type="button" onClick={() => void nutzungLaden(true)} aria-label="Abo-Nutzung neu abfragen" aria-busy={laedt}
          title={zeit === null ? "Neu abfragen" : `Stand ${uhrzeit(zeit)} Uhr, neu abfragen`}
          className="-mr-1.5 grid h-6 w-6 place-items-center rounded-full text-still hover:bg-white/[0.05] hover:text-text">
          <RotateCw size={12} className={laedt ? "animate-spin" : ""} aria-hidden />
        </button>
      </div>
      <ul className="mt-1 space-y-2">
        {antwort?.limits.map((l) => {
          const farbe = nutzungsFarbe(l.prozent);
          const zurueck = zurueckText(l.zurueck);
          return (
            <li key={l.name}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-text">{l.name}</span>
                <span className="zahl shrink-0 text-text">{l.prozent} %</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden>
                <div className="h-full rounded-full" style={{ width: `${Math.min(l.prozent, 100)}%`, background: farbe }} />
              </div>
              {zurueck && <div className="mt-0.5 text-[11px] text-still">{zurueck}</div>}
            </li>
          );
        })}
      </ul>
      {hinweis && <p className="mt-1 text-[11px]" role="status">{hinweis}</p>}
    </section>
  );
}
