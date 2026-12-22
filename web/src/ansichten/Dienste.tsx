// Dienste: MCP-Server und claude.ai-Konnektoren. Links die Liste nach Zustand (braucht Aufmerksamkeit, bereit,
// nicht eingerichtet), rechts der gewählte Dienst mit Status, Ziel, Schalter je Projekt und Entfernen.
// Der Status baut echte Verbindungen auf und läuft nur auf Knopfdruck; das letzte Ergebnis bleibt über Neustarts stehen.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle, Check, ChevronDown, CircleDashed, CircleOff, ExternalLink, Hourglass, KeyRound, Loader2,
  Plug, Plus, RefreshCw, Search, Trash2, X,
} from "lucide-react";
import { useStand } from "../daten.ts";
import { Ansichtskopf, Knopf, Leer, Marke, Paneel } from "../design/bausteine.tsx";
import { DetailBereich, zumDetail } from "../design/detail.tsx";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { uhrzeit, vor } from "../format.ts";
import type { Dienst, DienstProjekt, DienstStatusWert } from "../dienste-typen.ts";
import {
  anzeigeName, diensteLaden, dienstAnlegen, dienstEntfernen, gruppeVon, nachHerkunft, normPfad, projektSchalten, statusPruefen,
  STATUS_WORT, useDienste, useKonfigFehler, type DienstGruppe,
} from "../dienste.ts";
import { EntfernenFrage, NeuDialog } from "./DienstDialoge.tsx";

const KONNEKTOREN_URL = "https://claude.ai/settings/connectors";
const JE_SEITE = 20;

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
const herkunft = (d: Dienst) =>
  d.quelle === "eigen" ? "Eigener Dienst" : d.quelle === "claude.ai" ? "claude.ai" : `Nur in ${ordner(d.projekt ?? "")}`;

type Meldung = { art: "ok" | "fehler"; text: string };

const GRUPPEN: { id: DienstGruppe; titel: string; satz: string }[] = [
  { id: "aufmerksamkeit", titel: "Braucht Aufmerksamkeit", satz: "Verbindung gescheitert, Freigabe offen oder Anmeldung für einen eigenen Dienst nötig." },
  { id: "bereit", titel: "Bereit", satz: "Diese Dienste stehen Claude in neuen Sitzungen zur Verfügung." },
  { id: "offen", titel: "Nicht eingerichtet", satz: "Konnektoren aus claude.ai, bei denen du nicht angemeldet bist. Claude kann sie erst nutzen, wenn du dich dort anmeldest." },
];

export function Dienste() {
  const stand = useStand();
  const daten = useDienste();
  const konfigFehler = useKonfigFehler();
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [offenAuf, setOffenAuf] = useState(false);
  const [pruefend, setPruefend] = useState(false);
  const [sekunden, setSekunden] = useState(0);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [dialog, setDialog] = useState<"neu" | Dienst | null>(null);
  // Ausstehende Schalterwünsche (optimistisch) und Projekte, die HQ nicht schalten darf
  const [ueber, setUeber] = useState<Record<string, boolean>>({});
  const [gesperrt, setGesperrt] = useState<Set<string>>(new Set());

  const laden = () => { setLadefehler(null); diensteLaden().catch((e: Error) => setLadefehler(e.message)); };
  useEffect(laden, []);

  // Läuft ein Statuslauf (hier oder in einem zweiten Fenster), nachladen: so wandert auch der Fortschritt mit
  const laeuft = pruefend || !!daten?.statusLaeuft;
  useEffect(() => {
    if (!laeuft) return;
    const t = setInterval(() => { diensteLaden().catch(() => {}); }, 2500);
    return () => clearInterval(t);
  }, [laeuft]);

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
    if (laeuft) return;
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

  const q = suche.trim().toLowerCase();
  const alle = useMemo(() => (daten?.dienste ?? []).toSorted(nachHerkunft), [daten]);
  const passt = (d: Dienst) => !q || anzeigeName(d).toLowerCase().includes(q) || d.name.toLowerCase().includes(q) || d.ziel.toLowerCase().includes(q);
  const sichtbar = alle.filter(passt);
  const jeGruppe = (g: DienstGruppe) => sichtbar.filter((d) => gruppeVon(d) === g);
  const zaehle = (w: DienstStatusWert) => alle.filter((d) => d.status.wert === w).length;
  const geprueft = daten?.statusZeit != null;
  const nichtPruefbar = alle.filter((d) => !d.statusMoeglich).length;
  // Offen ist der gewählte Dienst, sonst der erste sichtbare in der Reihenfolge der Gruppen (abgeleitet)
  const erster = GRUPPEN.flatMap((g) => jeGruppe(g.id))[0] ?? null;
  const offen = sichtbar.find((d) => schluessel(d) === gewaehlt) ?? erster;
  const f = daten?.statusFortschritt;

  return (
    <>
      <Ansichtskopf
        titel="Dienste"
        unter="MCP-Server und Konnektoren, die Claude in deinen Sitzungen nutzen kann. Wähle links einen Dienst, rechts stehen Status, Ziel und in welchen Projekten er an ist."
        rechts={
          <>
            <Knopf onClick={() => void pruefen()} aria-disabled={laeuft} aria-busy={laeuft} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-45">
              {laeuft ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RefreshCw size={15} aria-hidden />}
              {laeuft ? "Prüfe …" : "Status prüfen"}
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
            <p className="max-w-[80ch] text-[13.5px] text-leise">
              {laeuft ? (
                <span className="flex items-center gap-2 text-text">
                  <Loader2 size={14} className="animate-spin text-glut" aria-hidden />
                  {f ? `Prüfe die Dienste einzelner Projekte, ${f.fertig} von ${f.gesamt} fertig` : `Prüfe ${alle.length} Dienste`}{pruefend ? `, seit ${sekunden} s` : ""}. Das dauert rund eine halbe Minute, mit Diensten in einzelnen Projekten länger.
                </span>
              ) : geprueft ? (
                <>
                  <span className="text-text">Zuletzt geprüft {vor(daten.statusZeit!, stand.erstellt)}, um {uhrzeit(daten.statusZeit!)} Uhr.</span>{" "}
                  {zaehle("verbunden")} verbunden{zaehle("anmeldung") > 0 && `, ${zaehle("anmeldung")} ohne Anmeldung`}
                  {zaehle("fehler") > 0 && `, ${zaehle("fehler")} mit Fehler`}.
                  {nichtPruefbar > 0 && ` ${nichtPruefbar} ${nichtPruefbar === 1 ? "Dienst liegt" : "Dienste liegen"} in einem Projekt, das noch nie mit Claude geöffnet wurde, und ${nichtPruefbar === 1 ? "bleibt" : "bleiben"} ungeprüft.`}
                </>
              ) : (
                "Noch nie geprüft. „Status prüfen“ baut echte Verbindungen zu allen Diensten auf und dauert rund eine halbe Minute, mit Diensten in einzelnen Projekten länger. Das Ergebnis bleibt stehen, bis du erneut prüfst."
              )}
            </p>
            <label className="ml-auto flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-72">
              <Search size={15} className="text-leise" aria-hidden />
              <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Dienst suchen" aria-label="Dienste durchsuchen" autoComplete="off"
                className="feld h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none focus-visible:outline-none placeholder:text-still" />
            </label>
          </div>

          <div className="grid items-start gap-5 handy:grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            <div className="min-w-0 space-y-5">
              {sichtbar.length === 0 && (
                <div className="glas"><Leer>{q ? "Kein Dienst passt zur Suche." : "Noch keine Dienste. Mit „Dienst hinzufügen“ legst du einen an."}</Leer></div>
              )}
              {GRUPPEN.map((g) => {
                const liste = jeGruppe(g.id);
                if (liste.length === 0) return null;
                // Nicht Eingerichtetes bleibt zu, bis man es öffnet; ein Suchtreffer oder die Auswahl darin öffnet es
                const zu = g.id === "offen" && !offenAuf && !q && !(offen && gruppeVon(offen) === "offen" && gewaehlt !== null);
                return (
                  <Gruppe key={g.id} id={g.id} titel={g.titel} satz={g.satz} liste={liste} schluesselSeite={q} offen={offen ? schluessel(offen) : null}
                    zu={zu} umschalten={g.id === "offen" ? () => setOffenAuf((o) => !o) : undefined} waehle={setGewaehlt} />
                );
              })}
            </div>

            <DetailBereich className="min-w-0 xl:sticky xl:top-16 xl:self-start">
              {offen ? (
                <Detail key={schluessel(offen)} d={offen} jetzt={stand.erstellt} projekte={daten.projekte} ueber={ueber} gesperrt={gesperrt} laeuft={laeuft}
                  pruefen={() => void pruefen()} schalte={(p, aktiv) => void schalteViele(offen, [p], aktiv)}
                  schalteAlle={(ziele, aktiv) => void schalteViele(offen, ziele, aktiv)} entfernen={() => setDialog(offen)} />
              ) : <Paneel><Leer>Wähle links einen Dienst.</Leer></Paneel>}
            </DetailBereich>
          </div>
        </>
      )}

      {dialog === "neu" && (
        <NeuDialog vorhanden={alle.filter((d) => d.quelle === "eigen").map((d) => d.name)} abbrechen={() => setDialog(null)}
          anlegen={async (neu) => { await dienstAnlegen(neu); setDialog(null); setMeldung({ art: "ok", text: `„${neu.name}“ wurde angelegt. Neue Sitzungen können den Dienst nutzen.` }); }} />
      )}
      {dialog && dialog !== "neu" && (
        <EntfernenFrage dienst={dialog} abbrechen={() => setDialog(null)}
          bestaetigen={async () => { await dienstEntfernen(dialog.name); setDialog(null); setGewaehlt(null); setMeldung({ art: "ok", text: `„${dialog.name}“ wurde entfernt.` }); }} />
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

// ---------- Liste ----------

function Gruppe({ id, titel, satz, liste, schluesselSeite, offen, zu, umschalten, waehle }: {
  id: DienstGruppe; titel: string; satz: string; liste: Dienst[]; schluesselSeite: string; offen: string | null;
  zu: boolean; umschalten?: () => void; waehle: (schluessel: string) => void;
}) {
  const blatt = useSeiten(liste, JE_SEITE, schluesselSeite);
  const kopf = <>{titel}<span className="zahl ml-2 text-[13px] font-normal text-leise">{liste.length}</span></>;
  return (
    <Paneel id={`gruppe-${id}`} innen="px-2 pt-1 pb-3"
      titel={umschalten ? (
        <button type="button" onClick={umschalten} aria-expanded={!zu} aria-controls={`liste-${id}`} className="-ml-1 flex items-center gap-1.5 rounded-[8px] px-1 hover:text-glut">
          <ChevronDown size={16} className={`text-leise transition-transform ${zu ? "-rotate-90" : ""}`} aria-hidden />{kopf}
        </button>
      ) : kopf}>
      <p className="px-3 pb-2 text-[12.5px] text-leise">{satz}</p>
      {!zu && (
        <>
          <ul id={`liste-${id}`}>
            {blatt.eintraege.map((d) => {
              const k = schluessel(d);
              const an = k === offen;
              const { farbe, Icon } = STATUS_STIL[d.status.wert];
              const n = d.ausIn.length;
              return (
                <li key={k}>
                  <button type="button" onClick={() => { waehle(k); zumDetail(); }} aria-pressed={an}
                    className={`grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[12px] border px-3 py-2.5 text-left transition-colors ${
                      an ? "border-glut/40 bg-glut/[0.06]" : "border-transparent hover:bg-white/[0.03]"}`}>
                    <Icon size={15} strokeWidth={2.2} style={{ color: farbe }} aria-label={STATUS_WORT[d.status.wert]} />
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-medium text-text">{anzeigeName(d)}</span>
                      <span className="block truncate text-[12.5px] text-leise">{herkunft(d)}{n > 0 && <span className="text-warn">, aus in {n} {n === 1 ? "Projekt" : "Projekten"}</span>}</span>
                    </span>
                    <span className="text-[12.5px] whitespace-nowrap" style={{ color: farbe }}>{STATUS_WORT[d.status.wert]}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <Seiten s={blatt} label={`Seiten: ${titel}`} className="mt-2 px-3" />
        </>
      )}
    </Paneel>
  );
}

// ---------- Detail ----------

function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="border-t border-linie px-5 py-4">
      <h3 className="mb-2 text-[13px] font-medium text-text">{titel}</h3>
      {children}
    </section>
  );
}

function Detail({ d, jetzt, projekte, ueber, gesperrt, laeuft, pruefen, schalte, schalteAlle, entfernen }: {
  d: Dienst; jetzt: number; projekte: DienstProjekt[]; ueber: Record<string, boolean>; gesperrt: Set<string>; laeuft: boolean; pruefen: () => void;
  schalte: (p: DienstProjekt, aktiv: boolean) => void; schalteAlle: (ziele: DienstProjekt[], aktiv: boolean) => void; entfernen: () => void;
}) {
  const kannSchalten = d.quelle === "eigen" || d.quelle === "claude.ai";
  const artWort = d.art === "stdio" ? "Befehl" : d.art === "sse" ? "SSE" : "HTTP";
  const w = d.status.wert;
  return (
    <Paneel innen="p-0">
      <header className="px-5 pt-5 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <Plug size={16} className="shrink-0 text-still" aria-hidden />
          <h2 className="mr-1 text-[19px] leading-snug font-semibold text-text">{anzeigeName(d)}</h2>
          <Marke farbe={d.quelle === "eigen" ? "var(--color-glut)" : d.quelle === "claude.ai" ? "var(--color-leise)" : "#c7b8ff"}>{herkunft(d)}</Marke>
          {d.quelle !== "claude.ai" && <Marke>{artWort}</Marke>}
          {d.hatToken && <Marke><KeyRound size={11} aria-hidden />mit Token</Marke>}
        </div>
        {d.ziel && <p className="mt-2 font-mono text-[12.5px] break-all text-still">{d.ziel}</p>}
      </header>

      <Abschnitt titel="Status">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <StatusMarke wert={w} />
          <span className="text-[13px] text-leise">
            {d.statusSperre === "freigabe" ? "In diesem Projekt warten Dienste aus der .mcp.json auf deine Freigabe. Bis dahin prüft HQ dort nichts, weil der Lauf ihre Befehle starten könnte."
              : !d.statusMoeglich ? "Das Projekt wurde noch nie mit Claude geöffnet oder liegt außerhalb der eingestellten Projektordner, deshalb lässt sich der Dienst von hier nicht prüfen."
              : d.status.zeit ? `geprüft ${vor(d.status.zeit, jetzt)}`
              : "noch nie geprüft"}
          </span>
          {d.statusMoeglich && (
            <Knopf klein art="rand" onClick={pruefen} aria-disabled={laeuft} aria-busy={laeuft} className="ml-auto aria-disabled:cursor-not-allowed aria-disabled:opacity-45">
              {laeuft ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}{laeuft ? "Prüfe …" : "Jetzt prüfen"}
            </Knopf>
          )}
        </div>
        {w === "fehler" && d.status.text && <p className="mt-2 text-[13px] text-alarm">{d.status.text}</p>}
        {w === "anmeldung" && (
          <p className="mt-2 text-[13px] text-leise">
            {d.quelle === "claude.ai"
              ? <>Die Anmeldung geht nur im claude.ai-Konto, HQ kann sie nicht auslösen. Danach hier erneut prüfen.{" "}
                  <a href={KONNEKTOREN_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-glut hover:underline">Im claude.ai-Konto anmelden<ExternalLink size={12} aria-hidden /></a></>
              : "Starte Claude in einem Projekt und melde den Dienst dort mit /mcp an. Danach hier erneut prüfen."}
          </p>
        )}
        {w === "wartet" && <p className="mt-2 text-[13px] text-leise">Der Dienst kommt aus einer .mcp.json und wartet auf deine Freigabe. Starte Claude in dem Projekt und bestätige ihn dort.</p>}
        {w === "aus" && <p className="mt-2 text-[13px] text-leise">Der Dienst ist in diesem Projekt abgeschaltet.</p>}
        {w === "ungeprueft" && d.status.zeit && d.statusMoeglich && (
          <p className="mt-2 text-[13px] text-leise">Der letzte Lauf hat zu diesem Dienst keine Auskunft geliefert.</p>
        )}
      </Abschnitt>

      {kannSchalten ? (
        <Abschnitt titel="In welchen Projekten ist der Dienst an?">
          <ProjektListe d={d} projekte={projekte} ueber={ueber} gesperrt={gesperrt} schalte={schalte} schalteAlle={schalteAlle} />
        </Abschnitt>
      ) : (
        <Abschnitt titel="Gilt nur in einem Projekt">
          <p className="text-[13px] text-leise">
            Der Eintrag steht {d.quelle === "lokal" ? "in den lokalen Einstellungen des Projekts" : "in der .mcp.json des Projekts"}{" "}
            <span className="font-mono text-text" title={d.projekt ?? undefined}>{ordner(d.projekt ?? "")}</span>. Er lässt sich hier ansehen und prüfen, ändern geht in dem Projekt mit „claude mcp“.
          </p>
        </Abschnitt>
      )}

      {d.quelle === "claude.ai" && (
        <Abschnitt titel="Verwalten">
          <p className="text-[13px] text-leise">
            Hinzufügen, anmelden und entfernen geht nur im claude.ai-Konto.{" "}
            <a href={KONNEKTOREN_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-glut hover:underline">Konnektoren öffnen<ExternalLink size={12} aria-hidden /></a>
          </p>
        </Abschnitt>
      )}
      {d.entfernbar && (
        <Abschnitt titel="Entfernen">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-56 text-[13px] text-leise">Nimmt den Dienst aus allen Projekten. Laufende Sitzungen behalten ihn bis zum Neustart.</p>
            <Knopf klein art="rand" onClick={entfernen} aria-label={`${d.name} entfernen`} className="hover:border-alarm/60 hover:text-alarm"><Trash2 size={14} aria-hidden />Entfernen</Knopf>
          </div>
        </Abschnitt>
      )}
    </Paneel>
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

function ProjektListe({ d, projekte, ueber, gesperrt, schalte, schalteAlle }: {
  d: Dienst; projekte: DienstProjekt[]; ueber: Record<string, boolean>; gesperrt: Set<string>;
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
  // Feste Reihenfolge: nach dem Schalterstand sortiert spränge eine eben geschaltete Zeile auf eine andere Seite
  const treffer = frei.filter(trifft).toSorted((a, b) => a.name.localeCompare(b.name, "de"));
  const trefferUngeoeffnet = ungeoeffnet.filter(trifft);
  const blatt = useSeiten(treffer, JE_SEITE, q);
  const blattUngeoeffnet = useSeiten(trefferUngeoeffnet, JE_SEITE, q);
  // Bei Treffer in der eingeklappten Gruppe wird sie geöffnet
  const ungeoeffnetZeigen = ungeoeffnetOffen || (!!q && trefferUngeoeffnet.length > 0);
  const allesWartet = frei.some(wartet);
  const ziele = (aktiv: boolean) => frei.filter((p) => an(p) !== aktiv);
  const ungeoeffnetId = `ungeoeffnet-${d.name.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  return (
    <div role="group" aria-label={`In welchen Projekten ist ${anzeigeName(d)} an?`}>
      <p className="text-[13px] text-leise">Laufende Sitzungen sehen eine Änderung erst nach einem Neustart der Sitzung.</p>

      <div className="mt-3 flex flex-wrap items-center gap-3 border-b border-linie pb-3">
        <Schalter an={frei.length > 0 && anZahl === frei.length} gemischt={anZahl > 0 && anZahl < frei.length} warten={allesWartet} gesperrt={frei.length === 0}
          beschriftung={`${anzeigeName(d)} in allen Projekten an`} onChange={() => schalteAlle(ziele(anZahl < frei.length), anZahl < frei.length)} />
        <span className="text-[13.5px] text-text">In allen an</span>
        <span className="zahl text-[12.5px] text-leise">{anZahl} von {frei.length} an</span>
        {projekte.length > 8 && (
          <label className="ml-auto flex h-8 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3 focus-within:border-glut/50 sm:w-56">
            <Search size={14} className="text-leise" aria-hidden />
            <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Projekt suchen" aria-label="Projekte durchsuchen" autoComplete="off"
              className="feld h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none focus-visible:outline-none placeholder:text-still" />
          </label>
        )}
      </div>

      {treffer.length === 0 ? (
        !(q && trefferUngeoeffnet.length > 0) && <p className="py-4 text-center text-[13px] text-leise">{q ? "Kein Projekt passt zur Suche." : "Noch kein Projekt ist schaltbar."}</p>
      ) : (
        <>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-x-6">
            {blatt.eintraege.map((p) => (
              <li key={p.pfad} className="flex min-w-0 items-center gap-3 py-1.5">
                <Schalter an={an(p)} warten={wartet(p)} beschriftung={`${anzeigeName(d)} in ${p.name}`} onChange={() => schalte(p, !an(p))} />
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-text" title={p.pfad}>{p.name}</span>
              </li>
            ))}
          </ul>
          <Seiten s={blatt} label="Seiten der Projekte" className="mt-2" />
        </>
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
                <>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-x-6">
                    {blattUngeoeffnet.eintraege.map((p) => (
                      <li key={p.pfad} className="min-w-0 py-1 text-[13px] text-still"><span className="block truncate" title={p.pfad}>{p.name}</span></li>
                    ))}
                  </ul>
                  <Seiten s={blattUngeoeffnet} label="Seiten der ungeöffneten Projekte" className="mt-2" />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
