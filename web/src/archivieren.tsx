// Archivieren und Wiederherstellen: gemeinsame Datenschicht, Bestätigungsdialog und Meldung mit "Rückgängig".
// Jede Ansicht ruft nur archivieren(...) bzw. wiederherstellen(...) auf; ArchivHost (einmal in App) zeigt Dialog und Meldung.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Archive, ArchiveRestore, Bot, Brain, CircleAlert, ClipboardList, Puzzle, LayoutGrid, ArrowRight, Check, Trash2, type LucideIcon } from "lucide-react";
import { api, standNeuLaden } from "./daten.ts";
import { Knopf } from "./design/bausteine.tsx";
import { Hintergrund, useDialog } from "./ansichten/DienstDialoge.tsx";
import { kurzpfad, zahl } from "./format.ts";
import { ARCHIV_CODE_NAME, ARCHIV_CODE_STAND } from "./archiv-typen.ts";
import type { ArchivAntwort, ArchivArt, ArchivEintrag, ArchivNamenskonflikt, ArchivVorschau, ArchivZurueckAntwort } from "./archiv-typen.ts";

// ---------- Arten ----------

export const ART: Record<ArchivArt, { wort: string; mehrzahl: string; Icon: LucideIcon; farbe: string }> = {
  projekt: { wort: "Projekt", mehrzahl: "Projekte", Icon: LayoutGrid, farbe: "var(--color-glut)" },
  memory: { wort: "Memory", mehrzahl: "Memory", Icon: Brain, farbe: "#c7b8ff" },
  skill: { wort: "Skill", mehrzahl: "Skills", Icon: Puzzle, farbe: "#f08fb8" },
  agent: { wort: "Agent", mehrzahl: "Agents", Icon: Bot, farbe: "#b5d65a" },
  plan: { wort: "Plan", mehrzahl: "Pläne", Icon: ClipboardList, farbe: "var(--color-warn)" },
};

const LEAD: Record<ArchivArt, string> = {
  projekt: "Der Projektordner bleibt, wo er ist. HQ blendet das Projekt aus und archiviert seine Memory-Einträge.",
  memory: "Der Eintrag verschwindet aus dem Memory-Index, seine Datei wandert ins Archiv.",
  skill: "Der Skill bleibt installiert, wird aber abgeschaltet und steht nicht mehr im Startkontext.",
  agent: "Die Agent-Datei wandert ins Archiv und steht Claude nicht mehr zur Verfügung.",
  plan: "Der Plan wandert in den Unterordner archiv.",
};

export const ersparnisText = (n: number | null) =>
  n === null ? "Ersparnis nicht messbar" : n === 0 ? "Spart beim Start nichts" : `spart rund ${zahl(n)} Tokens je Sitzung`;

// ---------- Daten ----------

// Der Schnappschuss ist ein Objekt, das nur bei einer Änderung ersetzt wird (Voraussetzung für useSyncExternalStore)
let schnappschuss: { daten: ArchivAntwort | null; fehler: string | null } = { daten: null, fehler: null };
let laeuft: Promise<void> | null = null;
const hoerer = new Set<() => void>();
const setze = (neu: typeof schnappschuss) => { schnappschuss = neu; for (const h of hoerer) h(); };

export function archivLaden(): Promise<void> {
  laeuft ??= api<ArchivAntwort>("/api/archiv")
    .then((a) => setze({ daten: a, fehler: null }))
    // Bei einem Fehler bleiben die zuletzt geladenen Daten stehen
    .catch((e) => setze({ daten: schnappschuss.daten, fehler: (e as Error).message }))
    .finally(() => { laeuft = null; });
  return laeuft;
}

export function useArchiv() {
  const s = useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => schnappschuss);
  useEffect(() => { void archivLaden(); }, []);
  return s;
}

async function alleNeuLaden() {
  await Promise.all([standNeuLaden(true).catch(() => {}), archivLaden()]);
}

// ---------- Aufrufe aus den Ansichten ----------

const EREIGNIS_FRAGE = "hq-archiv-frage";
const EREIGNIS_MELDUNG = "hq-archiv-meldung";
const EREIGNIS_KLAERUNG = "hq-archiv-klaerung";

interface Meldung { text: string; rueckgaengig?: { id: string; name: string }; fehler?: boolean }
const meldeArchiv = (m: Meldung) => window.dispatchEvent(new CustomEvent<Meldung>(EREIGNIS_MELDUNG, { detail: m }));

type EintragKurz = Pick<ArchivEintrag, "id" | "name"> & Partial<Pick<ArchivEintrag, "art" | "dateien" | "lage" | "hinweis">>;
// Klärung: Namenskonflikt beim Wiederherstellen oder Merker verwerfen (mit Warnung, was bleibt)
interface Klaerung { art: "konflikt" | "verwerfen"; eintrag: EintragKurz; vorschlag?: string; text?: string }
const klaeren = (k: Klaerung) => window.dispatchEvent(new CustomEvent<Klaerung>(EREIGNIS_KLAERUNG, { detail: k }));
const fehlerDaten = (e: unknown) => (e as { daten?: Partial<Omit<ArchivNamenskonflikt, "code">> & { code?: string } }).daten;

/** Öffnet den Bestätigungsdialog; geschrieben wird erst nach Bestätigung. */
export function archivieren(art: ArchivArt, id: string, name = id) {
  window.dispatchEvent(new CustomEvent(EREIGNIS_FRAGE, { detail: { art, id, name } }));
}

async function zurueckLegen(eintrag: EintragKurz, neuerName: boolean) {
  const r = await api<ArchivZurueckAntwort>("/api/archiv/zurueck", { method: "POST", json: neuerName ? { id: eintrag.id, neuerName: true } : { id: eintrag.id } });
  await alleNeuLaden();
  meldeArchiv({ text: `„${eintrag.name}“ ist wiederhergestellt.${r.hinweis ? ` ${r.hinweis}` : ""}` });
}

export async function wiederherstellen(eintrag: EintragKurz) {
  try {
    await zurueckLegen(eintrag, false);
    return true;
  } catch (e) {
    const d = fehlerDaten(e);
    // Am alten Ort liegt inzwischen eine andere Datei: der Dialog bietet neuen Namen oder Merker verwerfen an
    if (d?.code === ARCHIV_CODE_NAME && d.vorschlag) klaeren({ art: "konflikt", eintrag, vorschlag: d.vorschlag, text: (e as Error).message });
    else meldeArchiv({ text: (e as Error).message || "Das Wiederherstellen ist fehlgeschlagen.", fehler: true });
    return false;
  }
}

/** Fragt nach und entfernt dann nur den Merklisteneintrag; Dateien bleiben, wo sie sind. */
export function merkerVerwerfen(eintrag: EintragKurz) {
  klaeren({ art: "verwerfen", eintrag });
}

// ---------- Host: Dialog und Meldung ----------

interface Frage { art: ArchivArt; id: string; name: string }

export function ArchivHost() {
  const [frage, setFrage] = useState<Frage | null>(null);
  const [klaerung, setKlaerung] = useState<(Klaerung & { nr: number }) | null>(null);
  const [meldung, setMeldung] = useState<(Meldung & { nr: number }) | null>(null);
  const nr = useRef(0);

  useEffect(() => {
    const auf = (e: Event) => setFrage((e as CustomEvent<Frage>).detail);
    const zeige = (e: Event) => setMeldung({ ...(e as CustomEvent<Meldung>).detail, nr: ++nr.current });
    const klaere = (e: Event) => setKlaerung({ ...(e as CustomEvent<Klaerung>).detail, nr: ++nr.current });
    window.addEventListener(EREIGNIS_FRAGE, auf);
    window.addEventListener(EREIGNIS_MELDUNG, zeige);
    window.addEventListener(EREIGNIS_KLAERUNG, klaere);
    return () => {
      window.removeEventListener(EREIGNIS_FRAGE, auf);
      window.removeEventListener(EREIGNIS_MELDUNG, zeige);
      window.removeEventListener(EREIGNIS_KLAERUNG, klaere);
    };
  }, []);

  // Die Meldung verschwindet nach zehn Sekunden, die mit "Rückgängig" etwas länger, damit sie erreichbar bleibt
  useEffect(() => {
    if (!meldung) return;
    const t = setTimeout(() => setMeldung(null), meldung.rueckgaengig ? 12_000 : 5_000);
    return () => clearTimeout(t);
  }, [meldung]);

  const bestaetigt = async (f: Frage, stand: string) => {
    const r = await api<{ eintrag: ArchivEintrag }>("/api/archiv", { method: "POST", json: { art: f.art, id: f.id, stand } });
    setFrage(null);
    await alleNeuLaden();
    const e = r.eintrag;
    meldeArchiv({
      text: `„${e.name}“ ist archiviert${e.ersparnis ? `. Das spart rund ${zahl(e.ersparnis)} Tokens je Sitzung.` : "."}`,
      rueckgaengig: { id: e.id, name: e.name },
    });
  };

  const rueckgaengig = async () => {
    const r = meldung?.rueckgaengig;
    if (!r) return;
    setMeldung(null);
    await wiederherstellen(r);
  };

  return (
    <>
      {frage && <ArchivDialog key={`${frage.art}:${frage.id}`} frage={frage} abbrechen={() => setFrage(null)} bestaetigen={(stand) => bestaetigt(frage, stand)} />}
      {klaerung && <KlaerungsDialog key={klaerung.nr} k={klaerung} schliessen={() => setKlaerung(null)} />}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 handy:bottom-[calc(var(--leiste)+1rem)] z-[55] flex justify-center px-4" role="status" aria-live="polite">
        <AnimatePresence mode="wait">
          {meldung && (
            <motion.div key={meldung.nr} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
              className="glas pointer-events-auto flex max-w-full items-center gap-3 rounded-full! py-2 pr-2.5 pl-5 text-[14px]">
              {meldung.fehler ? <CircleAlert size={16} className="shrink-0 text-alarm" aria-hidden /> : <Check size={16} className="shrink-0 text-gut" aria-hidden />}
              <span className="min-w-0">{meldung.text}</span>
              {meldung.rueckgaengig && (
                <button type="button" onClick={() => void rueckgaengig()}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-glut/10 px-3 text-[13px] font-medium text-glut hover:bg-glut/20">
                  <ArchiveRestore size={14} aria-hidden />Rückgängig
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

// ---------- Dialog ----------

const ohneMarkdown = (z: string) => z.replace(/^\s*[-*]\s*/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "");
const zeilenWort = (n: number) => (n === 1 ? "1 Zeile" : `${n} Zeilen`);

function ArchivDialog({ frage, abbrechen, bestaetigen }: { frage: Frage; abbrechen: () => void; bestaetigen: (stand: string) => Promise<void> }) {
  const ref = useRef<HTMLDivElement>(null);
  const abbruch = useRef<HTMLButtonElement>(null);
  const meldungRef = useRef<HTMLParagraphElement>(null);
  const [vorschau, setVorschau] = useState<ArchivVorschau | null>(null);
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [schreibt, setSchreibt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  // Zähler zum Neuladen der Vorschau, wenn sich der Stand zwischen Vorschau und Archivieren geändert hat
  const [ladung, setLadung] = useState(0);
  const taste = useDialog(ref, () => { if (!schreibt) abbrechen(); }, abbruch, "hq-haupt");

  useEffect(() => {
    let aus = false;
    api<ArchivVorschau>(`/api/archiv/vorschau?art=${encodeURIComponent(frage.art)}&id=${encodeURIComponent(frage.id)}`)
      .then((v) => { if (!aus) setVorschau(v); })
      .catch((e) => { if (!aus) setLadefehler((e as Error).message); });
    return () => { aus = true; };
  }, [frage.art, frage.id, ladung]);

  // Der gesperrte Knopf verliert den Fokus: auf die Fehlermeldung holen, damit Esc und Tab im Dialog bleiben
  useEffect(() => { if (fehler) meldungRef.current?.focus(); }, [fehler]);
  const standRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (ladung > 0) standRef.current?.focus(); }, [ladung]);

  const los = async () => {
    if (!vorschau) return;
    setSchreibt(true); setFehler(null);
    try { await bestaetigen(vorschau.stand); } catch (e) {
      if (fehlerDaten(e)?.code === ARCHIV_CODE_STAND) {
        setVorschau(null);
        setLadung((n) => n + 1);
      } else {
        setFehler((e as Error).message || "Das Archivieren ist fehlgeschlagen.");
      }
      setSchreibt(false);
    }
  };
  const nachruecken = vorschau?.grenze?.nachruecken ?? [];
  const verdraengt = vorschau?.grenze?.verdraengt ?? [];

  const { Icon, wort, farbe } = ART[frage.art];
  const fehlerText = ladefehler ?? fehler;
  const neuZeilen = vorschau ? [
    vorschau.claudeMdNeu ? { ziel: "~/.claude/CLAUDE.md", zeile: vorschau.claudeMdNeu } : null,
    vorschau.memoryVerweisNeu ? { ziel: "MEMORY.md", zeile: vorschau.memoryVerweisNeu } : null,
  ].filter((x): x is { ziel: string; zeile: string } => !!x) : [];

  return (
    <Hintergrund schliessen={() => { if (!schreibt) abbrechen(); }}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="archiv-titel" aria-describedby="archiv-text" onKeyDown={taste}
        className="glas flex max-h-[calc(100vh-3rem)] w-full max-w-[560px] flex-col p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${farbe} 14%, transparent)`, color: farbe }}>
            <Icon size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="archiv-titel" className="font-titel text-[18px] leading-snug break-words text-text">{wort} „{frage.name}“ archivieren?</h2>
            <p id="archiv-text" className="mt-1 text-[14px] text-leise">{LEAD[frage.art]} Du kannst es jederzeit im Bereich Archiv zurückholen.</p>
          </div>
        </div>

        <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {!vorschau && !fehlerText && <p className="text-[14px] text-leise">Prüfe, was sich ändert …</p>}

          {ladung > 0 && (
            <p ref={standRef} tabIndex={-1} role="status" className="rounded-[10px] border border-violett/30 bg-violett/[0.08] px-3 py-2 text-[13px] text-[#d9d2ff]">
              Der Stand hat sich inzwischen geändert, vermutlich hat Claude eine der Dateien geschrieben. Die Vorschau ist neu geladen: bitte prüfe sie und bestätige erneut.
            </p>
          )}

          {vorschau && (
            <>
              <div className="rounded-[12px] border border-linie bg-black/15 px-4 py-3">
                {vorschau.ersparnis ? (
                  <div className="flex items-baseline gap-2.5">
                    <span className="zahl font-titel text-[28px] leading-none text-gut">{zahl(vorschau.ersparnis)}</span>
                    <span className="text-[14px] text-text">Tokens weniger je Sitzung, geschätzt</span>
                  </div>
                ) : vorschau.ersparnis === 0 && nachruecken.length > 0 ? (
                  <div className="text-[14px] text-text">
                    Spart keine Tokens, aber {zeilenWort(nachruecken.length)}, die bisher abgeschnitten {nachruecken.length === 1 ? "war, wird" : "waren, werden"} wieder geladen.
                  </div>
                ) : (
                  <div className="text-[14px] text-text">{ersparnisText(vorschau.ersparnis)}.</div>
                )}
                {!!vorschau.ersparnis && nachruecken.length > 0 && (
                  <div className="mt-2 text-[13px] text-leise">Außerdem {nachruecken.length === 1 ? "rückt 1 Zeile" : `rücken ${nachruecken.length} Zeilen`} nach, die bisher hinter der Ladegrenze {nachruecken.length === 1 ? "lag" : "lagen"}.</div>
                )}
                {nachruecken.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-[12.5px] text-leise">
                    {nachruecken.slice(0, 3).map((z, i) => <li key={`${i}:${z}`} className="truncate" title={z}>{ohneMarkdown(z)}</li>)}
                    {nachruecken.length > 3 && <li>und {nachruecken.length - 3} weitere</li>}
                  </ul>
                )}
                {verdraengt.length > 0 && (
                  <div className="mt-2 text-[13px] text-warn">
                    {verdraengt.length === 1 ? "1 Zeile rutscht" : `${verdraengt.length} Zeilen rutschen`} dadurch hinter die Ladegrenze und {verdraengt.length === 1 ? "wird" : "werden"} nicht mehr geladen: {verdraengt.slice(0, 3).map(ohneMarkdown).join(", ")}{verdraengt.length > 3 ? " …" : ""}
                  </div>
                )}
              </div>

              <section aria-labelledby="archiv-passiert">
                <h3 id="archiv-passiert" className="mb-1.5 text-[13px] font-medium text-text">Was passiert</h3>
                <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-[12px] bg-black/20 px-4 py-3 text-[13px] text-[#c3cbe6]">
                  {vorschau.dateien.map((d) => (
                    <li key={d.von} className="min-w-0">
                      <span className="block truncate font-mono text-[12px]" title={d.von}>{kurzpfad(d.von)}</span>
                      <span className="flex min-w-0 items-center gap-1.5 text-leise"><ArrowRight size={12} className="shrink-0" aria-hidden /><span className="truncate font-mono text-[12px]" title={d.nach}>{kurzpfad(d.nach)}</span></span>
                    </li>
                  ))}
                  {vorschau.indexzeilen.map((z) => (
                    <li key={`${z.datei}:${z.zeile}`} className="min-w-0">
                      <span className="block text-[12px] text-leise">Zeile aus {z.datei}{z.abschnitt ? `, ${z.abschnitt.replace(/^#+\s*/, "")}` : ""}</span>
                      <span className="block truncate" title={z.zeile}>{ohneMarkdown(z.zeile)}</span>
                    </li>
                  ))}
                  {vorschau.settings && (
                    <li>
                      <span className="block text-[12px] text-leise">~/.claude/settings.json</span>
                      skillOverrides: „{vorschau.settings.skill}“ von {vorschau.settings.vorher ? `„${vorschau.settings.vorher}“` : "nicht gesetzt"} auf „off“
                    </li>
                  )}
                  {vorschau.dateien.length === 0 && vorschau.indexzeilen.length === 0 && !vorschau.settings && (
                    <li>Es wird keine Datei verschoben, HQ merkt sich nur den Eintrag.</li>
                  )}
                </ul>
              </section>

              {vorschau.hinweise.length > 0 && (
                <ul className="space-y-1 text-[13px] leading-relaxed text-leise">
                  {vorschau.hinweise.map((h) => <li key={h} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-leise" aria-hidden />{h}</li>)}
                </ul>
              )}

              {neuZeilen.length > 0 && (
                <div className="rounded-[12px] border border-violett/25 bg-violett/[0.06] px-4 py-3 text-[13px] leading-relaxed text-[#d9d2ff]">
                  HQ fügt dafür einmalig {neuZeilen.length === 1 ? "eine Zeile" : "je eine Zeile"} in {neuZeilen.map((n) => n.ziel).join(" und ")} ein, damit Claude das Archiv kennt und es nur auf deine Bitte liest.
                  <ul className="mt-2 space-y-1">
                    {neuZeilen.map((n) => <li key={n.ziel} className="rounded-[8px] bg-black/25 px-2.5 py-1.5 font-mono text-[11.5px] break-words text-[#c3cbe6]">{n.zeile}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}

          {fehlerText && <p ref={meldungRef} tabIndex={-1} role="alert" className="rounded-[10px] border border-alarm/40 bg-alarm/10 px-3 py-2 text-[13px] text-alarm">{fehlerText}</p>}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Knopf ref={abbruch} onClick={abbrechen} disabled={schreibt}>{ladefehler ? "Schließen" : "Abbrechen"}</Knopf>
          {!ladefehler && (
            <Knopf art="haupt" onClick={() => void los()} disabled={!vorschau || schreibt}>
              <Archive size={15} aria-hidden />{schreibt ? "Archiviere …" : "Archivieren"}
            </Knopf>
          )}
        </div>
      </div>
    </Hintergrund>
  );
}

// ---------- Klärung: Namenskonflikt und Merker verwerfen ----------

function KlaerungsDialog({ k, schliessen }: { k: Klaerung; schliessen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const abbruch = useRef<HTMLButtonElement>(null);
  const meldungRef = useRef<HTMLParagraphElement>(null);
  // Aus dem Konflikt heraus führt "Merker verwerfen" erst auf die Warnung
  const [modus, setModus] = useState(k.art);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const taste = useDialog(ref, () => { if (!laeuft) schliessen(); }, abbruch, "hq-haupt");
  useEffect(() => { if (fehler) meldungRef.current?.focus(); }, [fehler]);
  const e = k.eintrag;

  const tu = async (f: () => Promise<void>) => {
    setLaeuft(true); setFehler(null);
    try { await f(); schliessen(); } catch (x) { setFehler((x as Error).message || "Das hat nicht geklappt."); setLaeuft(false); }
  };
  const unterNeuemNamen = () => tu(() => zurueckLegen(e, true));
  const verwerfen = () => tu(async () => {
    await api("/api/archiv/verwerfen", { method: "POST", json: { id: e.id } });
    await alleNeuLaden();
    meldeArchiv({ text: `Der Merker für „${e.name}“ ist verworfen. Dateien und Einstellungen bleiben, wie sie sind.` });
  });

  const titel = modus === "konflikt" ? `„${e.name}“ lässt sich nicht an den alten Platz zurücklegen` : `Merker für „${e.name}“ verwerfen?`;
  return (
    <Hintergrund schliessen={() => { if (!laeuft) schliessen(); }}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="klaerung-titel" aria-describedby="klaerung-text" onKeyDown={taste}
        className="glas flex max-h-[calc(100vh-3rem)] w-full max-w-[560px] flex-col p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-warn/15 text-warn">
            {modus === "konflikt" ? <CircleAlert size={18} aria-hidden /> : <Trash2 size={18} aria-hidden />}
          </span>
          <h2 id="klaerung-titel" className="min-w-0 font-titel text-[18px] leading-snug break-words text-text">{titel}</h2>
        </div>

        <div id="klaerung-text" className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-[14px] leading-relaxed text-leise">
          {modus === "konflikt" ? (
            <>
              <p>{k.text}. Vermutlich hat Claude die Datei inzwischen neu angelegt.</p>
              <p>
                Legst du die archivierte Fassung unter neuem Namen zurück, bleiben beide erhalten. Sie heißt dann
                {" "}<span className="font-mono text-[13px] text-text">{k.vorschlag}</span>, und die Indexzeile verweist auf diesen Namen.
              </p>
              <p>Oder du verwirfst den Merker: die archivierte Datei bleibt im Archiv liegen, HQ führt sie nur nicht mehr.</p>
            </>
          ) : (
            <>
              {e.hinweis && <p className="text-text">{e.hinweis}</p>}
              <p>
                HQ vergisst nur diesen Archiveintrag. Dateien, Indexzeilen und Einstellungen bleiben genau so, wie sie gerade sind.
                Über HQ lässt sich der Eintrag danach nicht mehr wiederherstellen; eine archivierte Datei müsstest du selbst zurückholen.
              </p>
              {!!e.dateien?.length && (
                <ul className="space-y-1.5 rounded-[12px] bg-black/20 px-4 py-3 text-[13px] text-[#c3cbe6]">
                  {e.dateien.map((d) => (
                    <li key={d.von} className="min-w-0">
                      <span className="block text-[12px] text-leise">bleibt liegen, archiviert unter</span>
                      <span className="block truncate font-mono text-[12px]" title={d.nach}>{kurzpfad(d.nach)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {e.art === "skill" && <p>Der Wert in ~/.claude/settings.json bleibt, wie er ist.</p>}
            </>
          )}
          {fehler && <p ref={meldungRef} tabIndex={-1} role="alert" className="rounded-[10px] border border-alarm/40 bg-alarm/10 px-3 py-2 text-[13px] text-alarm">{fehler}</p>}
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Knopf ref={abbruch} onClick={schliessen} disabled={laeuft}>Abbrechen</Knopf>
          {modus === "konflikt" ? (
            <>
              <Knopf art="rand" onClick={() => setModus("verwerfen")} disabled={laeuft}><Trash2 size={15} aria-hidden />Merker verwerfen</Knopf>
              <Knopf art="haupt" onClick={() => void unterNeuemNamen()} disabled={laeuft}>
                <ArchiveRestore size={15} aria-hidden />{laeuft ? "Lege zurück …" : "Unter neuem Namen zurücklegen"}
              </Knopf>
            </>
          ) : (
            <Knopf art="haupt" onClick={() => void verwerfen()} disabled={laeuft}>
              <Trash2 size={15} aria-hidden />{laeuft ? "Verwerfe …" : "Merker verwerfen"}
            </Knopf>
          )}
        </div>
      </div>
    </Hintergrund>
  );
}
