import { useLayoutEffect, useRef, useState } from "react";
import type { Stand } from "../daten.ts";
import { summe } from "../daten.ts";
import { kurz, tagLang, zahl } from "../format.ts";

function useBreite<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [breite, setBreite] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBreite(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, breite] as const;
}

// Runde Achsenschritte: 1, 2, 5 × 10^n
function schritt(max: number, ziel = 3) {
  const roh = max / ziel;
  const p = 10 ** Math.floor(Math.log10(roh || 1));
  return [1, 2, 5, 10].map((f) => f * p).find((s) => s >= roh) ?? p * 10;
}

const TEILE = [
  ["cacheLesen", "aus dem Cache gelesen"],
  ["cacheSchreiben", "in den Cache geschrieben"],
  ["ein", "neu eingegeben"],
  ["aus", "von Claude geschrieben"],
] as const;

// Tokens je Tag, eine Reihe: Säulen ab Grundlinie, Tooltip beim Überfahren, keine Legende.
export function Tagesbalken({ tage }: { tage: Stand["tage"] }) {
  const [ref, breite] = useBreite<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 220, OBEN = 12, UNTEN = 28, LINKS = 64;
  const werte = tage.map((t) => summe(t.tokens));
  const s = schritt(Math.max(...werte, 1));
  const max = Math.ceil(Math.max(...werte, 1) / s) * s;
  const innen = Math.max(breite - LINKS, 0);
  const spalte = innen / tage.length;
  const balken = Math.max(Math.min(spalte - 2, 22), 2);
  const y = (v: number) => OBEN + (H - OBEN - UNTEN) * (1 - v / max);
  const linien = Array.from({ length: Math.round(max / s) + 1 }, (_, k) => k * s);
  const h = hover !== null ? tage[hover] : null;

  return (
    <div ref={ref} className="relative w-full" onPointerLeave={() => setHover(null)}>
      {breite > 0 && (
        <svg width={breite} height={H} className="block" aria-hidden>
          {linien.map((v) => (
            <g key={v}>
              <line x1={LINKS} x2={breite} y1={y(v)} y2={y(v)} stroke="rgb(140 160 220)" strokeOpacity={v === 0 ? 0.3 : 0.09} />
              <text x={LINKS - 10} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--color-leise)" className="zahl">{kurz(v)}</text>
            </g>
          ))}
          {tage.map((t, i) => {
            const v = werte[i];
            const x = LINKS + i * spalte + (spalte - balken) / 2;
            const top = y(v);
            const hoehe = y(0) - top;
            const r = Math.min(4, balken / 2, hoehe);
            const an = hover === i;
            return (
              <g key={t.tag}>
                {hoehe > 0.5 && (
                  <path
                    d={`M ${x} ${y(0)} V ${top + r} Q ${x} ${top} ${x + r} ${top} H ${x + balken - r} Q ${x + balken} ${top} ${x + balken} ${top + r} V ${y(0)} Z`}
                    fill={an ? "var(--color-glut)" : "var(--color-reihe-1)"}
                    style={{ filter: an ? "drop-shadow(0 0 10px rgb(94 230 255 / 0.6))" : undefined, transition: "fill .12s" }}
                  />
                )}
                {(i % 7 === (tage.length - 1) % 7) && (
                  <text x={i === tage.length - 1 ? x + balken : x + balken / 2} y={H - 8} textAnchor={i === tage.length - 1 ? "end" : "middle"} fontSize={12} fill="var(--color-leise)">
                    {new Date(`${t.tag}T12:00:00`).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}
                  </text>
                )}
                <rect x={LINKS + i * spalte} y={OBEN} width={spalte} height={H - OBEN - UNTEN} fill="transparent" onPointerEnter={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
      )}
      {h && hover !== null && (
        <div
          className="glas pointer-events-none absolute z-10 w-[250px] rounded-[12px]! px-3.5 py-3 text-[13px]"
          // Neben die Säule, zur Mitte hin, damit nichts über den Rand oder die Knöpfe ragt
          style={{ left: LINKS + hover * spalte + (hover > tage.length / 2 ? -258 : spalte + 8), top: 4 }}
        >
          <div className="font-medium text-text">{tagLang(h.tag)}</div>
          <div className="zahl mt-0.5 font-titel text-[20px] text-text">{zahl(werte[hover])}<span className="ml-1.5 font-sans text-[13px] text-leise">Tokens</span></div>
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-leise">
            {TEILE.map(([k, wort]) => (
              <div key={k} className="contents"><dt>{wort}</dt><dd className="zahl text-right text-text">{kurz(h.tokens[k])}</dd></div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export function TagesTabelle({ tage }: { tage: Stand["tage"] }) {
  return (
    <div className="max-h-[240px] overflow-auto">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-flaeche text-left text-leise">
          <tr><th className="py-1.5 font-medium">Tag</th>{TEILE.map(([k, w]) => <th key={k} className="py-1.5 text-right font-medium">{w}</th>)}<th className="py-1.5 text-right font-medium">Summe</th></tr>
        </thead>
        <tbody>
          {[...tage].reverse().map((t) => (
            <tr key={t.tag} className="border-t border-linie">
              <td className="py-1.5">{tagLang(t.tag)}</td>
              {TEILE.map(([k]) => <td key={k} className="zahl py-1.5 text-right">{zahl(t.tokens[k])}</td>)}
              <td className="zahl py-1.5 text-right font-medium">{zahl(summe(t.tokens))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Waagerechte Balken, eine Reihe, Werte direkt am Ende
export function Rangbalken({ eintraege, farbe = "var(--color-reihe-2)", format = zahl }: {
  eintraege: [string, number][]; farbe?: string; format?: (n: number) => string;
}) {
  const max = Math.max(...eintraege.map((e) => e[1]), 1);
  return (
    <ul className="space-y-[7px]">
      {eintraege.map(([name, wert]) => (
        <li key={name} className="group grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_3.5rem] items-center gap-3 text-[13px]" title={`${name}: ${zahl(wert)}`}>
          <span className="truncate text-leise group-hover:text-text">{name}</span>
          <span className="h-[10px] rounded-r-[4px] rounded-l-[2px] transition-[filter] group-hover:brightness-125"
            style={{ width: `${Math.max((wert / max) * 100, 1.5)}%`, background: farbe }} />
          <span className="zahl text-right text-text">{format(wert)}</span>
        </li>
      ))}
    </ul>
  );
}

// Füllstand gegen eine Grenze mit Warnmarke
export function Fuellstand({ wort, wert, grenze, warnAb, text }: { wort: string; wert: number; grenze: number; warnAb: number; text: string }) {
  const anteil = wert / grenze;
  const farbe = anteil > 1 ? "var(--color-alarm)" : anteil > warnAb ? "var(--color-warn)" : "var(--color-reihe-2)";
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-[13px]">
        <span className="text-leise">{wort}</span>
        <span className="zahl text-text">{text}</span>
      </div>
      <div className="relative h-2 rounded-full bg-white/6">
        <div className="h-full rounded-full" style={{ width: `${Math.min(anteil, 1) * 100}%`, background: farbe, boxShadow: `0 0 12px ${farbe}` }} />
        <div className="absolute -top-1 h-4 w-px bg-warn/70" style={{ left: `${warnAb * 100}%` }} title={`Warnung ab ${Math.round(warnAb * 100)} %`} />
      </div>
    </div>
  );
}
