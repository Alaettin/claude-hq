// Chat-Tab: Claude als Gesprächsverlauf statt als Terminal, verbunden per WebSocket wie Xterm.
// Beim Verbinden kommt der ganze Stand (verlauf), danach einzelne Operationen. Die werden je Bildschirmbild gebündelt.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, MessagesSquare } from "lucide-react";
import { vorschau } from "../design/bausteine.tsx";
import { uhrzeit } from "../format.ts";
import { istHandy } from "../handy.ts";
import { BILDER_MAX, naechsterModus, type ChatModell, type ChatModus, type ChatVomClient, type ChatVomServer, type FreigabeAntwort } from "./chat-typen.ts";
import { anwenden, ausVerlauf, darfEnterFreigeben, findeKarte, gruppiere, istAgentAufruf, LEER, offeneFreigabe, SCHONFRIST_MS, vorfahren, wartendeWerkzeuge, type ChatOp, type ChatStand } from "./chat-zustand.ts";
import { SPRUNG_EREIGNIS, type SprungWunsch } from "./chat-sprung.ts";
import { AgentKarte, SprungKontext, type Sprung } from "./ChatAgent.tsx";
import { ChatEingabe, MODUS } from "./ChatEingabe.tsx";
import { bildAufbereiten, BildFehler } from "./bild.ts";
import * as diktat from "./diktat.ts";
import * as entwurf from "./entwurf.ts";
import { EintragAnsicht } from "./ChatEintraege.tsx";
import { Freigabe } from "./ChatFreigabe.tsx";
import { ordnerName, type TerminalInfo } from "./typen.ts";

interface Props {
  id: string;
  aktiv: boolean;
  /** Zähler: bei jeder Änderung bekommt das Eingabefeld den Fokus, wenn der Bereich aktiv ist */
  fokus: number;
  laeuft: boolean;
  onInfo: (info: TerminalInfo) => void;
  onEnde: (code: number | null) => void;
  onWeg: () => void;
}

type VomServer = ChatVomServer | { typ: "info"; info: TerminalInfo } | { typ: "ende"; code?: number | null };

/** So lange wartet die Seite auf die Quittung des Servers, danach ist die Eingabe wieder frei und der Entwurf bleibt */
const QUITTUNG_FRIST_MS = 10_000;

const istInfo =(x: unknown): x is TerminalInfo => !!x && typeof x === "object" && typeof (x as TerminalInfo).id === "string";

export function Chat({ id, aktiv, fokus, laeuft, onInfo, onEnde, onWeg }: Props) {
  const [stand, setStand] = useState<ChatStand>(LEER);
  const [geladen, setGeladen] = useState(false);
  const [verbunden, setVerbunden] = useState(true);
  const [info, setInfo] = useState<TerminalInfo | null>(null);
  // Entwurf liegt außerhalb von React: übersteht Ansichts- und Tab-Wechsel (und Neuladen, der Text)
  const { text, bilder } = entwurf.useEntwurf(id);
  const setText = useCallback((t: string) => entwurf.textSetzen(id, t), [id]);
  // Bilder in Arbeit: nur zur Anzeige und zum Sperren des Sendens; gezählt wird in entwurf.platzReservieren
  const [beschaeftigt, setBeschaeftigt] = useState(0);
  // Nachricht, auf deren Quittung (angenommen oder abgelehnt) wir warten; der Entwurf bleibt bis dahin stehen
  const wartet = useRef<{ id: string; text: string; bildIds: string[]; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [sendet, setSendet] = useState(false);
  const quittungEnde = useCallback(() => {
    const w = wartet.current;
    if (!w) return null;
    clearTimeout(w.timer);
    wartet.current = null;
    setSendet(false);
    return w;
  }, []);
  const quittiert = useCallback((nid: string, grund: string | null) => {
    if (wartet.current?.id !== nid) return;
    const w = quittungEnde()!;
    if (grund === null) entwurf.abgeschickt(id, w.text, w.bildIds);
    else vorschau(`Nachricht nicht gesendet: ${grund}`);
  }, [id, quittungEnde]);
  useEffect(() => () => { quittungEnde(); }, [id, quittungEnde]);
  const [unten, setUnten] = useState(true);
  const [ansage, setAnsage] = useState("");
  const [sprung, setSprung] = useState<Sprung>({ n: 0, ziel: null, weg: new Set() });
  const [meldung, setMeldung] = useState("");

  const senderRef = useRef<(n: ChatVomClient) => boolean>(() => false);
  const neuVerbinden = useRef<() => void>(() => {});
  const rueckruf = useRef({ onInfo, onEnde, onWeg });
  const lief = useRef(laeuft);
  const feld = useRef<HTMLTextAreaElement>(null);
  const rolle = useRef<HTMLDivElement>(null);
  const untenRef = useRef(true);
  // Was beim Beantworten von Fragen gesendet wurde, damit die zugeklappte Zeile es zeigen kann (stabil je id)
  const gesendet = useRef(new Map<string, Record<string, string>>());
  useEffect(() => { rueckruf.current = { onInfo, onEnde, onWeg }; });
  const eintraegeRef = useRef(stand.eintraege);
  eintraegeRef.current = stand.eintraege;

  // Klick auf einen Lauf in der Team-Leiste: passende Karte aufklappen und hinscrollen
  useEffect(() => {
    let aus: ReturnType<typeof setTimeout> | undefined;
    const hin = (ev: Event) => {
      const w = (ev as CustomEvent<SprungWunsch>).detail;
      if (w.tab !== id) return;
      const ziel = findeKarte(eintraegeRef.current, w);
      if (!ziel) {
        setMeldung("Dieser Lauf steht nicht mehr im Verlauf");
        clearTimeout(aus); aus = setTimeout(() => setMeldung(""), 3500);
        return;
      }
      setSprung((s) => ({ n: s.n + 1, ziel, weg: new Set(vorfahren(eintraegeRef.current, ziel)) }));
    };
    window.addEventListener(SPRUNG_EREIGNIS, hin);
    return () => { window.removeEventListener(SPRUNG_EREIGNIS, hin); clearTimeout(aus); };
  }, [id]);

  useEffect(() => {
    let ende = false;
    let ws: WebSocket | null = null;
    let versuche = 0;
    let neuTimer: ReturnType<typeof setTimeout> | undefined;
    let schlange: ChatOp[] = [];
    let bild = 0;

    const abarbeiten = () => { bild = 0; const ops = schlange; schlange = []; setStand((s) => anwenden(s, ops)); };
    senderRef.current = (n) => { if (ws?.readyState !== 1) return false; ws.send(JSON.stringify(n)); return true; };

    const verbinden = () => {
      const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/terminals/${id}/ws`);
      ws = s;
      s.onopen = () => { versuche = 0; setVerbunden(true); };
      s.onmessage = (ev) => {
        if (ws !== s) return;
        let n: VomServer;
        try { n = JSON.parse(String(ev.data)); } catch { return; }
        if (n.typ === "verlauf") {
          // Ersetzt alles: Was noch in der Schlange steht, gehört zum alten Stand
          schlange = []; cancelAnimationFrame(bild); bild = 0;
          setStand(ausVerlauf(n.chat?.eintraege ?? [], n.chat?.zustand ?? LEER.zustand));
          setGeladen(true);
          if (istInfo(n.info)) { setInfo(n.info); rueckruf.current.onInfo(n.info); }
        } else if (n.typ === "chat") {
          schlange.push(n);
          if (!bild) bild = requestAnimationFrame(abarbeiten);
        } else if (n.typ === "info" && istInfo(n.info)) { setInfo(n.info); rueckruf.current.onInfo(n.info); }
        else if (n.typ === "angenommen") quittiert(n.id, null);
        else if (n.typ === "abgelehnt") quittiert(n.id, n.grund);
        else if (n.typ === "ende") rueckruf.current.onEnde(n.code ?? null);
      };
      s.onclose = (ev) => {
        if (ws === s) {
          setVerbunden(false);
          // Ohne Quittung weiß niemand, ob die Nachricht ankam: der Entwurf bleibt, die Eingabe ist wieder frei
          if (quittungEnde()) vorschau("Verbindung getrennt, die Nachricht ist nicht bestätigt und bleibt im Feld");
        }
        if (ende || ws !== s) return;
        if (ev.code === 4404) { rueckruf.current.onWeg(); return; }
        const warte = Math.min(8000, 400 * 2 ** versuche++);
        neuTimer = setTimeout(verbinden, warte);
      };
    };
    neuVerbinden.current = () => { clearTimeout(neuTimer); const alt = ws; versuche = 0; verbinden(); alt?.close(); };
    // Im nächsten Tick verbinden: Das doppelte Einhängen im Dev-Modus schließt sonst eine halb offene Verbindung
    neuTimer = setTimeout(verbinden, 0);

    return () => {
      ende = true;
      clearTimeout(neuTimer); cancelAnimationFrame(bild);
      ws?.close();
      senderRef.current = () => false;
      neuVerbinden.current = () => {};
    };
  }, [id, quittiert, quittungEnde]);

  // Fortsetzen startet einen neuen Prozess: neu verbinden, damit die Verbindung zum neuen gehört
  useEffect(() => {
    if (laeuft && !lief.current) neuVerbinden.current();
    lief.current = laeuft;
  }, [laeuft]);

  // Am Handy nie von selbst: Der Fokus klappt die Bildschirmtastatur auf und verdeckt den halben Verlauf
  useEffect(() => { if (aktiv && laeuft && !istHandy()) feld.current?.focus({ preventScroll: true }); }, [aktiv, fokus, laeuft]);

  // Mitscrollen nur, solange man unten steht
  const scrollen = () => {
    const el = rolle.current;
    if (!el) return;
    const jetzt = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    untenRef.current = jetzt;
    setUnten(jetzt);
  };
  const nachUnten = useCallback((weich = false) => {
    const el = rolle.current;
    if (!el) return;
    const sanft = weich && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: sanft ? "smooth" : "auto" });
    untenRef.current = true;
    setUnten(true);
  }, []);
  useLayoutEffect(() => { if (untenRef.current) rolle.current?.scrollTo({ top: rolle.current.scrollHeight }); }, [stand.eintraege]);
  // Klappt die Bildschirmtastatur auf, schrumpft der Verlauf: Wer unten stand, bleibt unten
  useEffect(() => {
    const el = rolle.current;
    if (!el || !istHandy()) return;
    const ro = new ResizeObserver(() => { if (untenRef.current) el.scrollTo({ top: el.scrollHeight }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const senden = useCallback((n: ChatVomClient) => senderRef.current(n), []);
  const freigeben = useCallback((fid: string, antwort: FreigabeAntwort, antworten?: Record<string, string>) => {
    if (antworten) gesendet.current.set(fid, antworten);
    senden(antworten ? { typ: "freigabe", id: fid, antwort, antworten } : { typ: "freigabe", id: fid, antwort });
    if (!istHandy()) requestAnimationFrame(() => feld.current?.focus({ preventScroll: true }));
  }, [senden]);

  const offen = offeneFreigabe(stand.eintraege);
  const wartend = useMemo(() => wartendeWerkzeuge(stand.eintraege), [stand.eintraege]);
  const { arbeitet } = stand.zustand;
  const gesperrt = !laeuft;

  // Zuletzt angeforderter Modus: Zwei schnelle Umschalt+Tab vor dem Echo des Servers gehen so zwei Schritte weiter
  const modusZiel = useRef<ChatModus>(stand.zustand.modus);
  useEffect(() => { modusZiel.current = stand.zustand.modus; }, [stand.zustand.modus]);

  // Sparsame Ansagen für Screenreader: Antwort fertig, Freigabe nötig
  const warArbeit = useRef(false);
  useEffect(() => {
    if (warArbeit.current && !arbeitet) setAnsage("Claude ist fertig.");
    warArbeit.current = arbeitet;
  }, [arbeitet]);
  const offenId = offen?.id;
  // Seit wann diese Freigabe das Ziel von Enter ist (Wechsel startet die Frist neu) und wann ein Enter zuletzt etwas bewirkt hat:
  // Enter erlaubt erst nach einer Schonfrist, damit ein Enter vom Senden oder ein Doppeltipp nichts freigibt
  const zielSeit = useRef<{ id: string; seit: number } | null>(null);
  const letztesEnter = useRef<number | null>(null);
  useEffect(() => {
    if (!offenId) zielSeit.current = null;
    else if (zielSeit.current?.id !== offenId) zielSeit.current = { id: offenId, seit: performance.now() };
    if (offen) setAnsage(offen.werkzeug === "AskUserQuestion" ? "Claude hat eine Frage." : offen.werkzeug === "ExitPlanMode" ? "Claude legt einen Plan zur Abnahme vor." : `Claude bittet um Freigabe für ${offen.werkzeug}.`);
  }, [offenId]);

  // Bilder verkleinern und anhängen; die Plätze von Dateien in Arbeit zählt der Entwurfsspeicher mit (nicht das Rendern)
  const dateienAnhaengen = useCallback(async (dateien: File[]) => {
    const platz = entwurf.platzReservieren(id, dateien.length);
    if (platz < dateien.length) vorschau(`Höchstens ${BILDER_MAX} Bilder je Nachricht`);
    const ausgewaehlt = dateien.slice(0, platz);
    if (!ausgewaehlt.length) return;
    setBeschaeftigt((n) => n + ausgewaehlt.length);
    await Promise.all(ausgewaehlt.map(async (d) => {
      try {
        const b = await bildAufbereiten(d);
        entwurf.bilderAnhaengen(id, [{ ...b, id: crypto.randomUUID() }]);
      } catch (e) {
        vorschau(e instanceof BildFehler ? e.message : "Bild ließ sich nicht anhängen");
      } finally { entwurf.platzFrei(id); setBeschaeftigt((n) => n - 1); }
    }));
  }, [id]);

  // Diktat: Der Text landet an der Schreibmarke. War das Feld nie im Fokus, steht sie auf 0, dann ans Ende
  const diktiert = diktat.useDiktat(id);
  const feldBenutzt = useRef(false);
  const diktatRufe: diktat.Rueckrufe = {
    stelle: () => (feldBenutzt.current ? feld.current?.selectionEnd ?? null : null),
    onText: (marke) => {
      setAnsage("Diktat eingefügt.");
      requestAnimationFrame(() => {
        const el = feld.current;
        if (!el) return;
        el.setSelectionRange(marke, marke);
        // Wer inzwischen woanders tippt (anderer Bereich, Dialog), behält den Fokus
        const da = document.activeElement;
        if (!istHandy() && (!da || da === document.body || el.closest("[data-modus]")?.contains(da))) el.focus({ preventScroll: true });
      });
    },
    onMeldung: vorschau,
  };
  useEffect(() => () => diktat.verlassen(id), [id]);
  // Endet das Diktat von selbst, gilt ein Enter oder Esc knapp danach noch ihm: dieselbe Schonfrist wie nach dem Senden
  const diktatAktiv = diktat.laeuft(diktiert);
  const diktatEnde = useRef(-Infinity);
  const warDiktat = useRef(false);
  useLayoutEffect(() => {
    if (warDiktat.current && !diktatAktiv) {
      diktatEnde.current = letztesEnter.current = performance.now();
      // Mit der Diktat-Leiste verschwindet auch der Fokus: zurück ins Feld
      if (document.activeElement === document.body && !istHandy()) feld.current?.focus({ preventScroll: true });
    }
    warDiktat.current = diktatAktiv;
  }, [diktatAktiv]);

  const onBildWeg = useCallback((b: string) => entwurf.bildEntfernen(id, b), [id]);

  const abschicken = () => {
    const t = text.trim();
    if ((!t && !bilder.length && !diktatAktiv) || gesperrt || beschaeftigt || wartet.current) return false;
    if (diktatAktiv) { vorschau("Erst das Diktat beenden, dann senden"); return false; }
    if (bilder.length > BILDER_MAX) { vorschau(`Höchstens ${BILDER_MAX} Bilder je Nachricht, nimm ein paar heraus`); return false; }
    const nid = crypto.randomUUID().slice(0, 8);
    const n: ChatVomClient = { typ: "nachricht", id: nid, text: t, ...(bilder.length ? { bilder: bilder.map(({ typ, daten }) => ({ typ, daten })) } : {}) };
    if (!senden(n)) { vorschau("Nicht verbunden, die Nachricht bleibt im Feld"); return false; }
    letztesEnter.current = performance.now();
    // Der Entwurf bleibt stehen, bis der Server quittiert; ohne Quittung nach der Frist ist er wieder frei
    wartet.current = { id: nid, text: t, bildIds: bilder.map((b) => b.id), timer: setTimeout(() => { if (quittungEnde()) vorschau("Keine Bestätigung vom Server, die Nachricht bleibt im Feld"); }, QUITTUNG_FRIST_MS) };
    setSendet(true);
    nachUnten();
    return true;
  };
  const stoppen = () => { senden({ typ: "abbrechen" }); };

  const feldTaste = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const leer = text.trim() === "" && !bilder.length;
    // Die Bildschirmtastatur hat kein Umschalt+Enter: Dort macht Enter eine neue Zeile, gesendet und erlaubt wird mit den Knöpfen
    if (e.key === "Enter" && istHandy()) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (diktiert.phase === "nimmtAuf") diktat.stoppen(id);
      else if (leer && offen && !diktatAktiv) {
        const jetzt = performance.now();
        const seit = zielSeit.current?.id === offen.id ? zielSeit.current.seit : undefined;
        if (darfEnterFreigeben({ jetzt, zielSeit: seit, letztesEnter: letztesEnter.current, repeat: e.repeat, ohneKuerzel: offen.ohneKuerzel, werkzeug: offen.werkzeug })) {
          letztesEnter.current = jetzt;
          freigeben(offen.id, "erlauben");
        }
      } else abschicken();
    } else if (e.key === "Tab" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // Wie in VS Code: Umschalt+Tab wechselt den Modus, auch während Claude arbeitet
      e.preventDefault();
      if (gesperrt) return;
      const neu = naechsterModus(modusZiel.current);
      if (senden({ typ: "modus", modus: neu })) { modusZiel.current = neu; setAnsage(`Modus: ${MODUS[neu].wort}`); }
    } else if (e.key === "Escape" && text.trim() !== "") {
      // Esc mit Text im Feld tut nichts Unerwartetes; erst leeren. Nur der Text zählt: Bilder allein halten Esc nicht auf (stoppt Claude).
      e.stopPropagation();
    }
  };
  // Esc im ganzen Chat: offene Freigabe ablehnen, sonst laufende Antwort stoppen
  const chatTaste = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isPropagationStopped()) return;
    // Esc in einem Eingabefeld mit Text betrifft nur das Feld (etwa „Andere Antwort“)
    const ziel = e.target as HTMLInputElement | HTMLTextAreaElement;
    if ((ziel.tagName === "INPUT" || ziel.tagName === "TEXTAREA") && ziel.value.trim() !== "") return;
    if (offen) { e.preventDefault(); freigeben(offen.id, "ablehnen"); }
    else if (arbeitet) { e.preventDefault(); stoppen(); }
  };

  // Vor allen anderen Esc-Regeln: Esc beendet dann nur das Diktat, nicht Claude und keine Freigabe
  const diktatTaste = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || (!diktatAktiv && performance.now() - diktatEnde.current >= SCHONFRIST_MS)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!diktatAktiv) return;
    diktat.verwerfen(id);
    setAnsage("Diktat verworfen.");
  };

  // Subagenten-Schritte hängen unter ihrer Karte, Freigaben aus Subagenten bleiben hier oben
  const zeilen = useMemo(() => {
    let letzte = "";
    return gruppiere(stand.eintraege).map((k) => {
      const z = uhrzeit(k.e.zeit);
      const zeigen = k.e.art === "nutzer" || z !== letzte;
      letzte = z;
      return { k, zeit: zeigen ? z : null };
    });
  }, [stand.eintraege]);

  const ordner = info ? ordnerName(info.ordner) : null;

  return (
    <div className="@container relative flex h-full min-h-0 w-full flex-col" onKeyDownCapture={diktatTaste} onKeyDown={chatTaste} data-testid="chat">
      <div ref={rolle} onScroll={scrollen} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {/* Die Lesespalte wächst mit dem Bereich (Container, nicht Fenster: geteilt bleibt jede Hälfte für sich).
            Fließtext deckelt .chat-prosa auf eine lesbare Zeilenlänge, Code, Diffs und Ausgaben nutzen die Spalte. */}
        <div className="mx-auto w-full max-w-[900px] px-4 pt-4 pb-6 handy:px-3 handy:pt-2 sm:px-6 @[1150px]:max-w-[1060px] @[1500px]:max-w-[1300px] @[1900px]:max-w-[1600px] @[2300px]:max-w-[1900px]">
          {geladen && stand.eintraege.length === 0 ? (
            <Willkommen ordner={ordner} frei={!!info?.frei} gesperrt={gesperrt} />
          ) : (
            <SprungKontext.Provider value={sprung}>
              <ol className="chat-verlauf relative" aria-label="Gesprächsverlauf">
                {zeilen.map(({ k, zeit }) => {
                  const e = k.e;
                  if (e.art === "freigabe") return <Freigabe key={e.id} e={e} zeit={zeit} von={k.von} senden={freigeben} gesendet={gesendet.current.get(e.id)} kuerzel={e.id === offen?.id} />;
                  if (istAgentAufruf(e)) return <AgentKarte key={e.id} k={k} zeit={zeit} wartend={wartend} />;
                  return <EintragAnsicht key={e.id} e={e} zeit={zeit} wartet={wartend.has(e.id)} />;
                })}
                {arbeitet && !offen && <Arbeitet />}
              </ol>
            </SprungKontext.Provider>
          )}
        </div>
      </div>

      {!unten && (
        <button type="button" onClick={() => nachUnten(true)}
          className="absolute bottom-[118px] left-1/2 z-10 flex h-8 handy:h-10 handy:px-4 -translate-x-1/2 items-center gap-1.5 rounded-full border border-linie-stark bg-[#0d1428]/95 px-3 text-[12.5px] text-leise shadow-[0_10px_30px_-10px_rgb(0_0_0/0.8)] hover:border-glut/50 hover:text-text">
          <ArrowDown size={13} aria-hidden />Nach unten
        </button>
      )}

      <ChatEingabe ref={feld} zustand={stand.zustand} gesperrt={gesperrt} text={text} setText={setText} onTaste={feldTaste}
        bilder={bilder} beschaeftigt={beschaeftigt > 0} sendet={sendet} onDateien={(d) => void dateienAnhaengen(d)} onBildWeg={onBildWeg}
        onSenden={abschicken} onStopp={stoppen} onFokus={() => { feldBenutzt.current = true; }}
        diktat={diktiert} onDiktat={() => {
          if (diktiert.phase === "aus") void diktat.starten(id, diktatRufe);
          else if (diktiert.phase === "nimmtAuf") diktat.stoppen(id);
          else if (diktiert.phase === "gescheitert") diktat.erneut(id, diktatRufe);
        }} onDiktatWeg={() => diktat.verwerfen(id)}
        onModell={(m: ChatModell) => senden({ typ: "modell", modell: m })}
        onModus={(m: ChatModus) => senden({ typ: "modus", modus: m })} />

      {!verbunden && (
        <div className="pointer-events-none absolute top-2 right-3 rounded-full border border-warn/40 bg-[#080d1a]/90 px-3 py-1 text-[12px] text-warn" role="status">
          Verbindung getrennt, verbinde neu
        </div>
      )}
      {meldung && (
        <div className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-full border border-linie-stark bg-[#080d1a]/95 px-3 py-1 text-[12.5px] text-leise" role="status">{meldung}</div>
      )}
      <div className="sr-only" aria-live="polite">{ansage}</div>
    </div>
  );
}

/** Ruhige Zeile am Ende, durchgehend solange Claude arbeitet: Ein- und Ausblenden je Streaming-Schritt flackert */
function Arbeitet() {
  return (
    <li className="chat-zeile relative grid grid-cols-[20px_minmax(0,1fr)_auto] gap-x-3" aria-hidden>
      <span className="flex justify-center pt-[0.6em]"><span className="puls relative block h-[7px] w-[7px] rounded-full bg-glut text-glut" /></span>
      <span className="text-[13.5px] text-leise">Arbeitet</span>
      <span className="w-10" />
    </li>
  );
}

function Willkommen({ ordner, frei, gesperrt }: { ordner: string | null; frei: boolean; gesperrt: boolean }) {
  const taste = istHandy() ? "" : ", Umschalt+Tab wechselt den Modus";
  return (
    <div className="grid min-h-[44vh] handy:min-h-[30vh] place-items-center text-center">
      <div className="max-w-[420px]">
        <MessagesSquare size={26} className="mx-auto text-glut" aria-hidden />
        <h2 className="mt-4 font-titel text-[19px] text-text">{frei ? "Freier Chat" : ordner ? <>Claude in {ordner}</> : "Claude"}</h2>
        <p className="mt-2 text-[14px] text-leise">
          {gesperrt ? "Diese Sitzung ist beendet."
            : frei ? `Frag Claude, was du willst. Modell und Modus wählst du unten im Eingabefeld${taste}.`
            : `Beschreib, woran Claude in diesem Ordner arbeiten soll. Modell und Modus wählst du unten im Eingabefeld${taste}.`}
        </p>
      </div>
    </div>
  );
}
