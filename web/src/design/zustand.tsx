// Gemeinsame Zeichen für Zustand und Schwere: immer Farbe plus Symbol plus Wort, nie Farbe allein.
import { AlertOctagon, AlertTriangle, CheckCircle2, Info, CircleDot, Hand, MessageCircleQuestion, Loader, Moon } from "lucide-react";
import type { Schwere, Zustand } from "../daten.ts";

export const SCHWERE: Record<Schwere, { wort: string; farbe: string; Icon: typeof Info }> = {
  hoch: { wort: "Dringend", farbe: "var(--color-alarm)", Icon: AlertOctagon },
  mittel: { wort: "Wichtig", farbe: "var(--color-warn)", Icon: AlertTriangle },
  niedrig: { wort: "Feinschliff", farbe: "#a9b6dc", Icon: CircleDot },
  hinweis: { wort: "Hinweis", farbe: "var(--color-leise)", Icon: Info },
};
export const SCHWERE_REIHE: Schwere[] = ["hoch", "mittel", "niedrig", "hinweis"];

export function SchwereMarke({ schwere, klein }: { schwere: Schwere; klein?: boolean }) {
  const { wort, farbe, Icon } = SCHWERE[schwere];
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium" style={{ color: farbe }}>
      <Icon size={klein ? 14 : 15} strokeWidth={2.2} aria-hidden />
      {wort}
    </span>
  );
}

type Gruppe = "arbeitet" | "wartet" | "fertig" | "ruht";
const GRUPPE: Record<Zustand, Gruppe> = {
  liest: "arbeitet", schreibt: "arbeitet", fuehrtaus: "arbeitet", web: "arbeitet", werkzeug: "arbeitet",
  delegiert: "arbeitet", denkt: "arbeitet", fragt: "wartet", freigabe: "wartet", fertig: "fertig", ruht: "ruht",
};
const WORT: Record<Zustand, string> = {
  liest: "liest", schreibt: "schreibt", fuehrtaus: "führt aus", web: "im Web", werkzeug: "nutzt Werkzeug",
  delegiert: "delegiert", denkt: "denkt nach", fragt: "fragt dich", freigabe: "wartet auf Freigabe",
  fertig: "fertig", ruht: "ruht",
};
export const ZUSTAND_FARBE: Record<Gruppe, string> = {
  arbeitet: "var(--color-glut)", wartet: "var(--color-warn)", fertig: "var(--color-gut)", ruht: "var(--color-still)",
};
const ZUSTAND_ICON: Record<Gruppe, typeof Info> = { arbeitet: Loader, wartet: Hand, fertig: CheckCircle2, ruht: Moon };

export const zustandGruppe = (z: Zustand) => GRUPPE[z];
export const zustandWort = (z: Zustand) => WORT[z];

export function Pulspunkt({ zustand, groesse = 8 }: { zustand: Zustand; groesse?: number }) {
  const g = GRUPPE[zustand];
  return (
    <span
      className={`relative inline-block shrink-0 rounded-full ${g === "arbeitet" || g === "wartet" ? "puls" : ""}`}
      style={{ width: groesse, height: groesse, color: ZUSTAND_FARBE[g], background: ZUSTAND_FARBE[g] }}
      aria-hidden
    />
  );
}

export function ZustandMarke({ zustand }: { zustand: Zustand }) {
  const g = GRUPPE[zustand];
  const Icon = zustand === "fragt" ? MessageCircleQuestion : ZUSTAND_ICON[g];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium whitespace-nowrap" style={{ color: ZUSTAND_FARBE[g] }}>
      <Icon size={14} strokeWidth={2.2} aria-hidden className={g === "arbeitet" ? "animate-[kreisen_2.4s_linear_infinite]" : ""} />
      {WORT[zustand]}
    </span>
  );
}
