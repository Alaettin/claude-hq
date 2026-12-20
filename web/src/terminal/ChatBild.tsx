// Bildkarte im Chat: Fortschritt, Ergebnis und Fehler des HQ-Bildwerkzeugs (mcp__hq__bild).
// Das Bild kommt nur von /api/bilder/<UUID> (gleiche Herkunft), nie von einer fremden Adresse.
import { useEffect, useRef, useState } from "react";
import { ChevronRight, Download, ImageOff, Sparkles, TriangleAlert } from "lucide-react";
import type { BildSchritt, BildStand, WerkzeugEintrag } from "./chat-typen.ts";
import { Grossansicht } from "./ChatBilder.tsx";

const ID = /^[0-9a-f-]{36}$/;
const STUFEN = ["Verbinden", "Zeichnen", "Speichern", "Fertig"] as const;
const STUFE: Record<BildSchritt, number> = { start: 0, verbindet: 0, zeichnet: 1, speichert: 2, fertig: 3, fehler: 0 };
const TEXT: Record<"start" | "verbindet" | "zeichnet" | "speichert", string> = {
  start: "Verbinde mit ChatGPT", verbindet: "Verbinde mit ChatGPT", zeichnet: "Bild wird gezeichnet", speichert: "Bild wird gespeichert",
};

const sek = (ms: number) => `${Math.max(0, Math.round(ms / 100) / 10).toFixed(1).replace(".", ",")} s`;

function kuerzen(t: string, n = 140) { return t.length > n ? `${t.slice(0, n - 1)}…` : t; }

export function ChatBildKarte({ e }: { e: WerkzeugEintrag }) {
  const prompt = typeof e.eingabe?.prompt === "string" ? e.eingabe.prompt : "";
  const nameEin = typeof e.eingabe?.name === "string" && e.eingabe.name ? e.eingabe.name : "bild";
  // Ohne bild (Server hat noch nichts gemeldet) zählt die Zeit ab dem Werkzeug-Eintrag
  const bild: BildStand = e.bild ?? { schritt: "start", start: e.zeit, dauer: null, modell: "gpt-image-2", id: null, name: nameEin, fehler: null };
  const start = bild.start;
  if (e.fertig && !e.bild && !e.fehler) return <Fehler text="Bild nicht mehr verfügbar" prompt={prompt} />;
  if (bild.schritt === "fehler" || (e.fertig && e.fehler && !e.bild)) {
    return <Fehler text={bild.fehler ?? (typeof e.ergebnis === "string" && e.ergebnis ? e.ergebnis : "unbekannter Fehler")} prompt={prompt} />;
  }
  if (bild.schritt === "fertig") return <Fertig bild={bild} prompt={prompt} />;
  return <Laeuft bild={bild} start={start} prompt={prompt} />;
}

function Prompt({ text }: { text: string }) {
  const [offen, setOffen] = useState(false);
  if (!text) return null;
  return (
    <div className="mt-2 text-[12.5px] text-still">
      <button type="button" aria-expanded={offen} onClick={() => setOffen(!offen)} className="group flex items-center gap-1 rounded-[4px] hover:text-leise">
        <ChevronRight size={12} className={`transition-transform ${offen ? "rotate-90" : ""}`} aria-hidden />Prompt
      </button>
      {offen && <p className="mt-1 max-w-[60ch] whitespace-pre-wrap break-words text-leise">{text}</p>}
    </div>
  );
}

function Rahmen({ children }: { children: React.ReactNode }) {
  return <div className="my-1.5 w-full max-w-[500px] rounded-[12px] border border-linie-stark bg-flaeche/70 p-3 shadow-[inset_3px_0_0_rgb(94_230_255/0.45)]" data-testid="bild-karte">{children}</div>;
}

function Laeuft({ bild, start, prompt }: { bild: BildStand; start: number; prompt: string }) {
  const [jetzt, setJetzt] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setJetzt(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const stufe = STUFE[bild.schritt];
  const text = TEXT[bild.schritt as keyof typeof TEXT] ?? TEXT.start;
  return (
    <Rahmen>
      <p className="flex items-center gap-2 text-[14px] font-semibold text-text">
        <Sparkles size={14} className="shrink-0 text-glut" aria-hidden />Bild wird mit ChatGPT {bild.modell} erstellt
      </p>
      <div role="status" className="mt-1 flex items-baseline justify-between gap-3 text-[13px] text-leise">
        <span>{text}</span>
        <span className="zahl text-still">{Math.max(0, Math.floor((jetzt - start) / 1000))} s</span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5" role="progressbar" aria-label="Fortschritt der Bilderzeugung" aria-valuemin={0} aria-valuemax={STUFEN.length} aria-valuenow={stufe} aria-valuetext={text}>
        {STUFEN.map((s, i) => (
          <div key={s} className="min-w-0">
            <div className={`h-1.5 rounded-full ${i < stufe ? "bg-glut shadow-[0_0_8px_rgb(94_230_255/0.5)]" : i === stufe ? "schimmer bg-glut/35" : "bg-linie-stark"}`} />
            <span className={`mt-1 block truncate text-[10.5px] ${i <= stufe ? "text-leise" : "text-still"}`}>{s}</span>
          </div>
        ))}
      </div>
      <div className="schimmer mt-3 grid aspect-[3/2] w-full place-items-center rounded-[8px] border border-dashed border-linie-stark bg-tiefsee/60" aria-hidden>
        <ImageOff size={22} className="text-still/60" />
      </div>
      <Prompt text={prompt} />
    </Rahmen>
  );
}

function Fertig({ bild, prompt }: { bild: BildStand; prompt: string }) {
  const [gross, setGross] = useState(false);
  const knopf = useRef<HTMLButtonElement>(null);
  if (!bild.id || !ID.test(bild.id)) return <Fehler text="Bild nicht darstellbar" prompt={prompt} />;
  const url = `/api/bilder/${bild.id}`;
  const dl = `${url}?download=1&name=${encodeURIComponent(bild.name)}`;
  const alt = prompt ? kuerzen(prompt) : "Von Claude erzeugtes Bild";
  const zu = () => { setGross(false); knopf.current?.focus(); };
  return (
    <Rahmen>
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-[12.5px] text-leise">
          <Sparkles size={13} className="shrink-0 text-glut" aria-hidden />
          <span className="truncate">Erstellt mit ChatGPT {bild.modell}{bild.dauer !== null && <span className="zahl"> · {sek(bild.dauer)}</span>}</span>
        </p>
        <a href={dl} download aria-label={`Bild herunterladen (${bild.name})`} title="Herunterladen"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-linie-stark text-leise hover:border-glut/60 hover:text-text">
          <Download size={14} aria-hidden />
        </a>
      </div>
      <button ref={knopf} type="button" onClick={() => setGross(true)} aria-label="Bild vergrößern" className="mt-2 block max-w-full rounded-[8px]">
        <img src={url} alt={alt} className="block max-h-[480px] max-w-full rounded-[8px] border border-linie-stark object-contain" />
      </button>
      <Prompt text={prompt} />
      {gross && <Grossansicht url={url} n={1} label={alt} onZu={zu} download={{ href: dl }} />}
    </Rahmen>
  );
}

function Fehler({ text, prompt }: { text: string; prompt: string }) {
  return (
    <div className="my-1.5 max-w-[560px]" data-testid="bild-fehler">
      <p className="flex items-start gap-2 text-[14px] text-alarm" role="alert">
        <TriangleAlert size={14} className="mt-[3px] shrink-0" aria-hidden />Bild konnte nicht erstellt werden: {text}
      </p>
      <Prompt text={prompt} />
    </div>
  );
}
