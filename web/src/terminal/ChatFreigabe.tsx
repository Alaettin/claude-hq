// Rückfragen von Claude: Werkzeug-Freigabe, Fragen an den Nutzer (AskUserQuestion) und Planabnahme (ExitPlanMode).
// Offen eine auffällige Karte, beantwortet nur noch eine Zeile mit dem Ergebnis.
import { memo, useMemo, useState } from "react";
import { Check, CheckCheck, ClipboardList, MessageCircleQuestion, ShieldQuestion, X } from "lucide-react";
import { Knopf } from "../design/bausteine.tsx";
import type { FreigabeAntwort, FreigabeEintrag } from "./chat-typen.ts";
import { markdown, werkzeugZiel } from "./chat-text.ts";
import { EditDiff, Kasten, Zeile } from "./ChatEintraege.tsx";

export type FreigabeSenden = (id: string, antwort: FreigabeAntwort, antworten?: Record<string, string>) => void;

interface Frage { question: string; header?: string; options: { label: string; description?: string }[]; multiSelect?: boolean }

const ERGEBNIS: Record<NonNullable<FreigabeEintrag["antwort"]>, string> = {
  erlauben: "erlaubt", immer: "immer erlaubt", ablehnen: "abgelehnt", abgebrochen: "abgebrochen",
};

/** kuerzel: diese Karte nimmt Enter und Esc an (nur die letzte offene) */
/** von: Rolle des Subagenten, wenn die Rückfrage aus einem kommt: Sie steht immer oben im Verlauf, nie in der zugeklappten Karte */
export const Freigabe = memo(function Freigabe({ e, zeit, von = null, senden, gesendet, kuerzel = false }: {
  e: FreigabeEintrag; zeit: string | null; von?: string | null; senden: FreigabeSenden; gesendet?: Record<string, string>; kuerzel?: boolean;
}) {
  if (e.antwort !== null) return <Beantwortet e={e} zeit={zeit} von={von} gesendet={gesendet} />;
  return (
    <Zeile punkt="glut" zeit={zeit} className="py-1.5">
      <section aria-label={von ? `${kartenTitel(e)} (Subagent ${von})` : kartenTitel(e)} data-freigabe={e.id}
        className="rounded-[14px] border border-glut/45 bg-[linear-gradient(180deg,rgb(94_230_255/0.08),rgb(94_230_255/0.025))] shadow-[0_0_0_1px_rgb(94_230_255/0.06),0_14px_40px_-24px_rgb(94_230_255/0.55)]">
        {von && (
          <p className="flex items-center gap-2 px-4 pt-3 text-[12.5px] text-[#c7b8ff]" data-von={von}>
            <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-violett" aria-hidden />
            Der Subagent <span className="font-semibold">{von}</span> fragt
          </p>
        )}
        {e.werkzeug === "AskUserQuestion" ? <Fragen e={e} senden={senden} />
          : e.werkzeug === "ExitPlanMode" ? <Plan e={e} senden={senden} kuerzel={kuerzel} />
          : <Werkzeug e={e} senden={senden} kuerzel={kuerzel} />}
      </section>
    </Zeile>
  );
});

function kartenTitel(e: FreigabeEintrag) {
  if (e.werkzeug === "AskUserQuestion") return "Claude hat eine Frage";
  if (e.werkzeug === "ExitPlanMode") return "Plan zur Abnahme";
  return e.titel ?? `Darf Claude ${e.werkzeug} ausführen?`;
}

function Kopf({ icon, titel, unter }: { icon: React.ReactNode; titel: string; unter?: string | null }) {
  return (
    <header className="flex items-start gap-2.5 px-4 pt-3">
      <span className="mt-[3px] shrink-0 text-glut">{icon}</span>
      <div className="min-w-0">
        <h3 className="text-[14px] font-semibold text-text">{titel}</h3>
        {unter && <p className="mt-0.5 text-[13px] text-leise">{unter}</p>}
      </div>
    </header>
  );
}

function Werkzeug({ e, senden, kuerzel }: { e: FreigabeEintrag; senden: FreigabeSenden; kuerzel: boolean }) {
  const [weg, setWeg] = useState(false);
  const ziel = werkzeugZiel(e.werkzeug, e.eingabe);
  const befehl = (e.werkzeug === "Bash" || e.werkzeug === "PowerShell") && typeof e.eingabe.command === "string" ? e.eingabe.command : null;
  const edit = (e.werkzeug === "Edit" || e.werkzeug === "MultiEdit") && ("old_string" in e.eingabe || "edits" in e.eingabe);
  const inhalt = e.werkzeug === "Write" && typeof e.eingabe.content === "string" ? e.eingabe.content : null;
  const sonst = !befehl && !edit && inhalt === null;
  const antworten = (a: FreigabeAntwort) => { if (weg) return; setWeg(true); senden(e.id, a); };
  return (
    <>
      <Kopf icon={<ShieldQuestion size={16} aria-hidden />} titel={kartenTitel(e)} unter={e.beschreibung} />
      <div className="px-4 pt-2">
        <p className="flex min-w-0 items-center gap-2 text-[13.5px]">
          <span className="font-semibold text-text">{e.werkzeug}</span>
          {ziel.text && !befehl && <span title={ziel.titel} className="min-w-0 truncate font-mono text-[12.5px] text-[#9fb4e8]">{ziel.titel ?? ziel.text}</span>}
        </p>
        {befehl && <pre tabIndex={0} aria-label="Befehl" className="mt-2 max-h-[min(420px,45vh)] overflow-auto rounded-[8px] border border-linie bg-[#0a1020] px-3 py-2 font-mono text-[12.5px] whitespace-pre-wrap break-words text-text">{befehl}</pre>}
        {edit && <EditDiff eingabe={e.eingabe} voll />}
        {inhalt !== null && <Kasten art="neu" text={inhalt} voll />}
        {sonst && <Kasten art="aus" text={JSON.stringify(e.eingabe, null, 2)} voll />}
        {e.pfad && (
          <p className="mt-2 flex min-w-0 items-baseline gap-2 text-[12.5px]">
            <span className="shrink-0 text-leise">Betrifft</span>
            <span className="min-w-0 font-mono break-all text-[#ffd08a]">{e.pfad}</span>
          </p>
        )}
      </div>
      <div className="freigabe-knoepfe flex flex-wrap items-center gap-2 px-4 pt-3 pb-3.5">
        <Knopf art="haupt" klein disabled={weg} onClick={() => antworten("erlauben")}><Check size={14} aria-hidden />Erlauben</Knopf>
        {e.immerMoeglich && <Knopf klein disabled={weg} onClick={() => antworten("immer")}><CheckCheck size={14} aria-hidden />Immer erlauben</Knopf>}
        <Knopf art="leise" klein disabled={weg} onClick={() => antworten("ablehnen")}><X size={14} aria-hidden />Ablehnen</Knopf>
        {kuerzel && (
          <span className="ml-auto hidden text-[12px] text-still sm:inline">
            {!e.ohneKuerzel && <><kbd className="text-leise">Enter</kbd> erlauben, </>}<kbd className="text-leise">Esc</kbd> ablehnen
          </span>
        )}
      </div>
    </>
  );
}

function Plan({ e, senden, kuerzel }: { e: FreigabeEintrag; senden: FreigabeSenden; kuerzel: boolean }) {
  const [weg, setWeg] = useState(false);
  const html = useMemo(() => markdown(typeof e.eingabe.plan === "string" ? e.eingabe.plan : ""), [e.eingabe.plan]);
  const antworten = (a: FreigabeAntwort) => { if (weg) return; setWeg(true); senden(e.id, a); };
  return (
    <>
      <Kopf icon={<ClipboardList size={16} aria-hidden />} titel="Plan zur Abnahme" unter="Claude hat fertig geplant und möchte mit der Umsetzung beginnen." />
      <div className="mx-4 mt-3 max-h-[420px] handy:mx-2 handy:max-h-[50vh] handy:px-3 overflow-y-auto rounded-[10px] border border-linie bg-[#0a1020]/70 px-4 py-1">
        <div className="prosa chat-prosa" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <div className="freigabe-knoepfe flex flex-wrap items-center gap-2 px-4 pt-3 pb-3.5">
        <Knopf art="haupt" klein disabled={weg} onClick={() => antworten("erlauben")}><Check size={14} aria-hidden />Plan annehmen</Knopf>
        <Knopf art="leise" klein disabled={weg} onClick={() => antworten("ablehnen")}>Weiter planen</Knopf>
        {kuerzel && (
          <span className="ml-auto hidden text-[12px] text-still sm:inline">
            {!e.ohneKuerzel && <><kbd className="text-leise">Enter</kbd> annehmen, </>}<kbd className="text-leise">Esc</kbd> weiter planen
          </span>
        )}
      </div>
    </>
  );
}

const ANDERE = "\u0000andere";

function Fragen({ e, senden }: { e: FreigabeEintrag; senden: FreigabeSenden }) {
  const fragen = (Array.isArray(e.eingabe.questions) ? e.eingabe.questions : []) as Frage[];
  const [wahl, setWahl] = useState<Record<number, string[]>>({});
  const [frei, setFrei] = useState<Record<number, string>>({});
  const [weg, setWeg] = useState(false);

  const umschalten = (i: number, label: string, mehrfach: boolean) => setWahl((w) => {
    const jetzt = w[i] ?? [];
    if (!mehrfach) return { ...w, [i]: [label] };
    return { ...w, [i]: jetzt.includes(label) ? jetzt.filter((x) => x !== label) : [...jetzt, label] };
  });
  const antwortVon = (i: number) => (wahl[i] ?? []).map((l) => (l === ANDERE ? (frei[i] ?? "").trim() : l)).filter(Boolean).join(", ");
  const komplett = fragen.length > 0 && fragen.every((_, i) => antwortVon(i) !== "");
  const abschicken = () => {
    if (!komplett || weg) return;
    setWeg(true);
    senden(e.id, "erlauben", Object.fromEntries(fragen.map((f, i) => [f.question, antwortVon(i)])));
  };

  return (
    <>
      <Kopf icon={<MessageCircleQuestion size={16} aria-hidden />} titel={fragen.length > 1 ? "Claude hat Fragen" : "Claude hat eine Frage"} />
      <div className="space-y-4 px-4 pt-3">
        {fragen.map((f, i) => {
          const mehrfach = !!f.multiSelect;
          const gewaehlt = wahl[i] ?? [];
          const name = `frage-${e.id}-${i}`;
          return (
            <fieldset key={i} className="min-w-0">
              <legend className="text-[14px] text-text">
                {f.header && <span className="mr-2 rounded-full border border-violett/40 px-2 py-px text-[11.5px] text-[#c7b8ff]">{f.header}</span>}
                {f.question}
              </legend>
              {mehrfach && <p className="mt-0.5 text-[12px] text-still">Mehrere Antworten möglich.</p>}
              <div className="mt-2 grid gap-1.5">
                {[...f.options, { label: ANDERE, description: undefined }].map((o) => {
                  const an = gewaehlt.includes(o.label);
                  const andere = o.label === ANDERE;
                  return (
                    <label key={o.label} className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] border px-3 py-2 handy:py-3 transition-colors ${
                      an ? "border-glut/55 bg-glut/[0.08]" : "border-linie hover:border-linie-stark"}`}>
                      <input type={mehrfach ? "checkbox" : "radio"} name={name} checked={an} disabled={weg}
                        onChange={() => umschalten(i, o.label, mehrfach)} className="mt-[3px] accent-[#5ee6ff]" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] text-text">{andere ? "Andere Antwort" : o.label}</span>
                        {o.description && <span className="block text-[12.5px] text-leise">{o.description}</span>}
                        {andere && an && (
                          <input value={frei[i] ?? ""} onChange={(ev) => setFrei((x) => ({ ...x, [i]: ev.target.value }))} autoFocus disabled={weg}
                            onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); abschicken(); } }}
                            aria-label={`Eigene Antwort auf: ${f.question}`} placeholder="Eigene Antwort"
                            className="mt-1.5 h-8 handy:h-11 handy:text-[16px] w-full rounded-[8px] border border-linie-stark bg-[#0a1020] px-2.5 text-[13.5px] text-text outline-none placeholder:text-still focus:border-glut/60" />
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
      <div className="freigabe-knoepfe flex flex-wrap items-center gap-2 px-4 pt-3 pb-3.5">
        <Knopf art="haupt" klein disabled={!komplett || weg} onClick={abschicken}><Check size={14} aria-hidden />Antworten</Knopf>
        <Knopf art="leise" klein disabled={weg} onClick={() => { if (!weg) { setWeg(true); senden(e.id, "ablehnen"); } }}>Nicht beantworten</Knopf>
      </div>
    </>
  );
}

function Beantwortet({ e, zeit, von, gesendet }: { e: FreigabeEintrag; zeit: string | null; von: string | null; gesendet?: Record<string, string> }) {
  const ok = e.antwort === "erlauben" || e.antwort === "immer";
  const ziel = werkzeugZiel(e.werkzeug, e.eingabe);
  let text: React.ReactNode;
  if (e.werkzeug === "AskUserQuestion") {
    const quelle = e.antworten ?? gesendet;
    const werte = quelle ? Object.values(quelle).join("; ") : "";
    text = ok ? <>Frage beantwortet{werte && <span className="text-leise">: {werte}</span>}</> : <>Frage {ERGEBNIS[e.antwort!]}</>;
  } else if (e.werkzeug === "ExitPlanMode") {
    text = ok ? "Plan angenommen" : e.antwort === "abgebrochen" ? "Planabnahme abgebrochen" : "Weiter planen";
  } else {
    text = <><span className="font-semibold">{e.werkzeug}</span> {ziel.text && <span className="font-mono text-[12.5px] text-[#9fb4e8]" title={ziel.titel}>{ziel.text}</span>} {ERGEBNIS[e.antwort!]}</>;
  }
  return (
    <Zeile punkt={ok ? "gut" : e.antwort === "abgebrochen" ? "leise" : "fehler"} zeit={zeit}>
      <p className={`flex min-w-0 items-center gap-1.5 truncate text-[13px] ${ok ? "text-leise" : "text-[#ff9fb1]"}`}>
        <ShieldQuestion size={13} className="shrink-0 text-still" aria-hidden />
        {von && <span className="shrink-0 text-[#c7b8ff]">{von}:</span>}
        <span className="min-w-0 truncate">{text}</span>
      </p>
    </Zeile>
  );
}
