// Kontextkern: was Claude bei jedem Start in den Kontext lädt, als Ring. Live-Sitzungen kreisen außen.
import { useState } from "react";
import { motion } from "motion/react";
import type { Live, Stand } from "../daten.ts";
import { zahl } from "../format.ts";
import { Pulspunkt, ZUSTAND_FARBE, zustandGruppe, zustandWort } from "./zustand.tsx";

export const RING_FARBEN = ["var(--color-reihe-1)", "var(--color-reihe-2)", "var(--color-reihe-3)", "var(--color-reihe-4)"];

const G = 440;
const M = G / 2;
const R = 148;
const BREITE = 24;
const BAHN = 196;
const LUECKE = 2; // Pixel Fläche zwischen den Segmenten

function bogen(r: number, von: number, bis: number) {
  const p = (w: number) => [M + r * Math.sin(w), M - r * Math.cos(w)];
  const [x1, y1] = p(von);
  const [x2, y2] = p(bis);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${bis - von > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

export function Kontextkern({ ringe, live, aktiv, setAktiv }: {
  ringe: Stand["kontext"]; live: Live[]; aktiv: number | null; setAktiv: (i: number | null) => void;
}) {
  const gesamt = ringe.reduce((s, r) => s + r.tokens, 0);
  const lueckeWinkel = LUECKE / R;
  let start = 0;
  const segmente = ringe.map((r, i) => {
    const anteil = gesamt ? r.tokens / gesamt : 0;
    const von = start;
    start += anteil * Math.PI * 2;
    return { ...r, i, von: von + lueckeWinkel / 2, bis: start - lueckeWinkel / 2, anteil };
  }).filter((s) => s.anteil > 0);

  const gezeigt = aktiv !== null ? ringe[aktiv] : null;
  const [ueberPunkt, setUeberPunkt] = useState<Live | null>(null);

  return (
    <div className="@container relative mx-auto aspect-square w-full max-w-[440px]">
      <svg viewBox={`0 0 ${G} ${G}`} className="block h-full w-full overflow-visible" role="img"
        aria-label={`Startkontext ${zahl(gesamt)} Tokens: ${ringe.map((r) => `${r.name} ${zahl(r.tokens)}`).join(", ")}`}>
        <defs>
          <radialGradient id="kern-glut" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#5ee6ff" stopOpacity="0.16" />
            <stop offset="55%" stopColor="#9b7bff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#0a0f1e" stopOpacity="0" />
          </radialGradient>
          <filter id="kern-schein" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="7" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        <circle cx={M} cy={M} r={BAHN + 20} fill="url(#kern-glut)" />

        {/* Messskala innen, bewusst leise */}
        {Array.from({ length: 72 }, (_, k) => {
          const w = (k / 72) * Math.PI * 2;
          const lang = k % 6 === 0;
          const r1 = R - BREITE / 2 - 12;
          const r2 = r1 - (lang ? 9 : 4);
          return (
            <line key={k} x1={M + r1 * Math.sin(w)} y1={M - r1 * Math.cos(w)} x2={M + r2 * Math.sin(w)} y2={M - r2 * Math.cos(w)}
              stroke="rgb(140 160 220)" strokeOpacity={lang ? 0.32 : 0.14} strokeWidth={1} />
          );
        })}

        {/* Spur */}
        <circle cx={M} cy={M} r={R} fill="none" stroke="rgb(140 160 220 / 0.07)" strokeWidth={BREITE} />

        {/* Segmente, zeichnen sich beim Laden einmal nacheinander ein */}
        <g filter="url(#kern-schein)">
          {segmente.map((s, k) => {
            const gedimmt = aktiv !== null && aktiv !== s.i;
            return (
              <motion.path
                key={s.name}
                d={bogen(R, s.von, s.bis)}
                fill="none"
                stroke={RING_FARBEN[s.i]}
                strokeWidth={aktiv === s.i ? BREITE + 6 : BREITE}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1, opacity: gedimmt ? 0.32 : 1 }}
                transition={{ pathLength: { duration: 0.9, delay: 0.25 + k * 0.32, ease: [0.22, 1, 0.36, 1] }, opacity: { duration: 0.2 } }}
                className="cursor-pointer"
                onPointerEnter={() => setAktiv(s.i)}
                onPointerLeave={() => setAktiv(null)}
              />
            );
          })}
        </g>

        {/* Umlaufbahn der Live-Sitzungen */}
        <circle cx={M} cy={M} r={BAHN} fill="none" stroke="rgb(140 160 220 / 0.16)" strokeDasharray="2 7" />
        <g style={{ transformOrigin: `${M}px ${M}px`, animation: "kreisen 90s linear infinite" }}>
          {live.map((l, k) => {
            const w = (k / Math.max(live.length, 1)) * Math.PI * 2 - Math.PI / 5;
            const farbe = ZUSTAND_FARBE[zustandGruppe(l.zustand)];
            const x = M + BAHN * Math.sin(w);
            const y = M - BAHN * Math.cos(w);
            return (
              <g key={l.id} onPointerEnter={() => setUeberPunkt(l)} onPointerLeave={() => setUeberPunkt(null)} className="cursor-default">
                <circle cx={x} cy={y} r={16} fill="transparent" />
                <circle cx={x} cy={y} r={11} fill={farbe} opacity={0.18}>
                  <animate attributeName="r" values="7;15;7" dur="2.2s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.35;0;0.35" dur="2.2s" repeatCount="indefinite" />
                </circle>
                <circle cx={x} cy={y} r={6} fill={farbe} stroke="#0a0f1e" strokeWidth={2} />
              </g>
            );
          })}
        </g>
      </svg>

      {/* Mitte: Gesamtzahl oder das gewählte Segment */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <motion.div key={gezeigt?.name ?? "gesamt"} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18 }}>
          <div className="text-[clamp(11px,3cqw,13px)] text-leise">{gezeigt ? gezeigt.name : "Bei jedem Start geladen"}</div>
          <div className="zahl font-titel text-[clamp(26px,10cqw,46px)] leading-none font-medium tracking-[-0.02em] text-text"
            style={{ textShadow: "0 0 32px rgb(94 230 255 / 0.35)" }}>
            {zahl(gezeigt ? gezeigt.tokens : gesamt)}
          </div>
          <div className="mt-1.5 text-[clamp(11px,3cqw,13px)] text-leise">
            {gezeigt ? `${gesamt ? Math.round((gezeigt.tokens / gesamt) * 100) : 0} % des Startkontexts` : "Tokens, geschätzt"}
          </div>
        </motion.div>
      </div>

      {ueberPunkt && (
        <div className="glas pointer-events-none absolute top-3 left-1/2 w-max max-w-[300px] -translate-x-1/2 rounded-[12px]! px-3.5 py-2.5 text-[13px]">
          <div className="flex items-center gap-2 font-medium text-text"><Pulspunkt zustand={ueberPunkt.zustand} />{ueberPunkt.titel}</div>
          <div className="mt-0.5 text-leise">{zustandWort(ueberPunkt.zustand)}{ueberPunkt.ziel ? `: ${ueberPunkt.ziel}` : ""}</div>
        </div>
      )}
    </div>
  );
}
