// Schnellstart (Strg+K, überall im HQ): Befehlspalette, die Terminals in Projekten startet oder Sitzungen fortsetzt.
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquareText, Play, Sparkles, SquareTerminal, X } from "lucide-react";
import { api, useStand } from "./daten.ts";
import { vorschau } from "./design/bausteine.tsx";
import { istHandy } from "./handy.ts";
import { gehe } from "./navigation.ts";
import type { EinstellungSchluessel } from "./einstellungen.ts";
import type { ChatModell, ChatModus } from "./terminal/chat-typen.ts";
import { ordnerName, type TerminalArt, type TerminalInfo } from "./terminal/typen.ts";

const EREIGNIS = "hq-schnellstart";
export const schnellstartOeffnen = () => window.dispatchEvent(new Event(EREIGNIS));

/** Startet ein Terminal und springt in dessen Tab. Fehler erscheinen als Meldung. */
export async function terminalStarten(body: { art: TerminalArt; fortsetzen?: string; titel?: string; auftrag?: string; modell?: ChatModell; zweck?: EinstellungSchluessel; modus?: ChatModus } & ({ ordner: string; frei?: undefined } | { frei: true; ordner?: undefined })): Promise<string | null> {
  try {
    const info = await api<TerminalInfo>("/api/terminals", { method: "POST", json: body });
    gehe("terminals", { tab: info.id });
    return info.id;
  } catch (e) {
    vorschau((e as Error).message || "Das Terminal konnte nicht gestartet werden.");
    return null;
  }
}

/** Öffnet die Sitzung als Chat-Tab: ein schon laufender Tab dieser Sitzung wird nur angezeigt, sonst wird sie fortgesetzt. */
export async function sitzungOeffnen(s: { id: string; cwd?: string | null; titel?: string | null }): Promise<string | null> {
  if (!s.cwd) { vorschau("Zu dieser Sitzung ist kein Arbeitsordner bekannt, deshalb lässt sie sich nicht fortsetzen."); return null; }
  try {
    const da = (await api<TerminalInfo[]>("/api/terminals")).find((t) => t.sitzung === s.id && t.laeuft);
    if (da) { gehe("terminals", { tab: da.id }); return da.id; }
  } catch { /* ohne Liste einfach fortsetzen */ }
  return terminalStarten({ art: "chat", ordner: s.cwd, fortsetzen: s.id, ...(s.titel ? { titel: s.titel } : {}) });
}

// Unscharfe Suche: Teilfolge, Groß-/Kleinschreibung egal. Zusammenhängende Treffer und frühe Lage zählen mehr.
export function treffer(frage: string, text: string): number | null {
  const q = frage.toLowerCase().replace(/\s+/g, "");
  if (!q) return 0;
  const t = text.toLowerCase();
  const sub = t.indexOf(q);
  if (sub !== -1) return 1000 - sub;
  let pos = 0, luecken = 0, letzte = -1;
  for (const c of q) {
    const i = t.indexOf(c, pos);
    if (i === -1) return null;
    if (letzte !== -1 && i !== letzte + 1) luecken++;
    letzte = i; pos = i + 1;
  }
  return 500 - luecken * 10 - letzte;
}

type Eintrag =
  | { schluessel: string; art: "projekt"; label: string; unter: string; pfad: string; wert: number }
  | { schluessel: string; art: "sitzung"; label: string; unter: string; id: string; cwd: string; titel?: string; wert: number }
  | { schluessel: string; art: "frei"; label: string; unter: string; wert: number };

const ortVon = (e: Eintrag) => (e.art === "projekt" ? ordnerName(e.pfad) : e.art === "sitzung" ? ordnerName(e.cwd) : "freien Ordner");

export function Schnellstart() {
  return <Suspense fallback={null}><Palette /></Suspense>;
}

function Palette() {
  const stand = useStand();
  const [offen, setOffen] = useState(false);
  const [frage, setFrage] = useState("");
  const [auswahl, setAuswahl] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const eingabe = useRef<HTMLInputElement>(null);
  const liste = useRef<HTMLUListElement>(null);
  const davor = useRef<HTMLElement | null>(null);
  const gestartet = useRef(false);

  const oeffnen = () => {
    setOffen((o) => {
      if (!o) { davor.current = document.activeElement as HTMLElement | null; gestartet.current = false; setFrage(""); setAuswahl(0); }
      return true;
    });
  };
  const schliessen = () => {
    setOffen(false);
    if (!gestartet.current) davor.current?.focus?.();
  };

  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault(); e.stopPropagation();
        setOffen((o) => {
          if (o) { if (!gestartet.current) davor.current?.focus?.(); return false; }
          davor.current = document.activeElement as HTMLElement | null; gestartet.current = false; setFrage(""); setAuswahl(0);
          return true;
        });
      }
    };
    window.addEventListener("keydown", taste, true);
    window.addEventListener(EREIGNIS, oeffnen);
    return () => { window.removeEventListener("keydown", taste, true); window.removeEventListener(EREIGNIS, oeffnen); };
  }, []);

  useEffect(() => { if (offen && !istHandy()) eingabe.current?.focus(); }, [offen]);

  const alle = useMemo<Eintrag[]>(() => {
    const projekte = stand.projekte.filter((p) => !p.archiviert).toSorted((a, b) => (b.geaendert ?? 0) - (a.geaendert ?? 0));
    const sitzungen = stand.sitzungen.filter((s) => s.cwd).toSorted((a, b) => (b.ende ?? 0) - (a.ende ?? 0)).slice(0, 8);
    const aus: Eintrag[] = [{ schluessel: "frei", art: "frei", label: "Neuer Chat", unter: "Ohne Projekt, im freien Ordner", wert: 0 }];
    for (const p of projekte) aus.push({ schluessel: `p:${p.pfad}`, art: "projekt", label: `Claude in ${p.name}`, unter: p.pfad, pfad: p.pfad, wert: 0 });
    for (const s of sitzungen) aus.push({ schluessel: `s:${s.id}`, art: "sitzung", label: `Fortsetzen: ${s.titel ?? "Ohne Titel"}`, unter: s.cwd!, id: s.id, cwd: s.cwd!, ...(s.titel ? { titel: s.titel } : {}), wert: 0 });
    return aus;
  }, [stand.projekte, stand.sitzungen]);

  const gefiltert = useMemo(() => {
    const aus: Eintrag[] = [];
    alle.forEach((e, i) => {
      const w = treffer(frage, e.label);
      if (w !== null) aus.push({ ...e, wert: w - i * 0.001 + (e.art === "projekt" ? 5 : 0) });
    });
    return frage.trim() ? aus.sort((a, b) => b.wert - a.wert).slice(0, 40) : aus;
  }, [alle, frage]);

  useEffect(() => { setAuswahl(0); }, [frage]);
  useEffect(() => { liste.current?.querySelector(`[data-nr="${auswahl}"]`)?.scrollIntoView({ block: "nearest" }); }, [auswahl]);

  if (!offen) return null;

  const starte = async (e: Eintrag, art: TerminalArt = "chat") => {
    if (laeuft) return;
    setLaeuft(true);
    gestartet.current = true;
    const id = e.art === "frei"
      ? await terminalStarten({ art, frei: true })
      : e.art === "projekt"
      ? await terminalStarten({ art, ordner: e.pfad })
      : await terminalStarten({ art: art === "powershell" ? "chat" : art, ordner: e.cwd, fortsetzen: e.id, ...(e.titel ? { titel: e.titel } : {}) });
    setLaeuft(false);
    if (id) setOffen(false);
    else gestartet.current = false;
  };

  const taste = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); schliessen(); }
    else if (ev.key === "ArrowDown") { ev.preventDefault(); setAuswahl((a) => Math.min(a + 1, gefiltert.length - 1)); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); setAuswahl((a) => Math.max(a - 1, 0)); }
    else if (ev.key === "Enter") { ev.preventDefault(); const e = gefiltert[auswahl]; if (e) void starte(e, ev.altKey ? "powershell" : ev.shiftKey ? "claude" : "chat"); }
    else if (ev.key === "Tab") { ev.preventDefault(); eingabe.current?.focus(); } // Fokusfalle: nur das Eingabefeld nimmt den Fokus
  };

  const aktiv = gefiltert[auswahl];
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-[#04070f]/70 px-4 pt-[14vh] backdrop-blur-sm handy:px-2 handy:pt-2"
      onMouseDown={(e) => { if (e.target === e.currentTarget) schliessen(); }}>
      <div role="dialog" aria-modal="true" aria-label="Schnellstart" onKeyDown={taste}
        className="glas w-full max-w-[640px] overflow-hidden rounded-[20px]! shadow-[0_30px_80px_-20px_rgb(0_0_0/0.7)]">
        <div className="flex items-center gap-3 border-b border-linie px-5">
          <Sparkles size={17} className="shrink-0 text-glut" aria-hidden />
          <input ref={eingabe} value={frage} onChange={(e) => setFrage(e.target.value)} placeholder="Projekt oder Sitzung suchen"
            role="combobox" aria-expanded="true" aria-controls="schnellstart-liste" aria-activedescendant={aktiv ? `schnellstart-${auswahl}` : undefined}
            aria-label="Schnellstart durchsuchen" autoComplete="off" spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-text outline-none focus-visible:outline-none placeholder:text-still" />
          <kbd className="rounded-md border border-linie px-1.5 py-0.5 text-[11px] text-leise handy:hidden">Esc</kbd>
          <button type="button" onClick={schliessen} aria-label="Schließen" className="-mr-3 hidden h-11 w-11 shrink-0 place-items-center text-leise handy:grid"><X size={19} aria-hidden /></button>
        </div>
        <ul ref={liste} id="schnellstart-liste" role="listbox" aria-label="Ergebnisse" className="max-h-[46vh] handy:max-h-[calc(var(--hoehe,100dvh)-6rem)] overflow-y-auto p-2">
          {gefiltert.length === 0 && <li className="px-4 py-8 text-center text-[14px] text-leise">Nichts gefunden.</li>}
          {gefiltert.map((e, i) => (
            <li key={e.schluessel} id={`schnellstart-${i}`} data-nr={i} role="option" aria-selected={i === auswahl}
              onMouseMove={() => setAuswahl(i)} onClick={() => void starte(e)}
              className={`group flex cursor-pointer items-center gap-3 rounded-[12px] px-3 py-2.5 ${i === auswahl ? "bg-glut/10" : ""}`}>
              {e.art === "sitzung" ? <Play size={16} className="shrink-0 text-violett" aria-hidden />
                : <MessageSquareText size={16} className="shrink-0 text-glut" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-text">{e.label}</span>
                <span className="block truncate text-[12px] text-leise">{e.unter}</span>
              </span>
              <button type="button" tabIndex={-1} title={`Claude im Terminal in ${ortVon(e)} (Umschalt+Enter)`}
                aria-label={`Claude im Terminal in ${ortVon(e)} starten`}
                onClick={(ev) => { ev.stopPropagation(); void starte(e, "claude"); }}
                className={`flex h-7 items-center gap-1.5 rounded-full border border-linie px-2.5 handy:hidden text-[12px] text-leise hover:border-linie-stark hover:text-text ${i === auswahl ? "" : "opacity-0 group-hover:opacity-100"}`}>
                <Sparkles size={12} aria-hidden />Im Terminal
              </button>
              {e.art !== "sitzung" && (
                <button type="button" tabIndex={-1} title={`PowerShell in ${ortVon(e)} (Alt+Enter)`} aria-label={`PowerShell in ${ortVon(e)} starten`}
                  onClick={(ev) => { ev.stopPropagation(); void starte(e, "powershell"); }}
                  className={`flex h-7 items-center gap-1.5 rounded-full border border-linie px-2.5 handy:hidden text-[12px] text-leise hover:border-linie-stark hover:text-text ${i === auswahl ? "" : "opacity-0 group-hover:opacity-100"}`}>
                  <SquareTerminal size={12} aria-hidden />PowerShell
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-4 border-t border-linie px-5 py-2.5 handy:hidden text-[12px] text-leise">
          <span><kbd className="text-text">Enter</kbd> Claude-Chat</span>
          <span><kbd className="text-text">Umschalt+Enter</kbd> Claude im Terminal</span>
          <span><kbd className="text-text">Alt+Enter</kbd> PowerShell</span>
          <span className="hidden sm:inline"><kbd className="text-text">↑ ↓</kbd> wählen</span>
          {laeuft && <span className="ml-auto text-glut">Startet</span>}
        </div>
      </div>
    </div>
  );
}
