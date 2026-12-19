// Ein echtes xterm, das sich per WebSocket an ein Server-Terminal hängt.
// Beim Verbinden spielt der Server den Puffer ein (verlauf), danach kommt die Ausgabe live.
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import type { TerminalInfo } from "./typen.ts";

export const THEMA = {
  background: "#080d1a",
  foreground: "#dce3fa",
  cursor: "#5ee6ff",
  cursorAccent: "#080d1a",
  selectionBackground: "#2a4a6688",
  black: "#1b2440", brightBlack: "#5d6889",
  red: "#ff5c7a", brightRed: "#ff8aa0",
  green: "#4be3a1", brightGreen: "#86f0c3",
  yellow: "#ffb547", brightYellow: "#ffd08a",
  blue: "#5b8cff", brightBlue: "#8fb0ff",
  magenta: "#9b7bff", brightMagenta: "#c0a9ff",
  cyan: "#5ee6ff", brightCyan: "#a2f1ff",
  white: "#dce3fa", brightWhite: "#ffffff",
};

interface Props {
  id: string;
  aktiv: boolean;
  /** Zähler: bei jeder Änderung bekommt das Terminal den Fokus, wenn es aktiv ist */
  fokus: number;
  laeuft: boolean;
  onInfo: (info: TerminalInfo) => void;
  onEnde: (code: number | null) => void;
  onWeg: () => void;
}

export function Xterm({ id, aktiv, fokus, laeuft, onInfo, onEnde, onWeg }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const groesseSenden = useRef<() => void>(() => {});
  const neuVerbinden = useRef<() => void>(() => {});
  const lief = useRef(laeuft);
  const aktivRef = useRef(aktiv);
  const rueckruf = useRef({ onInfo, onEnde, onWeg });
  const [verbunden, setVerbunden] = useState(true);
  useEffect(() => { aktivRef.current = aktiv; rueckruf.current = { onInfo, onEnde, onWeg }; });

  useEffect(() => {
    const t = new Terminal({
      theme: THEMA, fontFamily: "'IBM Plex Mono', monospace", fontSize: 14, lineHeight: 1.35, cursorBlink: true,
      allowProposedApi: true, scrollback: 5000,
    });
    term.current = t;
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(host.current!);
    try {
      const w = new WebglAddon();
      w.onContextLoss(() => w.dispose());
      t.loadAddon(w);
    } catch (e) { console.warn("WebGL nicht verfügbar, xterm nutzt den Standard-Renderer.", e); }

    let ende = false;
    let ws: WebSocket | null = null;
    let versuche = 0;
    let neuTimer: ReturnType<typeof setTimeout> | undefined;
    let groesseTimer: ReturnType<typeof setTimeout> | undefined;
    let fitFrame = 0;

    const anpassen = () => {
      const el = host.current;
      if (!el || el.clientWidth < 10 || el.clientHeight < 10) return;
      try { fit.fit(); } catch { /* noch nicht sichtbar */ }
    };
    const senden = (n: object) => { if (ws?.readyState === 1) ws.send(JSON.stringify(n)); };
    const groesseJetzt = () => senden({ typ: "groesse", cols: t.cols, rows: t.rows });
    groesseSenden.current = () => { anpassen(); groesseJetzt(); };
    // Nach jedem fit entprellt melden
    t.onResize(() => { clearTimeout(groesseTimer); groesseTimer = setTimeout(groesseJetzt, 80); });
    const ro = new ResizeObserver(() => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(anpassen); });
    ro.observe(host.current!);
    void document.fonts?.ready.then(anpassen);

    t.onData((d) => senden({ typ: "eingabe", daten: d }));

    // Strg+C kopiert nur mit Auswahl (sonst geht es an die Shell), Strg+V fügt ein.
    // Rückgabe false = xterm ignoriert die Taste; das Einfügen übernimmt dann das native paste-Ereignis von xterm (term.paste).
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey || e.altKey) return true;
      const k = e.key.toLowerCase();
      if (k === "c" && t.hasSelection()) {
        void navigator.clipboard?.writeText(t.getSelection()).catch(() => {});
        t.clearSelection();
        return false;
      }
      if (k === "v") return false;
      return true;
    });

    const verbinden = () => {
      const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/terminals/${id}/ws`);
      ws = s;
      s.onopen = () => { versuche = 0; setVerbunden(true); anpassen(); groesseJetzt(); };
      s.onmessage = (ev) => {
        if (ws !== s) return;
        let n: { typ?: string; daten?: string; info?: TerminalInfo; code?: number | null };
        try { n = JSON.parse(String(ev.data)); } catch { return; }
        if (n.typ === "verlauf") {
          // Nach einem Wiederverbinden steht der ganze Puffer erneut an: vorher leeren, damit nichts doppelt erscheint
          t.reset();
          if (n.daten) t.write(n.daten);
          if (n.info) rueckruf.current.onInfo(n.info);
          if (aktivRef.current) t.focus();
        } else if (n.typ === "ausgabe" && n.daten) t.write(n.daten);
        else if (n.typ === "ende") {
          t.write(`\r\n\x1b[38;2;138;150;184m[Prozess beendet${n.code != null ? `, Code ${n.code}` : ""}]\x1b[0m\r\n`);
          rueckruf.current.onEnde(n.code ?? null);
        } else if (n.typ === "info" && n.info) rueckruf.current.onInfo(n.info);
      };
      s.onclose = (ev) => {
        if (ws === s) setVerbunden(false);
        if (ende || ws !== s) return;
        if (ev.code === 4404) { rueckruf.current.onWeg(); return; }
        const warte = Math.min(8000, 400 * 2 ** versuche++);
        neuTimer = setTimeout(verbinden, warte);
      };
    };
    // Nach „Fortsetzen“ gehört die Verbindung noch zum alten Prozess-Objekt im Server: sauber neu verbinden
    neuVerbinden.current = () => { clearTimeout(neuTimer); const alt = ws; versuche = 0; verbinden(); alt?.close(); };
    anpassen();
    // Im nächsten Tick verbinden: Das doppelte Einhängen im Dev-Modus schließt sonst eine halb offene Verbindung
    neuTimer = setTimeout(verbinden, 0);
    if (aktivRef.current) requestAnimationFrame(() => t.focus());

    return () => {
      ende = true;
      clearTimeout(neuTimer); clearTimeout(groesseTimer); cancelAnimationFrame(fitFrame);
      ro.disconnect();
      ws?.close();
      groesseSenden.current = () => {};
      neuVerbinden.current = () => {};
      t.dispose();
      term.current = null;
    };
  }, [id]);

  useEffect(() => { if (aktiv) term.current?.focus(); }, [aktiv, fokus]);
  // Fortsetzen startet einen neuen Prozess mit Standardgröße; die neue Verbindung meldet die Größe beim Öffnen
  useEffect(() => {
    if (laeuft && !lief.current) neuVerbinden.current();
    lief.current = laeuft;
  }, [laeuft]);

  return (
    <div className="relative h-full w-full">
      <div ref={host} className="h-full w-full" data-testid="xterm-host" />
      {!verbunden && (
        <div className="pointer-events-none absolute top-2 right-3 rounded-full border border-warn/40 bg-[#080d1a]/90 px-3 py-1 text-[12px] text-warn" role="status">
          Verbindung getrennt, verbinde neu
        </div>
      )}
    </div>
  );
}
