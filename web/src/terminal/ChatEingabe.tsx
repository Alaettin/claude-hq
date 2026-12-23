// Eingabe unten im Chat: mehrzeiliges Feld, Modell- und Modus-Auswahl, Senden oder Stoppen.
import { forwardRef, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, Check, ChevronDown, ImagePlus, LoaderCircle, Mic, RotateCcw, Square, X } from "lucide-react";
import { FAMILIE } from "../team/modelle.tsx";
import { bildUrl } from "./ChatBilder.tsx";
import type { Diktat } from "./diktat.ts";
import type { EntwurfBild } from "./entwurf.ts";
import { useHandy } from "../handy.ts";
import { CHAT_MODELLE, CHAT_MODI, type ChatModell, type ChatModus, type ChatZustand } from "./chat-typen.ts";

/**
 * Vier Modi, vier Farben aus der Palette: neutral (fragt bei allem), Bernstein (Dateien frei), Cyan (entscheidet selbst), Violett (nur planen).
 * rgb ist dieselbe Farbe als Zahlentripel, damit Rahmen und Flächen sie mit Deckkraft mischen können.
 * folge: was der Modus für dich heißt, in einem Satzteil neben dem Namen.
 */
export const MODUS: Record<ChatModus, { wort: string; folge: string; unter: string; farbe: string; rgb: string }> = {
  default: { wort: "Nachfragen", folge: "fragt bei allem", unter: "Fragt vor jeder Änderung und jedem Befehl", farbe: "var(--color-leise)", rgb: "138 150 184" },
  acceptEdits: { wort: "Edits annehmen", folge: "Dateien ohne Rückfrage", unter: "Ändert Dateien ohne Rückfrage, Befehle weiter mit", farbe: "var(--color-warn)", rgb: "255 181 71" },
  auto: { wort: "Auto", folge: "entscheidet selbst", unter: "Entscheidet selbst, fragt nur bei Unsicherem", farbe: "var(--color-glut)", rgb: "94 230 255" },
  plan: { wort: "Planen", folge: "plant nur", unter: "Liest und plant nur, ändert nichts", farbe: "var(--color-violett)", rgb: "155 123 255" },
};

const ZEILE_PX = 22;
const MAX_ZEILEN = 10;

interface Props {
  zustand: ChatZustand;
  gesperrt: boolean;
  /** Text der Eingabe; liegt beim Chat, damit Enter und Esc dort mit der Freigabe zusammenspielen */
  text: string;
  setText: (t: string) => void;
  /** Angehängte Bilder (Vorschau über dem Feld) und Aktionen dazu; Dateien kommen von Einfügen, Ablegen und dem Knopf */
  bilder: readonly EntwurfBild[];
  /** Bilder werden gerade verkleinert */
  beschaeftigt: boolean;
  /** Eine Nachricht ist unterwegs und noch nicht quittiert: Senden ist gesperrt, der Entwurf bleibt stehen */
  sendet: boolean;
  onDateien: (dateien: File[]) => void;
  onBildWeg: (id: string) => void;
  onTaste: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Das Feld hatte den Fokus, seine Schreibmarke ist also gemeint */
  onFokus: () => void;
  diktat: Diktat;
  /** Aufnehmen, fertig oder erneut versuchen, je nach Zustand */
  onDiktat: () => void;
  onDiktatWeg: () => void;
  onSenden: () => void;
  onStopp: () => void;
  onModell: (m: ChatModell) => void;
  onModus: (m: ChatModus) => void;
}

export const ChatEingabe = forwardRef<HTMLTextAreaElement, Props>(function ChatEingabe(p, ref) {
  const feld = useRef<HTMLTextAreaElement | null>(null);
  const setzen = (el: HTMLTextAreaElement | null) => {
    feld.current = el;
    if (typeof ref === "function") ref(el); else if (ref) ref.current = el;
  };

  // Wächst mit dem Text bis etwa zehn Zeilen, danach scrollt das Feld
  useLayoutEffect(() => {
    const el = feld.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, ZEILE_PX * MAX_ZEILEN + 20)}px`;
  }, [p.text]);

  const handy = useHandy();
  const arbeitet = p.zustand.arbeitet;
  const leer = p.text.trim() === "" && !p.bilder.length;
  const [ziehen, setZiehen] = useState(false);
  const bildFeld = useRef<HTMLInputElement>(null);
  const nurBilder = (l: Iterable<File>) => [...l].filter((f) => f.type.startsWith("image/"));
  const einfuegen = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const dateien = [...e.clipboardData.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter((f): f is File => !!f);
    if (!dateien.length) return; // Text einfügen bleibt unverändert
    e.preventDefault();
    p.onDateien(dateien);
  };
  const hatDateien = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");
  const ablegen = (e: DragEvent) => {
    if (!hatDateien(e)) return;
    e.preventDefault();
    setZiehen(false);
    if (p.gesperrt) return;
    const dateien = nurBilder(e.dataTransfer.files);
    if (dateien.length) p.onDateien(dateien);
  };
  const waehlen = (el: HTMLInputElement) => {
    // FileList vor dem Zurücksetzen sichern: value = "" leert sie
    const dateien = nurBilder(Array.from(el.files ?? []));
    el.value = "";
    if (dateien.length) p.onDateien(dateien);
  };
  const platzhalter = p.gesperrt ? "Diese Sitzung ist beendet. Mit „Fortsetzen“ unten geht es weiter."
    : arbeitet ? (handy ? "Claude arbeitet. Schreib dazu." : "Claude arbeitet. Schreib dazu, Esc stoppt.")
    : handy ? "Nachricht an Claude" : "Schreib Claude, was als Nächstes zu tun ist";

  return (
    <div className="@container shrink-0 px-4 pt-2 pb-4 handy:px-2 handy:pt-1 handy:pb-2">
      {/* Die Breite wächst mit dem Chat-Bereich, wie die Lesespalte darüber */}
      <div className="mx-auto w-full max-w-[860px] @[1150px]:max-w-[980px] @[1500px]:max-w-[1160px] @[1900px]:max-w-[1320px]">
        {/* Der Rahmen trägt die Farbe des Modus; --m ist ihr Zahlentripel */}
        <div style={{ "--m": MODUS[p.zustand.modus].rgb } as CSSProperties} data-modus={p.zustand.modus}
          onDragEnter={(e) => { if (hatDateien(e) && !p.gesperrt) { e.preventDefault(); setZiehen(true); } }}
          onDragOver={(e) => { if (hatDateien(e)) { e.preventDefault(); if (!p.gesperrt) setZiehen(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZiehen(false); }}
          onDrop={ablegen}
          className={`relative rounded-[16px] border bg-[#0d1428] shadow-[0_18px_50px_-28px_rgb(0_0_0/0.9)] transition-[border-color,box-shadow] ${
          p.gesperrt ? "border-linie opacity-70"
            : "border-[rgb(var(--m)/0.5)] focus-within:border-[rgb(var(--m)/1)] focus-within:shadow-[0_0_0_3px_rgb(var(--m)/0.2),0_18px_50px_-28px_rgb(0_0_0/0.9)]"}`}>
          {ziehen && (
            <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[16px] border-2 border-dashed border-glut/70 bg-[#0d1428]/90 text-[13.5px] text-glut" data-testid="ablagezone">
              Bilder hier ablegen
            </div>
          )}
          {(p.bilder.length > 0 || p.beschaeftigt) && (
            <ul className="flex flex-wrap items-center gap-2 px-3 pt-3" aria-label="Angehängte Bilder">
              {p.bilder.map((b, i) => <Vorschau key={b.id} b={b} n={i + 1} onWeg={p.onBildWeg} feld={feld} />)}
              {p.beschaeftigt && <li className="text-[12px] text-leise" role="status">Bild wird verkleinert</li>}
            </ul>
          )}
          <textarea ref={setzen} value={p.text} onChange={(e) => p.setText(e.target.value)} onKeyDown={p.onTaste} onPaste={einfuegen} onFocus={p.onFokus}
            disabled={p.gesperrt} rows={1} placeholder={platzhalter} aria-label="Nachricht an Claude" spellCheck={false} enterKeyHint={handy ? "enter" : undefined}
            style={{ lineHeight: `${ZEILE_PX}px`, outline: "none" /* den Fokus zeigt der Rahmen der ganzen Box */ }}
            className="block max-h-[240px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[14.5px] handy:text-[16px] text-text outline-none placeholder:text-still focus-visible:outline-none disabled:cursor-not-allowed" />
          <div className={`flex items-center gap-1.5 rounded-b-[15px] px-2 pt-1.5 pb-2 ${p.gesperrt ? "" : "bg-[rgb(var(--m)/0.06)]"}`}>
            {p.diktat.phase !== "aus" ? <DiktatLeiste d={p.diktat} onWeiter={p.onDiktat} onWeg={p.onDiktatWeg} /> : <>
            <Auswahl<ChatModell> label="Modell" wert={p.zustand.modell} gesperrt={p.gesperrt} werte={CHAT_MODELLE}
              zeige={(m) => ({ wort: FAMILIE[m].wort, farbe: FAMILIE[m].farbe, unter: FAMILIE[m].wofuer })} onWahl={p.onModell} />
            <Auswahl<ChatModus> label="Modus" wert={p.zustand.modus} gesperrt={p.gesperrt} werte={CHAT_MODI}
              zeige={(m) => MODUS[m]} onWahl={p.onModus} tipp="Umschalt+Tab wechselt" />
            <label className={`relative grid h-8 w-8 handy:h-10 handy:w-10 shrink-0 cursor-pointer place-items-center rounded-full border border-linie-stark text-leise focus-within:border-glut/70 focus-within:text-text hover:bg-white/[0.07] hover:text-text ${p.gesperrt ? "pointer-events-none opacity-50" : ""}`} title="Bild anhängen (auch per Strg+V oder Ziehen)">
              <input ref={bildFeld} type="file" accept="image/*" multiple disabled={p.gesperrt} aria-label="Bild anhängen"
                onChange={(e) => waehlen(e.currentTarget)} className="sr-only" />
              <ImagePlus size={15} aria-hidden />
            </label>
            <button type="button" onClick={p.onDiktat} disabled={p.gesperrt} aria-label="Diktieren" title="Diktieren"
              className="grid h-8 w-8 handy:h-10 handy:w-10 shrink-0 place-items-center rounded-full border border-linie-stark text-leise hover:bg-white/[0.07] hover:text-text disabled:opacity-50">
              <Mic size={15} aria-hidden />
            </button>
            <span className={`ml-auto hidden pr-2 text-[11.5px] text-still ${p.gesperrt ? "" : "@[860px]:inline"}`}>
              <kbd className="text-leise">Enter</kbd> senden, <kbd className="text-leise">Umschalt+Enter</kbd> neue Zeile, <kbd className="text-leise">Umschalt+Tab</kbd> Modus
            </span>
            {arbeitet && (
              <button type="button" onClick={p.onStopp} disabled={p.gesperrt} aria-label="Claude stoppen (Esc)" title="Stoppen (Esc)"
                className={`ml-auto grid h-8 w-8 handy:h-10 handy:w-10 shrink-0 place-items-center rounded-full border border-alarm/50 bg-alarm/10 text-alarm hover:bg-alarm/20 ${p.gesperrt ? "" : "@[860px]:ml-0"}`}>
                <Square size={12} fill="currentColor" aria-hidden />
              </button>
            )}
            <button type="button" onClick={p.onSenden} disabled={p.gesperrt || leer || p.sendet} aria-label="Senden (Enter)" title={arbeitet ? "Zwischenruf senden (Enter), wird sofort berücksichtigt" : "Senden (Enter)"}
              className={`${arbeitet ? "" : "ml-auto"} grid h-8 w-8 handy:h-10 handy:w-10 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#5ee6ff,#9b7bff)] text-[#071021] shadow-[0_0_18px_-6px_rgb(94_230_255/0.8)] transition-[filter,opacity] hover:brightness-110 disabled:opacity-30 disabled:shadow-none ${p.gesperrt || arbeitet ? "" : "@[860px]:ml-0"}`}>
              <ArrowUp size={16} strokeWidth={2.5} aria-hidden />
            </button>
            </>}
          </div>
        </div>
      </div>
    </div>
  );
});

const LEISTE_KNOPF = "flex h-8 handy:h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 handy:px-4 text-[13px] handy:text-[14px]";

/**
 * Ersetzt während eines Diktats die ganze Knopfzeile: links weg damit, rechts (wo sonst Senden sitzt) weiter.
 * Beide Knöpfe tragen Worte, ein Symbol allein war als „Abbrechen“ missverständlich.
 */
function DiktatLeiste({ d, onWeiter, onWeg }: { d: Exclude<Diktat, { phase: "aus" }>; onWeiter: () => void; onWeg: () => void }) {
  const leiste = useRef<HTMLDivElement>(null);
  // Der gedrückte Knopf verschwindet beim Wechsel; ohne neuen Fokus kämen Enter und Esc nirgends an.
  // Auf die Leiste, nicht auf einen Knopf: sonst träfe ein gehaltenes Enter nach „Fertig“ gleich „Abbrechen“
  useLayoutEffect(() => {
    const da = document.activeElement;
    if (!da || da === document.body || leiste.current?.contains(da)) leiste.current?.focus({ preventScroll: true });
  }, [d.phase]);
  const nimmtAuf = d.phase === "nimmtAuf";
  const gescheitert = d.phase === "gescheitert";
  return (
    <div ref={leiste} role="group" aria-label="Diktat" tabIndex={-1} className="flex min-w-0 flex-1 items-center gap-2 outline-none focus-visible:outline-none"
      onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && e.target === e.currentTarget && nimmtAuf) { e.preventDefault(); onWeiter(); } }}>
      <button type="button" onClick={onWeg} title={gescheitert ? undefined : "Esc"}
        className={`${LEISTE_KNOPF} border border-linie-stark text-leise hover:bg-white/[0.07] hover:text-text`}>
        <X size={14} aria-hidden />{nimmtAuf || gescheitert ? "Verwerfen" : "Abbrechen"}
      </button>
      <span className={`flex min-w-0 flex-1 items-center justify-center gap-2 text-[13px] ${gescheitert ? "text-warn" : "text-leise"}`}>
        {nimmtAuf ? <><span className="puls relative block h-2 w-2 shrink-0 rounded-full bg-alarm text-alarm" aria-hidden /><Laufzeit seit={d.seit} /></>
          : !gescheitert && <LoaderCircle size={15} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
        <span role="status" className={nimmtAuf ? "sr-only" : "truncate"}>
          {nimmtAuf ? "Aufnahme läuft" : d.phase === "fragt" ? "Mikrofon wird geöffnet" : gescheitert ? "Nicht umgewandelt" : "Wird zu Text"}
        </span>
      </span>
      {(nimmtAuf || gescheitert) && (
        <button type="button" onClick={onWeiter} title={nimmtAuf ? "Aufnahme beenden und als Text einfügen (Enter)" : undefined}
          className={`${LEISTE_KNOPF} bg-[linear-gradient(135deg,#5ee6ff,#9b7bff)] font-medium text-[#071021] hover:brightness-110`}>
          {nimmtAuf ? <><Check size={15} strokeWidth={2.5} aria-hidden />Fertig</> : <><RotateCcw size={14} aria-hidden />Erneut</>}
        </button>
      )}
    </div>
  );
}

function Laufzeit({ seit }: { seit: number }) {
  const [jetzt, setJetzt] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setJetzt(Date.now()), 500); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((jetzt - seit) / 1000));
  return <span className="font-mono text-[14px] text-text tabular-nums" aria-hidden>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

/**
 * Vorschaubild über dem Feld. Die Data-URL entsteht einmal je Bild (useMemo am Bildobjekt, das sich beim Tippen nicht ändert),
 * und memo hält die Zeile beim Tippen ganz aus dem Rendern: base64 prüfen und zusammensetzen kostet bei großen Bildern spürbar.
 */
const Vorschau = memo(function Vorschau({ b, n, onWeg, feld }: { b: EntwurfBild; n: number; onWeg: (id: string) => void; feld: RefObject<HTMLTextAreaElement | null> }) {
  const url = useMemo(() => bildUrl(b), [b]);
  return (
    <li className="relative">
      <img src={url ?? undefined} alt={`Vorschau Bild ${n}`} className="block h-14 w-14 rounded-[8px] border border-linie-stark object-cover" />
      <button type="button" onClick={() => { onWeg(b.id); feld.current?.focus(); }} aria-label={`Bild ${n} entfernen`}
        className="absolute -top-1.5 -right-1.5 grid h-5 w-5 handy:-top-2.5 handy:-right-2.5 handy:h-8 handy:w-8 place-items-center rounded-full border border-linie-stark bg-[#0d1428] text-leise hover:text-alarm">
        <X size={11} aria-hidden />
      </button>
    </li>
  );
});

/** Kleines Aufklappmenü, öffnet nach oben. Pfeiltasten wählen, Enter übernimmt, Esc schließt. */
function Auswahl<T extends string>({ label, wert, werte, zeige, onWahl, gesperrt, tipp }: {
  label: string; tipp?: string; wert: T; werte: readonly T[]; gesperrt: boolean;
  /** rgb und folge nur beim Modus: getönte Marke mit Klartext-Folge; ohne beides eine neutrale Marke */
  zeige: (w: T) => { wort: string; farbe: string; unter: string; rgb?: string; folge?: string }; onWahl: (w: T) => void;
}) {
  const [offen, setOffen] = useState(false);
  const [markiert, setMarkiert] = useState(0);
  const knopf = useRef<HTMLButtonElement>(null);
  const liste = useRef<HTMLUListElement>(null);
  const id = useId();
  const jetzt = zeige(wert);

  useEffect(() => {
    if (!offen) return;
    setMarkiert(Math.max(0, werte.indexOf(wert)));
    liste.current?.focus();
    const weg = (e: PointerEvent) => {
      if (!liste.current?.contains(e.target as Node) && !knopf.current?.contains(e.target as Node)) setOffen(false);
    };
    window.addEventListener("pointerdown", weg);
    return () => window.removeEventListener("pointerdown", weg);
  }, [offen, wert, werte]);

  const waehlen = (w: T) => { setOffen(false); knopf.current?.focus(); if (w !== wert) onWahl(w); };
  const taste = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); setOffen(false); knopf.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setMarkiert((m) => (m + 1) % werte.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setMarkiert((m) => (m - 1 + werte.length) % werte.length); }
    else if (e.key === "Home") { e.preventDefault(); setMarkiert(0); }
    else if (e.key === "End") { e.preventDefault(); setMarkiert(werte.length - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); waehlen(werte[markiert]!); }
  };

  return (
    <div className="relative min-w-0 handy:static">
      <button ref={knopf} type="button" disabled={gesperrt} aria-haspopup="listbox" aria-expanded={offen} aria-controls={offen ? id : undefined}
        aria-label={`${label}: ${jetzt.wort}${jetzt.folge ? `, ${jetzt.folge}` : ""}`} title={tipp ? `${jetzt.unter} (${tipp})` : jetzt.unter}
        onClick={() => setOffen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setOffen(true); } }}
        style={jetzt.rgb ? ({ "--a": jetzt.rgb } as CSSProperties) : undefined}
        className={`flex h-8 max-w-full items-center gap-2 rounded-full border px-3 text-[13px] handy:h-10 handy:gap-1.5 handy:px-2.5 disabled:cursor-not-allowed disabled:opacity-50 ${
          jetzt.rgb
            ? `border-[rgb(var(--a)/0.55)] font-medium hover:border-[rgb(var(--a)/0.9)] ${offen ? "bg-[rgb(var(--a)/0.24)]" : "bg-[rgb(var(--a)/0.14)] hover:bg-[rgb(var(--a)/0.2)]"}`
            : `border-linie-stark text-text hover:border-linie-stark hover:bg-white/[0.07] ${offen ? "bg-white/[0.07]" : "bg-white/[0.035]"}`}`}>
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: jetzt.farbe, boxShadow: jetzt.rgb ? `0 0 8px rgb(${jetzt.rgb} / 0.7)` : undefined }} aria-hidden />
        <span className="truncate whitespace-nowrap" style={jetzt.rgb ? { color: jetzt.farbe } : undefined}>{jetzt.wort}</span>
        {jetzt.folge && <span className="hidden whitespace-nowrap text-[12.5px] font-normal text-leise @[640px]:inline">{jetzt.folge}</span>}
        <ChevronDown size={12} className={`shrink-0 text-still handy:hidden transition-transform ${offen ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {offen && (
        <ul ref={liste} id={id} role="listbox" aria-label={label} tabIndex={-1} onKeyDown={taste}
          aria-activedescendant={`${id}-${markiert}`}
          className="glas absolute bottom-full left-0 z-30 mb-2 w-[310px] handy:right-0 handy:w-auto handy:bg-[#0f1628]! rounded-[14px]! p-1.5 shadow-[0_20px_50px_-16px_rgb(0_0_0/0.85)] outline-none">
          {werte.map((w, i) => {
            const z = zeige(w);
            return (
              <Option key={w} id={`${id}-${i}`} an={w === wert} markiert={i === markiert} onMaus={() => setMarkiert(i)} onKlick={() => waehlen(w)}>
                <span className="mt-[6px] h-2 w-2 shrink-0 rounded-full" style={{ background: z.farbe }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] text-text">{z.wort}{z.folge && <span className="ml-2 text-[12px] text-leise">{z.folge}</span>}</span>
                  <span className="block text-[12px] leading-snug text-leise">{z.unter}</span>
                </span>
              </Option>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Option({ id, an, markiert, onMaus, onKlick, children }: { id: string; an: boolean; markiert: boolean; onMaus: () => void; onKlick: () => void; children: ReactNode }) {
  return (
    <li id={id} role="option" aria-selected={an} onMouseMove={onMaus} onClick={onKlick}
      className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] px-2.5 py-2 handy:py-3 ${markiert ? "bg-glut/10 shadow-[inset_0_0_0_1px_rgb(94_230_255/0.35)]" : ""}`}>
      {children}
      <Check size={14} className={`mt-[3px] shrink-0 text-glut ${an ? "" : "invisible"}`} aria-hidden />
    </li>
  );
}
