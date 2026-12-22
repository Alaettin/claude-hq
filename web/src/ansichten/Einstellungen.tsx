// Einstellungen: Kopfmodell je Zweck und die Ordner, in denen HQ sucht (Claude-Dateien, Projekte, Verknüpfungen).
import { useEffect, useState, type ReactNode } from "react";
import { Check, CircleAlert, FolderOpen, Plus, RotateCcw, X } from "lucide-react";
import { api, standNeuLaden, useStand } from "../daten.ts";
import { Ansichtskopf, Knopf, Leer, Marke, Paneel, vorschau } from "../design/bausteine.tsx";
import { ModellWahl } from "../design/segment.tsx";
import { FAMILIE } from "../team/modelle.tsx";
import { einstellungenLaden, modellSetzen, useEinstellungen, type EinstellungSchluessel } from "../einstellungen.ts";
import type { ChatModell } from "../terminal/chat-typen.ts";
import type { PfadAntwort, PfadFeld, PfadListe } from "../../../server/einstellungen.ts";

const ZEILEN: { schluessel: EinstellungSchluessel; titel: string; satz: string }[] = [
  { schluessel: "chat", titel: "Chat", satz: "Neue Chats starten mit diesem Modell." },
  { schluessel: "terminal", titel: "Terminal", satz: "Claude im Terminal startet mit diesem Modell." },
  { schluessel: "optimieren", titel: "Optimieren", satz: "Mit Claude beheben startet mit diesem Modell." },
];

const FELD: Record<PfadFeld, { titel: string; satz: string }> = {
  claude: { titel: "Claude-Ordner", satz: "Hier liegen CLAUDE.md, settings.json, die Rollen und die Transkripte der Sitzungen." },
  memory: { titel: "Memory-Ordner", satz: "MEMORY.md und alle Memory-Dateien." },
  skills: { titel: "Skills-Ordner", satz: "Eigene Skills, darunter „synced“ für die Skills aus claude.ai." },
  plaene: { titel: "Pläne", satz: "Pläne aus dem Plan-Modus." },
  arbeit: { titel: "Arbeitsordner", satz: "HQ sucht hier bis vier Ebenen tief nach CLAUDE.md und .claude-Ordnern. Die Datei-Zentrale darf hier lesen und schreiben." },
  frei: { titel: "Ordner für freie Chats", satz: "Ein Chat ohne Projekt startet in diesem Ordner. Er entsteht beim ersten freien Chat." },
  startordner: { titel: "Startordner für den Startkontext", satz: "Für diesen Ordner schätzt Optimieren, was Claude beim Start lädt." },
};
const LISTE: Record<PfadListe, { titel: string; satz: string; leer: string }> = {
  projektwurzeln: { titel: "Projektwurzeln", satz: "Jeder Unterordner einer Projektwurzel ist ein Projekt.", leer: "Keine Projektwurzel. Projekte kommen dann nur aus den einzelnen Projektordnern." },
  einzelprojekte: { titel: "Einzelne Projektordner", satz: "Ordner, die selbst ein Projekt sind und in keiner Projektwurzel liegen.", leer: "Kein einzelner Projektordner." },
};

export function Einstellungen() {
  return (
    <>
      <Ansichtskopf titel="Einstellungen" unter="Mit welchem Modell Claude in Claude HQ startet und in welchen Ordnern HQ nach Claude-Dateien und Projekten sucht." />
      <div className="space-y-5">
        <Kopfmodell />
        <Pfade />
        <Ueber />
      </div>
    </>
  );
}

// ---------- Kopfmodell ----------

function Kopfmodell() {
  const { daten, fehler } = useEinstellungen();
  // Sperre je Zeile: eine Änderung hält die anderen Zeilen nicht auf
  const [laeuft, setLaeuft] = useState<ReadonlySet<EinstellungSchluessel>>(new Set());
  const sperren = (k: EinstellungSchluessel, an: boolean) => setLaeuft((alt) => { const neu = new Set(alt); if (an) neu.add(k); else neu.delete(k); return neu; });

  const waehlen = async (k: EinstellungSchluessel, m: ChatModell) => {
    sperren(k, true);
    try {
      await modellSetzen(k, m);
      vorschau(`${ZEILEN.find((z) => z.schluessel === k)!.titel}: ${FAMILIE[m].wort} gespeichert.`);
    } catch (e) {
      vorschau(`Nicht gespeichert, die Auswahl ist zurückgesetzt: ${(e as Error).message}`);
    } finally { sperren(k, false); }
  };

  return (
    <Paneel titel="Kopfmodell" id="kopfmodell-titel" rechts="Gilt für neu gestartete Chats und Terminals, laufende Tabs behalten ihr Modell" innen="px-5 pt-2 pb-3">
      {!daten ? (
        fehler ? (
          <Leer>
            <span>Die Einstellungen ließen sich nicht laden: {fehler}{" "}
              <button type="button" onClick={() => void einstellungenLaden()} className="text-glut underline">Erneut versuchen</button>
            </span>
          </Leer>
        ) : <Leer>Lade die Einstellungen</Leer>
      ) : (
        <ul className="divide-y divide-linie">
          {ZEILEN.map((z) => (
            <li key={z.schluessel} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
              <div className="min-w-0 flex-1 basis-64">
                <h3 className="text-[15px] font-medium text-text">{z.titel}</h3>
                <p className="mt-0.5 text-[14px] text-leise">{z.satz}</p>
              </div>
              <div className="flex flex-col items-start gap-1.5 sm:items-end">
                <ModellWahl label={`Modell für ${z.titel}`} wert={daten.modelle[z.schluessel]} beschaeftigt={laeuft.has(z.schluessel)}
                  onWahl={(m) => void waehlen(z.schluessel, m)} />
                <span className="text-[12px] text-leise">{FAMILIE[daten.modelle[z.schluessel]].wofuer}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Paneel>
  );
}

// ---------- Pfade ----------

type Aenderung = Partial<Record<PfadFeld | "archivOrdner" | "outline", string | null>> & Partial<Record<PfadListe, string[] | null>>;

function Pfade() {
  const [daten, setDaten] = useState<PfadAntwort | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const laden = () => {
    setFehler(null);
    api<PfadAntwort>("/api/einstellungen/pfade").then(setDaten).catch((e: Error) => setFehler(e.message));
  };
  useEffect(laden, []);

  /** Speichert eine Änderung. Liefert die Fehlermeldung oder null; bei Erfolg wird der Bestand neu eingelesen. */
  const speichern = async (was: string, pfade: Aenderung): Promise<string | null> => {
    if (laeuft) return "Es läuft noch eine Änderung.";
    setLaeuft(true);
    try {
      setDaten(await api<PfadAntwort>("/api/einstellungen/pfade", { method: "PUT", json: { pfade } }));
    } catch (e) {
      setLaeuft(false);
      return (e as Error).message;
    }
    vorschau(`${was} gespeichert. HQ liest den Bestand neu ein.`);
    try { await standNeuLaden(); } catch (e) { vorschau(`Gespeichert, aber der Bestand ließ sich nicht neu laden: ${(e as Error).message}`); }
    setLaeuft(false);
    return null;
  };

  if (!daten) {
    return (
      <Paneel titel="Ordner" id="pfade-titel">
        {fehler ? (
          <Leer><span>Die Ordner ließen sich nicht laden: {fehler}{" "}<button type="button" onClick={laden} className="text-glut underline">Erneut versuchen</button></span></Leer>
        ) : <Leer>Lade die Ordner</Leer>}
      </Paneel>
    );
  }

  const feld = (k: PfadFeld) => (
    <PfadZeile key={k} titel={FELD[k].titel} satz={FELD[k].satz} z={daten.felder[k]} pfad entsteht={k === "frei"}
      speichern={(w) => speichern(FELD[k].titel, { [k]: w })} />
  );
  const liste = (k: PfadListe) => (
    <ListenZeile key={k} titel={LISTE[k].titel} satz={LISTE[k].satz} leer={LISTE[k].leer} z={daten.listen[k]}
      speichern={(w) => speichern(LISTE[k].titel, { [k]: w })} />
  );

  return (
    <>
      <Paneel titel="Claude-Dateien" id="pfade-claude" rechts="Wo HQ die Dateien von Claude Code sucht" innen="px-5 pt-2 pb-4">
        <ul className="divide-y divide-linie">{(["claude", "memory", "skills", "plaene"] as PfadFeld[]).map(feld)}</ul>
        <div className="mt-2 rounded-[12px] border border-linie bg-black/15 px-4 py-3">
          <h3 className="text-[13px] font-medium text-text">Daraus ergibt sich</h3>
          <p className="mt-0.5 text-[12.5px] text-leise">Diese Orte legt Claude Code fest oder sie folgen aus den Ordnern oben. Sie lassen sich hier nicht einzeln ändern.</p>
          <dl className="mt-2.5 grid gap-x-5 gap-y-1.5 text-[13px] sm:grid-cols-[auto_minmax(0,1fr)_auto]">
            {daten.fest.map((f) => (
              <div key={f.name} className="contents">
                <dt className="text-leise">{f.name}</dt>
                <dd className="min-w-0 truncate font-mono text-[12.5px] text-text" title={f.pfad}>{f.pfad}</dd>
                <dd><Da an={f.vorhanden} /></dd>
              </div>
            ))}
          </dl>
        </div>
      </Paneel>

      <Paneel titel="Projekte" id="pfade-projekte" rechts="Wo deine Projekte liegen" innen="px-5 pt-2 pb-3">
        <ul className="divide-y divide-linie">
          {liste("projektwurzeln")}
          {liste("einzelprojekte")}
          {feld("arbeit")}
          {feld("frei")}
          <PfadZeile titel="Name des Archivordners" satz="Unterordner einer Projektwurzel mit diesem Namen gelten als archiviert. Ihre Dateien werden nicht geprüft."
            z={{ ...daten.archivOrdner, vorhanden: true }} speichern={(w) => speichern("Name des Archivordners", { archivOrdner: w })} />
          {feld("startordner")}
        </ul>
        <p className="mt-1 text-[12.5px] text-leise">Laufende Chats und Terminals behalten ihren Ordner. Projekte lassen sich je Dienst erst schalten, nachdem sie einmal mit Claude geöffnet wurden.</p>
      </Paneel>

      <Paneel titel="Verknüpfungen" id="pfade-links" innen="px-5 pt-2 pb-3">
        <ul className="divide-y divide-linie">
          <PfadZeile titel="Outline-Adresse" satz="Der Akten-Link auf einer Projektkarte öffnet die Suche in diesem Outline."
            z={{ ...daten.outline, vorhanden: true }} speichern={(w) => speichern("Outline-Adresse", { outline: w })} />
        </ul>
      </Paneel>
    </>
  );
}

function Da({ an }: { an: boolean }) {
  return an
    ? <span className="inline-flex items-center gap-1 text-[12px] whitespace-nowrap text-gut"><Check size={13} aria-hidden />gefunden</span>
    : <span className="inline-flex items-center gap-1 text-[12px] whitespace-nowrap text-warn"><CircleAlert size={13} aria-hidden />fehlt</span>;
}

function Rahmen({ titel, satz, marken, children }: { titel: string; satz: string; marken?: ReactNode; children: ReactNode }) {
  return (
    <li className="grid gap-x-6 gap-y-2 py-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-text">{titel}{marken}</h3>
        <p className="mt-0.5 text-[13.5px] text-leise">{satz}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

const EINGABE = "feld h-9 min-w-0 flex-1 rounded-[10px] border border-linie-stark bg-black/25 px-3 font-mono text-[13px] text-text outline-none focus:border-glut/60 placeholder:text-still";

function PfadZeile({ titel, satz, z, pfad, entsteht, speichern }: {
  titel: string; satz: string; z: { wert: string; vorgabe: string; eigen: boolean; vorhanden: boolean }; pfad?: boolean;
  /** Der Ordner darf fehlen, HQ legt ihn bei Bedarf an */
  entsteht?: boolean;
  speichern: (wert: string | null) => Promise<string | null>;
}) {
  const [entwurf, setEntwurf] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const sichern = async (wert: string | null) => {
    if (wert !== null && wert.trim() === z.wert) { setEntwurf(null); setFehler(null); return; }
    const f = await speichern(wert === null ? null : wert.trim());
    setFehler(f);
    if (!f) setEntwurf(null);
  };
  return (
    <Rahmen titel={titel} satz={satz} marken={z.eigen && <Marke farbe="var(--color-glut)">angepasst</Marke>}>
      {entwurf === null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-56 truncate font-mono text-[13px] text-text" title={z.wert}>{z.wert}</span>
          {pfad && (entsteht && !z.vorhanden ? <span className="text-[12px] whitespace-nowrap text-leise">noch nicht angelegt</span> : <Da an={z.vorhanden} />)}
          <Knopf klein art="rand" onClick={() => { setEntwurf(z.wert); setFehler(null); }} aria-label={`${titel} ändern`}>Ändern</Knopf>
          {z.eigen && (
            <Knopf klein art="leise" onClick={() => void sichern(null)} aria-label={`${titel} auf die Vorgabe zurücksetzen`} title={`Vorgabe: ${z.vorgabe}`}>
              <RotateCcw size={13} aria-hidden />Vorgabe
            </Knopf>
          )}
        </div>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void sichern(entwurf); }}>
          <input autoFocus value={entwurf} onChange={(e) => setEntwurf(e.target.value)} aria-label={titel} spellCheck={false} autoComplete="off"
            aria-invalid={!!fehler || undefined} onKeyDown={(e) => { if (e.key === "Escape") { setEntwurf(null); setFehler(null); } }} className={`${EINGABE} basis-64`} />
          <Knopf klein art="haupt" type="submit">Speichern</Knopf>
          <Knopf klein art="leise" onClick={() => { setEntwurf(null); setFehler(null); }}>Abbrechen</Knopf>
        </form>
      )}
      {fehler && <p className="mt-2 text-[12.5px] text-alarm" role="alert">{fehler}</p>}
      {entwurf !== null && !fehler && <p className="mt-2 truncate text-[12px] text-still">Vorgabe: <span className="font-mono">{z.vorgabe}</span></p>}
    </Rahmen>
  );
}

function ListenZeile({ titel, satz, leer, z, speichern }: {
  titel: string; satz: string; leer: string; z: PfadAntwort["listen"][PfadListe]; speichern: (wert: string[] | null) => Promise<string | null>;
}) {
  const [neu, setNeu] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const aktuell = z.werte.map((w) => w.pfad);
  const sichern = async (wert: string[] | null) => {
    const f = await speichern(wert);
    setFehler(f);
    return !f;
  };
  const dazu = async () => {
    const p = neu.trim();
    if (!p) return;
    if (await sichern([...aktuell, p])) setNeu("");
  };
  return (
    <Rahmen titel={titel} satz={satz} marken={z.eigen && <Marke farbe="var(--color-glut)">angepasst</Marke>}>
      {z.werte.length === 0 ? <p className="text-[13px] text-leise">{leer}</p> : (
        <ul className="space-y-1.5">
          {z.werte.map((w) => (
            <li key={w.pfad} className="flex items-center gap-3 rounded-[10px] border border-linie bg-black/15 py-1.5 pr-1.5 pl-3">
              <FolderOpen size={14} className="shrink-0 text-still" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-text" title={w.pfad}>{w.pfad}</span>
              <Da an={w.vorhanden} />
              <button type="button" onClick={() => void sichern(aktuell.filter((p) => p !== w.pfad))} aria-label={`${w.pfad} aus ${titel} entfernen`} title="Entfernen"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-leise hover:bg-white/[0.06] hover:text-alarm">
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void dazu(); }}>
        <input value={neu} onChange={(e) => setNeu(e.target.value)} placeholder="Ordner mit vollem Pfad" aria-label={`Ordner zu ${titel} hinzufügen`} spellCheck={false} autoComplete="off"
          aria-invalid={!!fehler || undefined} className={`${EINGABE} basis-64`} />
        <Knopf klein art="rand" type="submit" disabled={!neu.trim()}><Plus size={14} aria-hidden />Hinzufügen</Knopf>
        {z.eigen && (
          <Knopf klein art="leise" onClick={() => void sichern(null)} aria-label={`${titel} auf die Vorgabe zurücksetzen`} title={`Vorgabe: ${z.vorgabe.join(", ") || "leer"}`}>
            <RotateCcw size={13} aria-hidden />Vorgabe
          </Knopf>
        )}
      </form>
      {fehler && <p className="mt-2 text-[12.5px] text-alarm" role="alert">{fehler}</p>}
    </Rahmen>
  );
}

// ---------- Über ----------

function Ueber() {
  const stand = useStand();
  const neueste = stand.claude[0];
  const zeilen: [string, string][] = [
    ["Adresse", location.origin],
    ["Claude Code", neueste ? `Version ${neueste.version}, ${neueste.pfad}` : "nicht gefunden"],
    ["Benutzerordner", stand.pfade.home],
  ];
  return (
    <Paneel titel="Über diese Instanz" id="ueber-titel" rechts="Nur zur Ansicht" innen="px-5 pt-3 pb-4">
      <dl className="grid gap-x-5 gap-y-1.5 text-[13px] sm:grid-cols-[auto_minmax(0,1fr)]">
        {zeilen.map(([k, v]) => (
          <div key={k} className="contents"><dt className="text-leise">{k}</dt><dd className="min-w-0 truncate font-mono text-[12.5px] text-text" title={v}>{v}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-[12.5px] text-leise">Der Port lässt sich nur beim Start über die Variable HQ_PORT ändern. Anmeldeschlüssel und Sicherungen liegen im Ordner von Claude HQ.</p>
    </Paneel>
  );
}
