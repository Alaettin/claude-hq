// Die Einträge des Chat-Verlaufs: eine Zeitleiste mit Punkten links, Inhalt in der Mitte, Uhrzeit rechts.
// Jeder Eintrag ist memoisiert: Beim Streamen rendert nur der Eintrag, der gerade wächst.
import { memo, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ClipboardList, MessageCircleQuestion } from "lucide-react";
import { BILD_WERKZEUG, type AbschlussEintrag, type ChatEintrag, type DenkEintrag, type HinweisEintrag, type NutzerEintrag, type TextEintrag, type WerkzeugEintrag } from "./chat-typen.ts";
import { NutzerBilder } from "./ChatBilder.tsx";
import { ChatBildKarte } from "./ChatBild.tsx";
import { laufDauer, markdown, tokens, werkzeugZiel, zeilenDiff } from "./chat-text.ts";

export type Punkt = "text" | "leise" | "laeuft" | "fehler" | "gut" | "violett" | "glut" | "keiner";

const PUNKT: Record<Exclude<Punkt, "keiner">, string> = {
  text: "bg-[#c9d2ee]",
  leise: "bg-still",
  laeuft: "puls relative bg-glut text-glut",
  fehler: "bg-alarm shadow-[0_0_8px_var(--color-alarm)]",
  gut: "bg-gut",
  violett: "bg-violett",
  glut: "puls relative bg-glut text-glut shadow-[0_0_10px_var(--color-glut)]",
};

/** Eine Zeile der Zeitleiste. tief = stammt aus einem Subagenten */
export function Zeile({ punkt, zeit, tief, children, className = "" }: {
  punkt: Punkt; zeit: string | null; tief?: boolean; children: ReactNode; className?: string;
}) {
  return (
    // Bei Subagenten liegt der Abstand innen, damit die violette Linie über die Zeilen durchläuft
    <li className={`chat-zeile relative grid grid-cols-[20px_minmax(0,1fr)_auto] gap-x-3 ${tief ? "py-0" : ""} ${className}`}>
      <span className={`relative flex justify-center ${tief ? "pt-[calc(0.6em+5px)]" : "pt-[0.6em]"}`} aria-hidden>
        {punkt !== "keiner" && <span className={`block rounded-full ${tief ? "h-[5px] w-[5px]" : "h-[7px] w-[7px]"} ${PUNKT[punkt]}`} />}
      </span>
      <div className={`min-w-0 ${tief ? "ml-2 border-l border-violett/30 py-[5px] pl-3 text-[13.5px] opacity-[0.88]" : ""}`}>{children}</div>
      <span className={`w-10 text-right text-[11px] text-still zahl ${tief ? "pt-[calc(0.35em+5px)]" : "pt-[0.35em]"}`}>{zeit}</span>
    </li>
  );
}

/** wartet: zu diesem Werkzeug ist eine Freigabe offen (über werkzeugId verknüpft), die Karte zeigt den Inhalt */
/** ruhig: Schritte eines Subagenten in seiner Karte, Ausgaben bleiben zu (Fehler nicht) */
export const EintragAnsicht = memo(function EintragAnsicht({ e, zeit, wartet = false, ruhig = false }: { e: Exclude<ChatEintrag, { art: "freigabe" }>; zeit: string | null; wartet?: boolean; ruhig?: boolean }) {
  switch (e.art) {
    case "nutzer": return <Nutzer e={e} zeit={zeit} />;
    // Fertiger Text nur aus Leerraum oder unsichtbaren Zeichen (Claude antwortet nach einem Bild etwa mit U+200B): keine leere Blase
    case "text": return e.fertig && !/[^\s\u200B-\u200D\u2060\uFEFF]/.test(e.text) ? null : <Text e={e} zeit={zeit} />;
    case "denken": return <Denken e={e} zeit={zeit} />;
    case "werkzeug": return e.name === "AskUserQuestion" || e.name === "ExitPlanMode"
      ? <Rueckfrage e={e} zeit={zeit} /> : e.name === BILD_WERKZEUG ? <BildZeile e={e} zeit={zeit} /> : <Werkzeug e={e} zeit={zeit} wartet={wartet} ruhig={ruhig} />;
    case "hinweis": return <Hinweis e={e} zeit={zeit} />;
    case "abschluss": return <Abschluss e={e} zeit={zeit} />;
  }
});

function Nutzer({ e, zeit }: { e: NutzerEintrag; zeit: string | null }) {
  return (
    <li className="chat-zeile chat-nutzer relative grid grid-cols-[20px_minmax(0,1fr)_auto] gap-x-3 pt-3 pb-1">
      <div className="col-span-2 min-w-0 rounded-[12px] border border-linie-stark bg-[#121a30] px-4 py-2.5 shadow-[inset_3px_0_0_rgb(155_123_255/0.55)]">
        <span className="sr-only">Du: </span>
        {e.text && <p className="text-[14.5px] whitespace-pre-wrap break-words text-text">{e.text}</p>}
        {e.bilder?.length ? <NutzerBilder bilder={e.bilder} /> : null}
        {e.eingereiht && <p className="mt-1 text-[11.5px] text-still">wird beim nächsten Schritt berücksichtigt</p>}
      </div>
      <span className="w-10 pt-3 text-right text-[11px] text-still zahl">{zeit}</span>
    </li>
  );
}

function Text({ e, zeit }: { e: TextEintrag; zeit: string | null }) {
  const html = useMemo(() => markdown(e.text), [e.text]);
  return (
    <Zeile punkt={e.fertig ? "text" : "laeuft"} zeit={zeit} tief={!!e.eltern}>
      <div className={`prosa chat-prosa ${e.fertig ? "" : "chat-schreibt"}`} dangerouslySetInnerHTML={{ __html: html }} />
    </Zeile>
  );
}

function Denken({ e, zeit }: { e: DenkEintrag; zeit: string | null }) {
  const [gewaehlt, setGewaehlt] = useState<boolean | null>(null);
  const hatText = e.text.trim().length > 0;
  const offen = hatText && (gewaehlt ?? !e.fertig);
  const wort = e.fertig ? "Nachgedacht" : "Denkt nach";
  return (
    <Zeile punkt={e.fertig ? "leise" : "laeuft"} zeit={zeit} tief={!!e.eltern}>
      {hatText ? (
        <button type="button" aria-expanded={offen} onClick={() => setGewaehlt(!offen)}
          className="flex items-center gap-1 text-[13.5px] text-leise hover:text-text">
          {wort}<ChevronRight size={13} className={`transition-transform ${offen ? "rotate-90" : ""}`} aria-hidden />
        </button>
      ) : <span className="text-[13.5px] text-leise">{wort}</span>}
      {offen && (
        <div className="mt-1.5 mb-1 border-l border-linie-stark pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-leise italic">{e.text}</div>
      )}
    </Zeile>
  );
}

const ZU_ANFANG = new Set(["Read", "Agent", "Task", "WebFetch", "Skill", "NotebookRead", "TodoWrite"]);

/** Frage oder Plan: Die Karte der Freigabe zeigt den Inhalt, hier nur eine ruhige Zeile ohne rohe Eingabe */
function Rueckfrage({ e, zeit }: { e: WerkzeugEintrag; zeit: string | null }) {
  const frage = e.name === "AskUserQuestion";
  return (
    <Zeile punkt={!e.fertig ? "laeuft" : e.fehler ? "fehler" : "leise"} zeit={zeit} tief={!!e.eltern}>
      <p className="flex items-center gap-1.5 text-[13.5px] text-leise">
        {frage ? <MessageCircleQuestion size={13} className="text-still" aria-hidden /> : <ClipboardList size={13} className="text-still" aria-hidden />}
        {frage ? "Frage an dich" : "Plan"}
      </p>
    </Zeile>
  );
}

function BildZeile({ e, zeit }: { e: WerkzeugEintrag; zeit: string | null }) {
  const st = e.bild?.schritt;
  return <Zeile punkt={st === "fehler" ? "fehler" : st === "fertig" ? "gut" : "laeuft"} zeit={zeit} tief={!!e.eltern}><ChatBildKarte e={e} /></Zeile>;
}

function Werkzeug({ e, zeit, wartet, ruhig }: { e: WerkzeugEintrag; zeit: string | null; wartet: boolean; ruhig: boolean }) {
  const ziel = werkzeugZiel(e.name, e.eingabe);
  const istEdit = (e.name === "Edit" || e.name === "MultiEdit") && !!e.eingabe;
  const istWrite = e.name === "Write" && typeof e.eingabe?.content === "string";
  // Bei Edit und Write zeigt der Block selbst, was passiert ist; die Erfolgsmeldung wäre nur Rauschen
  const ausgabeZeigen = e.ergebnis !== null && e.ergebnis.trim() !== "" && (e.fehler || (!istEdit && !istWrite));
  const [gewaehlt, setGewaehlt] = useState<boolean | null>(null);
  const offen = ausgabeZeigen && (gewaehlt ?? (e.fehler || (!ruhig && !ZU_ANFANG.has(e.name))));
  const zeilen = e.ergebnis ? e.ergebnis.split("\n").length : 0;
  const punkt: Punkt = !e.fertig ? "laeuft" : e.fehler ? "fehler" : "leise";
  const ausgabeId = `aus-${e.id}`;

  const kopf = (
    <>
      <span className="shrink-0 font-semibold text-text">{e.name}</span>
      {ziel.text && (
        <span title={ziel.titel} className={`min-w-0 truncate ${ziel.mono ? "font-mono text-[12.5px] text-[#9fb4e8]" : "text-leise"}`}>{ziel.text}</span>
      )}
      {!e.eingabe && !e.fertig && <span className="text-[12px] text-still">bereitet vor</span>}
      {ausgabeZeigen && !offen && <span className="shrink-0 text-[12px] text-still">{zeilen === 1 ? "1 Zeile" : `${zeilen} Zeilen`}</span>}
    </>
  );

  return (
    <Zeile punkt={punkt} zeit={zeit} tief={!!e.eltern}>
      {ausgabeZeigen ? (
        <button type="button" aria-expanded={offen} aria-controls={ausgabeId} onClick={() => setGewaehlt(!offen)}
          className="group flex max-w-full items-center gap-2 text-left text-[14px]" aria-label={`${e.name} ${ziel.text}, Ausgabe ${offen ? "ausblenden" : "zeigen"}`}>
          {kopf}
          <ChevronRight size={13} className={`shrink-0 text-still transition-transform group-hover:text-text ${offen ? "rotate-90" : ""}`} aria-hidden />
        </button>
      ) : (
        <div className="flex max-w-full items-center gap-2 text-[14px]">{kopf}</div>
      )}
      {/* Wartet eine Freigabe auf dieses Werkzeug, zeigt die Karte den Inhalt; hier erst danach */}
      {istEdit && !wartet && <EditDiff eingabe={e.eingabe!} />}
      {istWrite && !wartet && !e.fehler && <Kasten art="neu" text={e.eingabe!.content as string} />}
      {offen && <Kasten id={ausgabeId} art={e.fehler ? "fehler" : "aus"} text={e.ergebnis!} />}
    </Zeile>
  );
}

/** Edit als Diff; MultiEdit mit allen Teilen untereinander */
/** voll: alles zeigen, in einem scrollbaren Kasten (Freigabe-Karte: man soll sehen, was man erlaubt) */
export function EditDiff({ eingabe, voll = false }: { eingabe: Record<string, unknown>; voll?: boolean }) {
  const teile = useMemo(() => {
    const liste = Array.isArray(eingabe.edits) ? (eingabe.edits as Record<string, unknown>[]) : [eingabe];
    return liste.map((t) => zeilenDiff(String(t.old_string ?? ""), String(t.new_string ?? "")));
  }, [eingabe]);
  return (
    <div className="mt-2 mb-1 space-y-1.5">
      {teile.map((d, i) => <DiffBlock key={i} zeilen={d} voll={voll} />)}
      {eingabe.replace_all === true && <p className="text-[12px] text-still">Ersetzt jedes Vorkommen in der Datei.</p>}
    </div>
  );
}

const DIFF_MAX = 14;
function DiffBlock({ zeilen, voll }: { zeilen: ReturnType<typeof zeilenDiff>; voll: boolean }) {
  const [alle, setAlle] = useState(false);
  const sicht = alle || voll ? zeilen : zeilen.slice(0, DIFF_MAX);
  const weg = zeilen.filter((z) => z.art === "weg").length, neu = zeilen.filter((z) => z.art === "neu").length;
  return (
    <div className="overflow-hidden rounded-[8px] border border-linie bg-[#0a1020]">
      <div tabIndex={voll ? 0 : undefined} aria-label={voll ? "Änderung" : undefined}
        className={`overflow-x-auto py-1 font-mono text-[12.5px] leading-[1.55] ${voll ? "max-h-[min(420px,45vh)] overflow-y-auto" : ""}`}>
        {sicht.map((z, i) => (
          <div key={i} className={`flex min-w-max pr-3 ${z.art === "weg" ? "bg-alarm/[0.13] text-[#ffc2cd]" : z.art === "neu" ? "bg-gut/[0.11] text-[#bdf5dc]" : "text-leise"}`}>
            <span className={`w-7 shrink-0 text-center select-none ${z.art === "weg" ? "text-alarm" : z.art === "neu" ? "text-gut" : "text-still"}`} aria-hidden>
              {z.art === "weg" ? "−" : z.art === "neu" ? "+" : ""}
            </span>
            <span className="sr-only">{z.art === "weg" ? "entfernt: " : z.art === "neu" ? "neu: " : ""}</span>
            <span className="whitespace-pre">{z.text || " "}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 border-t border-linie px-3 py-1 text-[11.5px] text-still">
        <span><span className="text-gut">+{neu}</span> <span className="text-alarm">−{weg}</span> Zeilen</span>
        {!voll && zeilen.length > DIFF_MAX && (
          <button type="button" onClick={() => setAlle(!alle)} className="ml-auto text-leise hover:text-text">
            {alle ? "Weniger zeigen" : `Alle ${zeilen.length} Zeilen zeigen`}
          </button>
        )}
      </div>
    </div>
  );
}

const KASTEN_MAX = 8;
const KASTEN_GANZ = 600;
/** Ausgabe-Kasten (OUT), Fehler-Kasten oder grüne Vorschau neuer Datei-Inhalte */
export function Kasten({ text, art, id, voll = false }: { text: string; art: "aus" | "fehler" | "neu"; id?: string; voll?: boolean }) {
  const [gewaehlt, setAlle] = useState(false);
  const alle = gewaehlt || voll;
  const zeilen = useMemo(() => text.replace(/\s+$/, "").split("\n"), [text]);
  const sicht = voll ? zeilen : alle ? zeilen.slice(0, KASTEN_GANZ) : zeilen.slice(0, KASTEN_MAX);
  const marke = art === "fehler" ? "FEHLER" : art === "neu" ? "NEU" : "OUT";
  const farbe = art === "fehler" ? "border-alarm/30 bg-alarm/[0.06] text-[#ffc2cd]" : art === "neu" ? "border-gut/25 bg-gut/[0.07] text-[#bdf5dc]" : "border-linie bg-[#0a1020] text-[#c3cce6]";
  return (
    <div id={id} className={`mt-2 mb-1 rounded-[8px] border ${farbe}`}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-3 py-2">
        <span className={`pt-[2px] font-mono text-[10px] tracking-wide ${art === "fehler" ? "text-alarm" : art === "neu" ? "text-gut" : "text-still"}`} aria-hidden>{marke}</span>
        <pre tabIndex={voll ? 0 : undefined} aria-label={voll ? "Inhalt" : undefined}
          className={`font-mono text-[12.5px] leading-[1.55] whitespace-pre-wrap break-words ${voll ? "max-h-[min(420px,45vh)] overflow-y-auto" : alle ? "max-h-[480px] overflow-y-auto" : ""}`}>{sicht.join("\n")}</pre>
      </div>
      {!voll && zeilen.length > KASTEN_MAX && (
        <div className="flex border-t border-current/10 px-3 py-1 text-[11.5px]">
          <button type="button" onClick={() => setAlle(!alle)} className="text-leise hover:text-text">
            {alle ? "Weniger zeigen" : `Mehr zeigen (${zeilen.length} Zeilen)`}
          </button>
          {alle && zeilen.length > KASTEN_GANZ && <span className="ml-3 text-still">Gezeigt werden die ersten {KASTEN_GANZ} Zeilen.</span>}
        </div>
      )}
    </div>
  );
}

function Hinweis({ e, zeit }: { e: HinweisEintrag; zeit: string | null }) {
  const fehler = e.stufe === "fehler";
  return (
    <Zeile punkt={fehler ? "fehler" : "violett"} zeit={zeit}>
      <p className={`text-[13px] ${fehler ? "text-[#ff9fb1]" : "text-leise"}`} role={fehler ? "alert" : undefined}>{e.text}</p>
    </Zeile>
  );
}

function Abschluss({ e, zeit }: { e: AbschlussEintrag; zeit: string | null }) {
  return (
    <Zeile punkt={e.fehler ? "fehler" : "keiner"} zeit={zeit} className="pb-2">
      <p className={e.fehler ? "text-[13px] font-medium text-alarm" : "text-[12px] text-still italic"} role={e.fehler ? "alert" : undefined}>
        {e.fehler ? "Mit Fehler beendet" : "Fertig"} nach {laufDauer(e.dauerMs)}, {tokens(e.ein)} Tokens rein, {tokens(e.aus)} raus
      </p>
    </Zeile>
  );
}
