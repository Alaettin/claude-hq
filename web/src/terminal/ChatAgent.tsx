// Subagenten im Verlauf: Ein Agent-Aufruf ist eine ruhige Karte (Rolle, Modell, Titel, Schritte, Zustand).
// Aufklappen zeigt Auftrag, Schritte und Ergebnis. Die Schritte selbst laufen nicht mehr durch den Verlauf.
import { createContext, memo, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { uhrzeit } from "../format.ts";
import { FAMILIE, FAMILIEN, type Familie } from "../team/modelle.tsx";
import type { ChatEintrag, WerkzeugEintrag } from "./chat-typen.ts";
import { agentBericht, agentInfo, gleicheKnoten, istHandback, istAgentAufruf, laufenderSchritt, zaehleSchritte, type Knoten } from "./chat-zustand.ts";
import { markdown, werkzeugZiel } from "./chat-text.ts";
import { EintragAnsicht, Zeile } from "./ChatEintraege.tsx";

/**
 * Sprung aus der Team-Leiste: n zählt jeden Klick (auch auf dieselbe Karte), ziel ist die Karte,
 * weg die Karten darüber, die dafür aufklappen müssen.
 */
export interface Sprung { n: number; ziel: string | null; weg: ReadonlySet<string> }
export const SprungKontext = createContext<Sprung>({ n: 0, ziel: null, weg: new Set() });

const familieVon = (modell: string): Familie => FAMILIEN.find((f) => modell.toLowerCase().includes(f)) ?? "andere";

/** Zeit je Zeile nur, wenn sie sich zur Zeile davor ändert */
function mitZeit(knoten: Knoten[]) {
  let letzte = "";
  return knoten.map((k) => {
    const z = uhrzeit(k.e.zeit);
    const zeigen = z !== letzte;
    letzte = z;
    return { k, zeit: zeigen ? z : null };
  });
}

interface Props {
  k: Knoten;
  zeit: string | null;
  /** tool_use-IDs mit offener Freigabe: Der Schritt zeigt den Inhalt dann nicht doppelt */
  wartend: ReadonlySet<string>;
}

export const AgentKarte = memo(function AgentKarte({ k, zeit, wartend }: Props) {
  // Der Aufrufer reicht nur Agent-Aufrufe herein (istAgentAufruf)
  const e = k.e as WerkzeugEintrag;
  const info = agentInfo(e);
  const [offen, setOffen] = useState(false);
  const [markiert, setMarkiert] = useState(false);
  const sprung = useContext(SprungKontext);
  const kopf = useRef<HTMLButtonElement>(null);
  const kopfId = useId();
  const rumpfId = useId();

  // Klick in der Team-Leiste: aufklappen, hinscrollen, kurz hervorheben. Der Zustand bleibt sonst beim Nutzer.
  useEffect(() => {
    if (!sprung.n) return;
    const ziel = sprung.ziel === e.id;
    if (!ziel && !sprung.weg.has(e.id)) return;
    setOffen(true);
    if (!ziel) return;
    const leise = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bild = requestAnimationFrame(() => {
      kopf.current?.scrollIntoView({ block: "start", behavior: leise ? "auto" : "smooth" });
      kopf.current?.focus({ preventScroll: true });
    });
    setMarkiert(true);
    const aus = setTimeout(() => setMarkiert(false), 1800);
    return () => { cancelAnimationFrame(bild); clearTimeout(aus); };
  }, [sprung, e.id]);

  const schritte = zaehleSchritte(k.kinder);
  const laeuft = !e.fertig;
  const aktuell = laeuft ? laufenderSchritt(k.kinder) : null;
  const zustand = e.fehler ? { wort: "Fehler", farbe: "text-alarm", punkt: "fehler" as const }
    : laeuft && k.fragt > 0 ? { wort: "wartet auf dich", farbe: "text-warn", punkt: "laeuft" as const }
    : laeuft ? { wort: "läuft", farbe: "text-glut", punkt: "laeuft" as const }
    : { wort: "fertig", farbe: "text-leise", punkt: "leise" as const };
  const fam = info.modell ? familieVon(info.modell) : null;
  // Das tool_result des Agent-Aufrufs verweist nur auf den Bericht, der steht im letzten Schritt (SubagentHandback)
  const bericht = agentBericht(k.kinder);
  const ergebnis = bericht ?? e.ergebnis?.trim() ?? "";
  const zeilen = useMemo(() => (offen ? mitZeit(k.kinder.filter((s) => !istHandback(s.e))) : []), [offen, k.kinder]);
  const html = useMemo(() => (offen && ergebnis ? markdown(ergebnis) : ""), [offen, ergebnis]);

  return (
    <Zeile punkt={zustand.punkt} zeit={zeit} tief={!!e.eltern}>
      <div data-agent={e.id}
        className={`overflow-hidden rounded-[12px] border bg-[#0d1428]/85 shadow-[inset_3px_0_0_rgb(155_123_255/0.6)] transition-[border-color,box-shadow] duration-500 ${
          markiert ? "border-glut/70 shadow-[inset_3px_0_0_rgb(155_123_255/0.6),0_0_0_3px_rgb(94_230_255/0.18)]" : k.fragt > 0 && laeuft ? "border-warn/40" : "border-linie"}`}>
        <button ref={kopf} id={kopfId} type="button" aria-expanded={offen} aria-controls={offen ? rumpfId : undefined} onClick={() => setOffen(!offen)}
          className="group flex w-full scroll-mt-3 items-start gap-2.5 rounded-[11px] py-2.5 pr-3.5 pl-4 text-left hover:bg-white/[0.025]">
          <ChevronRight size={14} className={`mt-[3px] shrink-0 text-still transition-transform group-hover:text-text ${offen ? "rotate-90" : ""}`} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2.5 text-[14px]">
              <span className="shrink-0 font-semibold text-text">{info.rolle}</span>
              {fam && (
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-leise" title={`Modell: ${info.modell}`}>
                  <span className="h-2 w-2 rounded-full" style={{ background: FAMILIE[fam].farbe }} aria-hidden />
                  {fam === "andere" ? info.modell : FAMILIE[fam].wort}
                </span>
              )}
              <span className="min-w-0 truncate text-leise">{info.titel || "ohne Titel"}</span>
            </span>
            {aktuell && <Laufend e={aktuell} />}
          </span>
          <span className="flex shrink-0 flex-col items-end gap-0.5 pt-px text-[12px]">
            <span className={`font-medium ${zustand.farbe}`}>{zustand.wort}</span>
            <span className="zahl text-still">{schritte === 1 ? "1 Schritt" : `${schritte} Schritte`}</span>
          </span>
        </button>

        {offen && (
          <div id={rumpfId} role="region" aria-labelledby={kopfId} className="space-y-4 border-t border-linie px-4 py-3.5">
            {info.auftrag && (
              <Abschnitt titel="Auftrag">
                <p tabIndex={0} aria-label="Auftrag an den Subagenten" className="max-h-[200px] overflow-y-auto rounded-[8px] border border-linie bg-[#0a1020] px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words text-[#c3cce6]">{info.auftrag}</p>
              </Abschnitt>
            )}
            <Abschnitt titel={schritte > 0 || zeilen.length > 0 ? `Schritte (${schritte})` : "Schritte"}>
              {zeilen.length === 0 ? (
                <p className="text-[13px] text-still">{laeuft ? "Noch keine Schritte." : "Der Subagent hat keine Schritte gemeldet."}</p>
              ) : (
                <ol className="chat-verlauf relative" aria-label="Schritte des Subagenten">
                  {zeilen.map(({ k: s, zeit: z }) => <Schritt key={s.e.id} k={s} zeit={z} wartend={wartend} />)}
                </ol>
              )}
            </Abschnitt>
            {(ergebnis || laeuft) && (
              <Abschnitt titel="Ergebnis">
                {ergebnis ? (
                  <div tabIndex={0} aria-label="Ergebnis des Subagenten"
                    className={`max-h-[460px] overflow-y-auto rounded-[8px] border px-3.5 py-2.5 ${e.fehler ? "border-alarm/30 bg-alarm/[0.06]" : "border-linie bg-[#0a1020]"}`}>
                    <div className="prosa chat-prosa" dangerouslySetInnerHTML={{ __html: html }} />
                  </div>
                ) : <p className="text-[13px] text-still">Noch kein Ergebnis.</p>}
              </Abschnitt>
            )}
          </div>
        )}
      </div>
    </Zeile>
  );
}, (a, b) => a.zeit === b.zeit && a.k.e === b.k.e && a.k.fragt === b.k.fragt && gleicheKnoten(a.k.kinder, b.k.kinder));

function Schritt({ k, zeit, wartend }: { k: Knoten; zeit: string | null; wartend: ReadonlySet<string> }) {
  const e: ChatEintrag = k.e;
  if (e.art === "freigabe") return null;
  if (istAgentAufruf(e)) return <AgentKarte k={k} zeit={zeit} wartend={wartend} />;
  return <EintragAnsicht e={e} zeit={zeit} wartet={wartend.has(e.id)} ruhig />;
}

/** Der Schritt, an dem der Subagent gerade ist, in einer Zeile unter dem Titel */
function Laufend({ e }: { e: ChatEintrag }) {
  let wort = "";
  let ziel = "";
  let mono = false;
  if (e.art === "werkzeug") { wort = e.name; const z = werkzeugZiel(e.name, e.eingabe); ziel = z.text; mono = z.mono; }
  else if (e.art === "denken") wort = "denkt nach";
  else if (e.art === "text") wort = "schreibt";
  if (!wort) return null;
  return (
    <span className="mt-1 flex min-w-0 items-center gap-2 text-[12.5px]">
      <span className="puls relative block h-[6px] w-[6px] shrink-0 rounded-full bg-glut text-glut" aria-hidden />
      <span className="shrink-0 text-leise">{wort}</span>
      {ziel && <span className={`min-w-0 truncate ${mono ? "font-mono text-[12px] text-[#9fb4e8]" : "text-still"}`}>{ziel}</span>}
    </span>
  );
}

function Abschnitt({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-[12px] font-semibold text-leise">{titel}</h4>
      {children}
    </section>
  );
}
