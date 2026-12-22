// Dienste: eigene MCP-Server und claude.ai-Konnektoren mit Status, Anlegen, Entfernen und Schalter je Projekt.
// Der Status kommt nur auf Knopfdruck (baut echte Verbindungen auf), nie beim Öffnen.
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, Check, ChevronDown, CircleDashed, CircleOff, ExternalLink, Hourglass, KeyRound, Loader2,
  Plug, Plus, RefreshCw, Search, Trash2, X,
} from "lucide-react";
import { Ansichtskopf, Knopf, Leer, Marke, Paneel } from "../design/bausteine.tsx";
import { uhrzeit } from "../format.ts";
import type { Dienst, DienstProjekt, DienstStatusWert } from "../dienste-typen.ts";
import {
  anzeigeName, diensteLaden, dienstAnlegen, dienstEntfernen, nachStatus, normPfad, projektSchalten, statusPruefen,
  STATUS_WORT, useDienste, useKonfigFehler,
} from "../dienste.ts";
import { EntfernenFrage, NeuDialog } from "./DienstDialoge.tsx";

const KONNEKTOREN_URL = "https://claude.ai/settings/connectors";

const STATUS_STIL: Record<DienstStatusWert, { farbe: string; Icon: typeof Check }> = {
  verbunden: { farbe: "var(--color-gut)", Icon: Check },
  anmeldung: { farbe: "var(--color-warn)", Icon: KeyRound },
  fehler: { farbe: "var(--color-alarm)", Icon: AlertTriangle },
  wartet: { farbe: "var(--color-warn)", Icon: Hourglass },
  aus: { farbe: "var(--color-still)", Icon: CircleOff },
  ungeprueft: { farbe: "var(--color-still)", Icon: CircleDashed },
};

function StatusMarke({ wert }: { wert: DienstStatusWert }) {
  const { farbe, Icon } = STATUS_STIL[wert];
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap" style={{ color: farbe }}>
      <Icon size={14} strokeWidth={2.2} aria-hidden />
      {STATUS_WORT[wert]}
    </span>
  );
}

const schluessel = (d: Dienst) => `${d.quelle}|${d.projekt ?? ""}|${d.name}`;
const schalterSchluessel = (name: string, pfad: string) => `${name}\0${normPfad(pfad)}`;
const ordner = (pfad: string) => pfad.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? pfad;

type Meldung = { art: "ok" | "fehler"; text: string };

export function Dienste() {
  const daten = useDienste();
  const konfigFehler = useKonfigFehler();
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [offen, setOffen] = useState<Set<string>>(new Set());
  const [anmeldungOffen, setAnmeldungOffen] = useState(false);
  const [pruefend, setPruefend] = useState(false);
  const [sekunden, setSekunden] = useState(0);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [dialog, setDialog] = useState<"neu" | Dienst | null>(null);
  // Ausstehende Schalterwünsche (optimistisch) und Projekte, die HQ nicht schalten darf
  const [ueber, setUeber] = useState<Record<string, boolean>>({});
  const [gesperrt, setGesperrt] = useState<Set<string>>(new Set());

  const laden = () => { setLadefehler(null); diensteLaden().catch((e: Error) => setLadefehler(e.message)); };
  useEffect(laden, []);

  // Läuft ein Statuslauf schon (zum Beispiel in einem zweiten Fenster), nachladen bis er fertig ist
  const fremderLauf = !!daten?.statusLaeuft && !pruefend;
  useEffect(() => {
    if (!fremderLauf) return;
    const t = setInterval(() => { diensteLaden().catch(() => {}); }, 2500);
    return () => clearInterval(t);
  }, [fremderLauf]);

  useEffect(() => {
    if (!pruefend) return;
    setSekunden(0);
    const t = setInterval(() => setSekunden((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [pruefend]);

  useEffect(() => {
    if (meldung?.art !== "ok") return;
    const t = setTimeout(() => setMeldung(null), 4500);
    return () => clearTimeout(t);
  }, [meldung]);

  const pruefen = async () => {
    if (pruefend || daten?.statusLaeuft) return;
    setPruefend(true); setMeldung(null);
    try { await statusPruefen(); }
    catch (e) { setMeldung({ art: "fehler", text: `Der Status konnte nicht geprüft werden: ${(e as Error).message}` }); }
    finally { setPruefend(false); }
  };

  const schalteViele = async (d: Dienst, ziele: DienstProjekt[], aktiv: boolean) => {
    const keys = ziele.map((p) => schalterSchluessel(d.name, p.pfad));
    setUeber((o) => ({ ...o, ...Object.fromEntries(keys.map((k) => [k, aktiv])) }));
    let fehler: string | null = null;
    let nichtErlaubt = 0;
    let geschafft = 0;
    for (const p of ziele) {
      try { await projektSchalten({ projekt: p.pfad, name: d.name, aktiv }); geschafft++; }
      catch (e) {
        const text = (e as Error).message;
        if ((e as { status?: number }).status === 409 && /geöffnet/.test(text)) {
          nichtErlaubt++;
          setGesperrt((g) => new Set(g).add(normPfad(p.pfad)));
        } else { fehler = `„${p.name}“ konnte nicht geschaltet werden: ${text}`; break; }
      }
    }
    await diensteLaden().catch(() => {});
    // Erst nach dem Nachladen zurücknehmen: ein fehlgeschlagener Schalter springt dadurch auf den Stand der Datei
    setUeber((o) => { const n = { ...o }; for (const k of keys) delete n[k]; return n; });
    if (fehler) setMeldung({ art: "fehler", text: fehler });
    else if (nichtErlaubt) {
      setMeldung({ art: "fehler", text: ziele.length === 1
        ? `„${ziele[0].name}“ wurde noch nie mit Claude geöffnet. Öffne dort einmal Claude, dann lässt sich der Dienst hier schalten.`
        : `${nichtErlaubt} Projekte wurden noch nie mit Claude geöffnet und bleiben unverändert. Bei ${geschafft} wurde „${d.name}“ ${aktiv ? "eingeschaltet" : "ausgeschaltet"}.` });
    }
  };

  const umschalten = (key: string) => setOffen((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });

  const q = suche.trim().toLowerCase();
  const alle = daten?.dienste ?? [];
  const passt = (d: Dienst) => !q || anzeigeName(d).toLowerCase().includes(q) || d.name.toLowerCase().includes(q) || d.ziel.toLowerCase().includes(q);
  const eigene = alle.filter((d) => d.quelle === "eigen" && passt(d)).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const projektweise = alle.filter((d) => (d.quelle === "lokal" || d.quelle === "projektdatei") && passt(d))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
  const konnektoren = alle.filter((d) => d.quelle === "claude.ai");
  const geprueft = daten?.statusZeit != null;
  const sichtbarKonn = konnektoren.filter(passt).sort(nachStatus);
  const nichtAngemeldet = geprueft ? sichtbarKonn.filter((d) => d.status.wert === "anmeldung") : [];
  const oben = geprueft ? sichtbarKonn.filter((d) => d.status.wert !== "anmeldung") : sichtbarKonn;
  const zaehle = (w: DienstStatusWert) => alle.filter((d) => d.status.wert === w).length;

  const zeile = (d: Dienst) => (
    <ZeileDienst key={schluessel(d)} d={d} projekte={daten?.projekte ?? []} offen={offen.has(schluessel(d))}
      umschalten={() => umschalten(schluessel(d))} ueber={ueber} gesperrt={gesperrt}
      schalte={(p, aktiv) => void schalteViele(d, [p], aktiv)} schalteAlle={(ziele, aktiv) => void schalteViele(d, ziele, aktiv)}
      entfernen={() => setDialog(d)} />
  );

  return (
    <>
      <Ansichtskopf
        titel="Dienste"
        unter="MCP-Server und Konnektoren, die Claude in deinen Sitzungen nutzen kann. Je Projekt lassen sie sich an- und ausschalten."
        rechts={
          <>
            <Knopf onClick={() => void pruefen()} aria-disabled={pruefend || !!daten?.statusLaeuft} aria-busy={pruefend} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-45">
              {pruefend || daten?.statusLaeuft ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RefreshCw size={15} aria-hidden />}
              {pruefend || daten?.statusLaeuft ? "Prüfe …" : "Status prüfen"}
            </Knopf>
            <Knopf art="haupt" onClick={() => setDialog("neu")} disabled={!daten}><Plus size={16} aria-hidden />Dienst hinzufügen</Knopf>
          </>
        }
      />
      <h2 id="dienste-titel" tabIndex={-1} className="sr-only">Liste der Dienste</h2>

      {!daten && konfigFehler ? (
        <KonfigHinweis text={konfigFehler} neuLaden={laden} />
      ) : ladefehler && !daten ? (
        <div className="glas p-6" role="alert">
          <p className="text-[14px] text-text">Die Dienste konnten nicht geladen werden.</p>
          <p className="mt-1 text-[13px] text-leise">{ladefehler}</p>
          <Knopf klein className="mt-4" onClick={laden}>Erneut versuchen</Knopf>
        </div>
      ) : !daten ? (
        <div className="glas"><Leer><span className="flex items-center gap-3"><Loader2 size={16} className="animate-spin text-glut" aria-hidden />Lade die Dienste</span></Leer></div>
      ) : (
        <>
          {konfigFehler && <KonfigHinweis text={konfigFehler} neuLaden={laden} dazu />}
          <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3" role="status" aria-live="polite">
            <p className="text-[13.5px] text-leise">
              {pruefend || daten.statusLaeuft ? (
                <span className="flex items-center gap-2 text-text">
                  <Loader2 size={14} className="animate-spin text-glut" aria-hidden />
                  Prüfe {alle.length} Dienste{pruefend ? `, seit ${sekunden} s` : ""}. Das dauert bis zu 30 Sekunden.
                </span>
              ) : geprueft ? (
                <>
                  <span className="text-text">Geprüft um {uhrzeit(daten.statusZeit!)} Uhr.</span>{" "}
                  {zaehle("verbunden")} verbunden{zaehle("anmeldung") > 0 && `, ${zaehle("anmeldung")} mit Anmeldung nötig`}
                  {zaehle("fehler") > 0 && `, ${zaehle("fehler")} mit Fehler`}.
                </>
              ) : (
                "Noch nicht geprüft. „Status prüfen“ baut echte Verbindungen zu allen Diensten auf und dauert bis zu 30 Sekunden."
              )}
            </p>
            <label className="ml-auto flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-72">
              <Search size={15} className="text-leise" aria-hidden />
              <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Dienst suchen" aria-label="Dienste durchsuchen" autoComplete="off"
                className="feld h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none focus-visible:outline-none placeholder:text-still" />
            </label>
          </div>

          <div className="space-y-5">
            <Paneel titel="Eigene" id="gruppe-eigene" innen="px-2 pt-2 pb-2"
              rechts={<span className="zahl">{eigene.length === 0 && q ? "keine Treffer" : `${eigene.length} ${eigene.length === 1 ? "Dienst" : "Dienste"}`}</span>}>
              {eigene.length === 0 ? (
                <Leer>{q ? "Kein eigener Dienst passt zur Suche." : "Noch keine eigenen Dienste. Mit „Dienst hinzufügen“ legst du einen an."}</Leer>
              ) : <ul className="divide-y divide-linie">{eigene.map(zeile)}</ul>}
            </Paneel>

            {projektweise.length > 0 && (
              <Paneel titel="Nur in einzelnen Projekten" id="gruppe-projekt" innen="px-2 pt-2 pb-2"
                rechts={<span className="zahl">{projektweise.length}</span>}>
                <p className="px-3 pb-2 text-[13px] text-leise">Diese Einträge stehen in einem Projekt oder dessen .mcp.json. Sie lassen sich hier nur ansehen, nicht ändern.</p>
                <ul className="divide-y divide-linie">{projektweise.map(zeile)}</ul>
              </Paneel>
            )}

            <Paneel titel="claude.ai" id="gruppe-konn" innen="px-2 pt-2 pb-2"
              rechts={
                <a href={KONNEKTOREN_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-glut hover:underline">
                  Im claude.ai-Konto verwalten<ExternalLink size={13} aria-hidden />
                </a>
              }>
              <p className="px-3 pb-2 text-[13px] text-leise">
                Konnektoren aus deinem claude.ai-Konto. Anmelden, hinzufügen und entfernen geht nur dort, hier siehst du den Status und schaltest sie je Projekt.
              </p>
              {sichtbarKonn.length === 0 ? (
                <Leer>{q ? "Kein Konnektor passt zur Suche." : "Aus deinem claude.ai-Konto wurden noch keine Konnektoren gefunden."}</Leer>
              ) : (
                <>
                  <ul className="divide-y divide-linie">{oben.map(zeile)}</ul>
                  {nichtAngemeldet.length > 0 && (
                    <div className="mt-1 border-t border-linie">
                      <button type="button" aria-expanded={anmeldungOffen || !!q} aria-controls="liste-anmeldung" disabled={!!q}
                        onClick={() => setAnmeldungOffen((o) => !o)}
                        className="flex h-11 w-full items-center gap-2 rounded-[10px] px-3 text-[13.5px] text-leise transition-colors hover:bg-white/[0.04] hover:text-text">
                        <ChevronDown size={16} className={`transition-transform ${anmeldungOffen || q ? "" : "-rotate-90"}`} aria-hidden />
                        <KeyRound size={14} className="text-warn" aria-hidden />
                        {nichtAngemeldet.length} nicht angemeldet
                      </button>
                      {(anmeldungOffen || !!q) && <ul id="liste-anmeldung" className="divide-y divide-linie">{nichtAngemeldet.map(zeile)}</ul>}
                    </div>
                  )}
                </>
              )}
            </Paneel>
          </div>
        </>
      )}

      {dialog === "neu" && (
        <NeuDialog vorhanden={alle.filter((d) => d.quelle === "eigen").map((d) => d.name)} abbrechen={() => setDialog(null)}
          anlegen={async (neu) => { await dienstAnlegen(neu); setDialog(null); setMeldung({ art: "ok", text: `„${neu.name}“ wurde angelegt. Neue Sitzungen können den Dienst nutzen.` }); }} />
      )}
      {dialog && dialog !== "neu" && (
        <EntfernenFrage dienst={dialog} abbrechen={() => setDialog(null)}
          bestaetigen={async () => { await dienstEntfernen(dialog.name); setDialog(null); setMeldung({ art: "ok", text: `„${dialog.name}“ wurde entfernt.` }); }} />
      )}

      {meldung && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 handy:bottom-[calc(var(--leiste)+1rem)] z-50 flex justify-center px-4">
          <div role={meldung.art === "fehler" ? "alert" : "status"}
            className={`glas pointer-events-auto flex max-w-[640px] items-start gap-3 rounded-[16px]! px-5 py-3 text-[14px] ${meldung.art === "fehler" ? "border-alarm/50!" : ""}`}>
            {meldung.art === "fehler" ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-alarm" aria-hidden /> : <Check size={16} className="mt-0.5 shrink-0 text-gut" aria-hidden />}
            <span>{meldung.text}</span>
            <button type="button" onClick={() => setMeldung(null)} aria-label="Meldung schließen" className="-mr-2 grid h-6 w-6 shrink-0 place-items-center rounded-full text-leise hover:text-text"><X size={14} aria-hidden /></button>
          </div>
        </div>
      )}
    </>
  );
}

function KonfigHinweis({ text, neuLaden, dazu }: { text: string; neuLaden: () => void; dazu?: boolean }) {
  return (
    <div role="status" className={`glas flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 ${dazu ? "mb-5" : ""}`}>
      <AlertTriangle size={16} className="shrink-0 text-warn" aria-hidden />
      <p className="min-w-[240px] flex-1 text-[13.5px] text-text">
        {text}.{" "}
        <span className="text-leise">{dazu ? "Angezeigt wird der letzte gute Stand, Schalten ist gerade nicht möglich." : "Die Dienste lassen sich erst anzeigen, wenn die Datei wieder lesbar ist."}</span>
      </p>
      <Knopf klein onClick={neuLaden}><RefreshCw size={14} aria-hidden />Erneut laden</Knopf>
    </div>
  );
}

function ZeileDienst({ d, projekte, offen, umschalten, ueber, gesperrt, schalte, schalteAlle, entfernen }: {
  d: Dienst; projekte: DienstProjekt[]; offen: boolean; umschalten: () => void;
  ueber: Record<string, boolean>; gesperrt: Set<string>;
  schalte: (p: DienstProjekt, aktiv: boolean) => void; schalteAlle: (ziele: DienstProjekt[], aktiv: boolean) => void; entfernen: () => void;
}) {
  const kannSchalten = d.quelle === "eigen" || d.quelle === "claude.ai";
  const n = d.ausIn.length;
  const artWort = d.art === "stdio" ? "Befehl" : d.art === "sse" ? "SSE" : "HTTP";
  const panelId = `projekte-${schluessel(d).replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[10px] px-3 py-3">
        <div className="min-w-[220px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Plug size={14} className="shrink-0 text-still" aria-hidden />
            <span className="text-[14.5px] font-medium text-text">{anzeigeName(d)}</span>
            {d.quelle !== "claude.ai" && <Marke>{artWort}</Marke>}
            {d.hatToken && <Marke><KeyRound size={11} aria-hidden />mit Token</Marke>}
            {(d.quelle === "lokal" || d.quelle === "projektdatei") && d.projekt && (
              <Marke farbe="#c7b8ff">{d.quelle === "lokal" ? "Lokal" : "Projektdatei"}: {ordner(d.projekt)}</Marke>
            )}
          </div>
          {d.ziel && <p className="mt-0.5 truncate pl-[22px] font-mono text-[12.5px] text-still" title={d.ziel}>{d.ziel}</p>}
          {d.status.wert === "fehler" && d.status.text && (
            <p className="mt-0.5 line-clamp-2 pl-[22px] text-[12.5px] text-alarm" title={d.status.text}>{d.status.text}</p>
          )}
        </div>

        <div className="flex items-center gap-4">
          <div className="w-[10.5rem]">
            {d.statusMoeglich ? <StatusMarke wert={d.status.wert} /> : <span className="text-[12.5px] leading-tight text-still">Nur im Projekt prüfbar</span>}
          </div>
          {kannSchalten ? (
            <button type="button" onClick={umschalten} aria-expanded={offen} aria-controls={panelId}
              aria-label={`In welchen Projekten ist ${anzeigeName(d)} an?`}
              className={`flex h-8 w-[10.5rem] items-center justify-between gap-2 rounded-full border px-3 text-[13px] transition-colors hover:border-linie-stark hover:text-text ${
                offen ? "border-glut/40 text-text" : "border-linie"} ${n > 0 ? "text-warn" : "text-leise"}`}>
              <span className="truncate">{n === 0 ? "in allen an" : `aus in ${n} ${n === 1 ? "Projekt" : "Projekten"}`}</span>
              <ChevronDown size={14} className={`shrink-0 transition-transform ${offen ? "rotate-180" : ""}`} aria-hidden />
            </button>
          ) : <div className="w-[10.5rem]" aria-hidden />}
          <div className="w-9">
            {d.entfernbar && (
              <Knopf art="leise" klein onClick={entfernen} aria-label={`${d.name} entfernen`} title="Entfernen" className="w-9 px-0 hover:text-alarm [&_svg]:shrink-0"><Trash2 size={15} aria-hidden /></Knopf>
            )}
          </div>
        </div>
      </div>
      {offen && kannSchalten && (
        <ProjektListe id={panelId} d={d} projekte={projekte} ueber={ueber} gesperrt={gesperrt} schalte={schalte} schalteAlle={schalteAlle} />
      )}
    </li>
  );
}

function Schalter({ an, gemischt, gesperrt, beschriftung, onChange, warten }: {
  an: boolean; gemischt?: boolean; gesperrt?: boolean; beschriftung: string; onChange: () => void; warten?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={gemischt ? "mixed" : an} aria-label={beschriftung} disabled={gesperrt}
      aria-disabled={gesperrt || warten} onClick={() => { if (!gesperrt && !warten) onChange(); }} aria-busy={warten}
      className={`relative h-5 w-9 shrink-0 handy:before:absolute handy:before:-inset-3 rounded-full border transition-colors disabled:cursor-not-allowed aria-disabled:cursor-not-allowed ${gesperrt ? "opacity-40" : warten ? "opacity-70" : ""} ${
        an || gemischt ? "border-glut/60 bg-glut/25" : "border-linie-stark bg-white/[0.05]"}`}>
      <span className={`absolute top-[2px] left-[2px] h-3.5 w-3.5 rounded-full transition-transform ${
        gemischt ? "translate-x-[7px] bg-glut" : an ? "translate-x-4 bg-glut shadow-[0_0_8px_#5ee6ff]" : "bg-leise"}`} />
    </button>
  );
}

function ProjektListe({ id, d, projekte, ueber, gesperrt, schalte, schalteAlle }: {
  id: string; d: Dienst; projekte: DienstProjekt[]; ueber: Record<string, boolean>; gesperrt: Set<string>;
  schalte: (p: DienstProjekt, aktiv: boolean) => void; schalteAlle: (ziele: DienstProjekt[], aktiv: boolean) => void;
}) {
  const [suche, setSuche] = useState("");
  const [ungeoeffnetOffen, setUngeoeffnetOffen] = useState(false);
  const aus = useMemo(() => new Set(d.ausIn.map(normPfad)), [d.ausIn]);
  const an = (p: DienstProjekt) => ueber[schalterSchluessel(d.name, p.pfad)] ?? !aus.has(normPfad(p.pfad));
  const wartet = (p: DienstProjekt) => schalterSchluessel(d.name, p.pfad) in ueber;
  // Nicht schaltbar: Claude lief dort nie (laut Server) oder ein Schalten scheiterte eben mit 409 (Rückfall)
  const gesperrtP = (p: DienstProjekt) => !p.schaltbar || gesperrt.has(normPfad(p.pfad));
  const frei = projekte.filter((p) => !gesperrtP(p));
  const ungeoeffnet = projekte.filter(gesperrtP);
  const anZahl = frei.filter(an).length;
  const q = suche.trim().toLowerCase();
  const trifft = (p: DienstProjekt) => !q || p.name.toLowerCase().includes(q);
  const treffer = frei.filter(trifft);
  const trefferUngeoeffnet = ungeoeffnet.filter(trifft);
  // Bei Treffer in der eingeklappten Gruppe wird sie geöffnet
  const ungeoeffnetZeigen = ungeoeffnetOffen || (!!q && trefferUngeoeffnet.length > 0);
  const allesWartet = frei.some(wartet);
  const ziele = (aktiv: boolean) => frei.filter((p) => an(p) !== aktiv);
  const ungeoeffnetId = `${id}-ungeoeffnet`;

  return (
    <div id={id} role="group" aria-label={`In welchen Projekten ist ${anzeigeName(d)} an?`} className="mx-3 mb-3 rounded-[14px] border border-linie bg-black/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-leise">
          <span className="font-medium text-text">In welchen Projekten?</span>{" "}
          Laufende Sitzungen sehen die Änderung erst nach einem Neustart der Sitzung.
        </p>
        {projekte.length > 8 && (
          <label className="flex h-8 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3 focus-within:border-glut/50 sm:w-56">
            <Search size={14} className="text-leise" aria-hidden />
            <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Projekt suchen" aria-label="Projekte durchsuchen" autoComplete="off"
              className="feld h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none focus-visible:outline-none placeholder:text-still" />
          </label>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3 border-b border-linie pb-3">
        <Schalter an={frei.length > 0 && anZahl === frei.length} gemischt={anZahl > 0 && anZahl < frei.length} warten={allesWartet} gesperrt={frei.length === 0}
          beschriftung={`${anzeigeName(d)} in allen Projekten an`} onChange={() => schalteAlle(ziele(anZahl < frei.length), anZahl < frei.length)} />
        <span className="text-[13.5px] text-text">In allen an</span>
        <span className="zahl text-[12.5px] text-leise">{anZahl} von {frei.length} an</span>
      </div>

      {treffer.length === 0 ? (
        !(q && trefferUngeoeffnet.length > 0) && <p className="py-4 text-center text-[13px] text-leise">{q ? "Kein Projekt passt zur Suche." : "Noch kein Projekt ist schaltbar."}</p>
      ) : (
        <ul className="mt-2 grid max-h-[340px] grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-x-6 overflow-y-auto pr-1">
          {treffer.map((p) => (
            <li key={p.pfad} className="flex min-w-0 items-center gap-3 py-1.5">
              <Schalter an={an(p)} warten={wartet(p)} beschriftung={`${anzeigeName(d)} in ${p.name}`} onChange={() => schalte(p, !an(p))} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] text-text" title={p.pfad}>{p.name}</span>
            </li>
          ))}
        </ul>
      )}

      {ungeoeffnet.length > 0 && (
        <div className="mt-3 border-t border-linie pt-1">
          <button type="button" aria-expanded={ungeoeffnetZeigen} aria-controls={ungeoeffnetId} disabled={!!q && trefferUngeoeffnet.length > 0}
            onClick={() => setUngeoeffnetOffen((o) => !o)}
            className="flex h-10 w-full items-center gap-2 rounded-[10px] px-1 text-[13px] text-leise transition-colors hover:text-text">
            <ChevronDown size={15} className={`transition-transform ${ungeoeffnetZeigen ? "" : "-rotate-90"}`} aria-hidden />
            {ungeoeffnet.length === 1 ? "1 Projekt" : `${ungeoeffnet.length} Projekte`} noch nie mit Claude geöffnet
          </button>
          {ungeoeffnetZeigen && (
            <div id={ungeoeffnetId}>
              <p className="px-1 pb-2 text-[12.5px] text-leise">
                Dort gilt der Dienst, bis das Projekt einmal mit Claude geöffnet wurde. Danach lässt er sich hier schalten.
              </p>
              {trefferUngeoeffnet.length === 0 ? <p className="py-2 text-[13px] text-leise">Kein Projekt passt zur Suche.</p> : (
                <ul className="grid max-h-[240px] grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-x-6 overflow-y-auto pr-1">
                  {trefferUngeoeffnet.map((p) => (
                    <li key={p.pfad} className="min-w-0 py-1 text-[13px] text-still"><span className="block truncate" title={p.pfad}>{p.name}</span></li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
