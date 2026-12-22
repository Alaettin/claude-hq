import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Check, ChevronDown, Copy, FileText, Library, Sparkles, Trash2 } from "lucide-react";
import { useStand, type Befund, type Schwere } from "../daten.ts";
import { gehe, useOrt } from "../navigation.ts";
import { Ansichtskopf, Chip, Knopf, Leer, Marke, Paneel, vorschau } from "../design/bausteine.tsx";
import { RING_FARBEN } from "../design/Kontextkern.tsx";
import { Fuellstand } from "../design/diagramme.tsx";
import { SCHWERE, SCHWERE_REIHE, SchwereMarke } from "../design/zustand.tsx";
import { kurzpfad, vor, zahl } from "../format.ts";
import { ART, archivieren, ersparnisText, merkerVerwerfen, useArchiv, wiederherstellen } from "../archivieren.tsx";
import { terminalStarten } from "../Schnellstart.tsx";
import { Aktionsleiste, LEISTE_PLATZ } from "../design/aktionsleiste.tsx";
import { ModellWahl } from "../design/segment.tsx";
import { useEinstellungen } from "../einstellungen.ts";
import { baueSammelauftrag, sammelOrdner, zuViele } from "../sammelauftrag.ts";
import { AUFTRAG_MAX, type ChatModell } from "../terminal/chat-typen.ts";
import { VORSCHLAG_AB_TAGEN, ARCHIV_ARTEN, type ArchivArt, type ArchivEintrag, type Startkontext, type StartkontextSkill } from "../archiv-typen.ts";

const ERST_ZEIGEN = 6;
const SKILLS_ERST = 10;

export function Optimieren() {
  const stand = useStand();
  const { param } = useOrt();
  const ziel = param.get("befund");
  const vorgabe = param.get("schwere") as Schwere | null;
  const [schweren, setSchweren] = useState<Set<Schwere>>(() => new Set(vorgabe ? [vorgabe] : SCHWERE_REIHE));
  const [pruefung, setPruefung] = useState<string | null>(null);
  const [offen, setOffen] = useState<string | null>(ziel);
  const [alle, setAlle] = useState<Set<Schwere>>(new Set());
  const { daten: archiv, fehler: archivFehler } = useArchiv();
  const { daten: einstellungen } = useEinstellungen();
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [startModell, setStartModell] = useState<ChatModell | null>(null);
  const [sammelStartet, setSammelStartet] = useState(false);

  useEffect(() => {
    if (!ziel) return;
    setOffen(ziel);
    requestAnimationFrame(() => document.getElementById(`befund-${ziel}`)?.scrollIntoView({ block: "center" }));
  }, [ziel]);

  const pruefungen = useMemo(() => {
    const z: Record<string, number> = {};
    for (const b of stand.befunde) z[b.pruefung] = (z[b.pruefung] ?? 0) + 1;
    return Object.entries(z).sort((a, b) => b[1] - a[1]);
  }, [stand.befunde]);

  const gefiltert = stand.befunde.filter((b) => schweren.has(b.schwere) && (!pruefung || b.pruefung === pruefung));
  // Wirksame Auswahl: nur Befunde mit Auftrag, die es noch gibt und die der Filter zeigt (abgeleitet, nicht gespiegelt)
  const wirksam = gefiltert.filter((b) => b.auftrag && gewaehlt.has(b.id));
  // Zeigt die Vorgabe aus den Einstellungen; solange sie nicht geladen ist, steht nichts als gewählt da. Der Server löst die Vorgabe selbst auf.
  const angezeigt: ChatModell | null = startModell ?? einstellungen?.modelle.optimieren ?? null;
  const sammel = wirksam.map((b) => ({ titel: b.titel, datei: b.datei, auftrag: b.auftrag! }));
  const zuGross = zuViele(sammel);
  const auswahlWechseln = (ids: string[]) => setGewaehlt((alt) => {
    const neu = new Set(alt);
    const alleDrin = ids.every((i) => neu.has(i));
    for (const i of ids) { if (alleDrin) neu.delete(i); else neu.add(i); }
    return neu;
  });
  const einzelWechseln = (id: string) => auswahlWechseln([id]);
  // Ganze Gruppe wählen klappt sie auf, damit alle gewählten Karten sichtbar sind
  const gruppeWechseln = (s: Schwere, ids: string[]) => {
    if (!ids.every((i) => gewaehlt.has(i))) setAlle((a) => new Set(a).add(s));
    auswahlWechseln(ids);
  };
  const auswahlLeeren = () => { setGewaehlt(new Set()); setStartModell(null); };
  const sammelBeheben = async () => {
    if (sammelStartet || wirksam.length === 0) return;
    if (zuGross > 0) {
      vorschau(`Die Auswahl ist um ${zuGross} ${zuGross === 1 ? "Befund" : "Befunde"} zu groß für einen Chat. Wähle weniger Befunde aus.`);
      return;
    }
    setSammelStartet(true);
    const auftrag = baueSammelauftrag(sammel);
    const ordner = sammelOrdner(wirksam);
    // Ein Modell geht nur mit, wenn es in der Leiste ausdrücklich gewählt wurde; sonst entscheidet der Server nach zweck
    const wahl = { auftrag, zweck: "optimieren" as const, ...(startModell ? { modell: startModell } : {}) };
    const id = await terminalStarten(ordner ? { art: "chat", ordner, ...wahl } : { art: "chat", frei: true, ...wahl });
    setSammelStartet(false);
    if (id) auswahlLeeren();
  };
  const umschalten = (s: Schwere) => setSchweren((alt) => {
    const neu = new Set(alt);
    if (neu.has(s) && neu.size > 1) neu.delete(s); else neu.add(s);
    return neu;
  });
  const zumArchiv = () => document.getElementById("archiv")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <Ansichtskopf
        titel="Optimieren"
        unter={`${stand.befunde.length} Befunde aus ${pruefungen.length} Prüfungen. Nichts wird von selbst geändert: Jeder Befund bringt einen fertigen Auftrag mit, den Claude im passenden Ordner abarbeitet, und du gibst jede Änderung frei.`}
        rechts={
          <Knopf klein art="rand" onClick={zumArchiv}>
            <Archive size={14} aria-hidden />Archiv<span className="zahl text-leise">{archiv?.eintraege.length ?? 0}</span>
          </Knopf>
        }
      />

      <Startkontextbereich k={archiv?.startkontext ?? null} eintraege={archiv?.eintraege ?? []} fehler={archivFehler} />

      {archiv && archiv.vorschlaege.length > 0 && (
        <section aria-labelledby="vorschlaege-titel" className="mt-5 rounded-[16px] border border-linie px-5 py-4">
          <h2 id="vorschlaege-titel" className="text-[15px] font-semibold text-text">Seit über {VORSCHLAG_AB_TAGEN} Tagen unverändert</h2>
          <p className="mt-0.5 text-[13px] text-leise">
            An diesen Projekten hat sich lange nichts getan.{" "}
            {archiv.vorschlagSumme !== null
              ? `Archiviert spart ihr Memory-Eintrag zusammen rund ${zahl(archiv.vorschlagSumme)} Tokens je Sitzung.`
              : "Die Werte je Projekt lassen sich nicht addieren: der Memory-Index wird abgeschnitten, und für jede entfernte Zeile rückt eine bisher abgeschnittene nach."}
          </p>
          <ul className="mt-3 divide-y divide-linie">
            {archiv.vorschlaege.map((v) => (
              <li key={v.pfad} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="truncate text-[14px] font-medium text-text">{v.projekt}</div>
                  <div className="text-[12px] text-leise">{v.tage} Tage unverändert, zuletzt {vor(v.letzteAenderung, stand.erstellt)}</div>
                </div>
                <span className="text-[13px] text-leise">{v.ersparnis ? `spart rund ${zahl(v.ersparnis)} Tokens` : "spart beim Start nichts"}</span>
                <Knopf klein art="rand" onClick={() => archivieren("projekt", v.projekt)} aria-label={`Projekt ${v.projekt} archivieren`}>
                  <Archive size={14} aria-hidden />Archivieren
                </Knopf>
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className="mt-10 mb-3 font-titel text-[22px] font-medium text-text">Befunde</h2>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {SCHWERE_REIHE.map((s) => {
          const n = stand.befunde.filter((b) => b.schwere === s).length;
          const { Icon, farbe, wort } = SCHWERE[s];
          return (
            <Chip key={s} aktiv={schweren.has(s)} onClick={() => umschalten(s)} disabled={n === 0}>
              <Icon size={14} style={{ color: farbe }} aria-hidden />{wort}<span className="zahl text-leise">{n}</span>
            </Chip>
          );
        })}
        <span className="mx-2 h-5 w-px bg-linie" aria-hidden />
        <Chip aktiv={pruefung === null} onClick={() => setPruefung(null)}>Alle Prüfungen</Chip>
        {pruefungen.map(([p, n]) => (
          <Chip key={p} aktiv={pruefung === p} onClick={() => setPruefung(pruefung === p ? null : p)}>{p}<span className="zahl text-leise">{n}</span></Chip>
        ))}
      </div>

      {gefiltert.length === 0 && <div className="glas"><Leer>Für diese Auswahl gibt es nichts zu tun.</Leer></div>}

      <div className="space-y-8">
        {SCHWERE_REIHE.filter((s) => schweren.has(s)).map((s) => {
          const gruppe = gefiltert.filter((b) => b.schwere === s);
          if (gruppe.length === 0) return null;
          const zeigeAlle = alle.has(s) || gruppe.some((b) => b.id === ziel);
          const sichtbar = zeigeAlle ? gruppe : gruppe.slice(0, ERST_ZEIGEN);
          const ids = gruppe.filter((b) => b.auftrag).map((b) => b.id);
          const alleDrin = ids.length > 0 && ids.every((i) => gewaehlt.has(i));
          return (
            <section key={s} aria-labelledby={`gruppe-${s}`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <h3 id={`gruppe-${s}`} className="flex items-baseline gap-3">
                  <span className="font-titel text-[19px] font-medium" style={{ color: SCHWERE[s].farbe }}>{SCHWERE[s].wort}</span>
                  <span className="zahl text-[14px] text-leise">{gruppe.length}</span>
                </h3>
                {ids.length > 0 && (
                  <Knopf klein art="leise" onClick={() => gruppeWechseln(s, ids)} aria-describedby={`gruppe-${s}`}>
                    {alleDrin ? "Auswahl aufheben" : "Alle auswählen"}
                  </Knopf>
                )}
              </div>
              <ul className="grid items-start gap-3 2xl:grid-cols-2">
                {sichtbar.map((b) => (
                  <BefundKarte key={b.id} b={b} offen={offen === b.id} setOffen={(o) => setOffen(o ? b.id : null)}
                    gewaehlt={gewaehlt.has(b.id)} onWahl={() => einzelWechseln(b.id)} />
                ))}
              </ul>
              {gruppe.length > sichtbar.length && (
                <button type="button" onClick={() => setAlle((a) => new Set(a).add(s))}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[14px] text-glut hover:bg-glut/10">
                  <ChevronDown size={16} aria-hidden />Alle {gruppe.length} zeigen
                </button>
              )}
            </section>
          );
        })}
      </div>

      <ArchivBereich eintraege={archiv?.eintraege ?? null} jetzt={stand.erstellt} fehler={archivFehler} />

      {wirksam.length > 0 && (
        <>
          {LEISTE_PLATZ}
          <Aktionsleiste label="Auswahl beheben">
            <span className="zahl text-[14px] text-text">{wirksam.length} ausgewählt</span>
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-leise">Modell</span>
              <ModellWahl klein label="Modell für diesen Start" wert={angezeigt} onWahl={setStartModell} />
              {!startModell && <span className="text-[12px] text-still">Vorgabe</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Knopf art="haupt" aria-busy={sammelStartet || undefined} aria-disabled={zuGross > 0 || undefined} onClick={() => void sammelBeheben()}>
                <Sparkles size={15} aria-hidden />{sammelStartet ? "Öffnet den Chat …" : "Mit Claude beheben"}
              </Knopf>
              <Knopf art="leise" onClick={auswahlLeeren}>Auswahl aufheben</Knopf>
            </div>
            {zuGross > 0 && (
              <p className="basis-full text-center text-[12.5px] text-warn" role="status">
                Die Auswahl ist um {zuGross} {zuGross === 1 ? "Befund" : "Befunde"} zu groß für einen Chat (höchstens {AUFTRAG_MAX.toLocaleString("de-DE")} Zeichen). Wähle weniger Befunde aus.
              </p>
            )}
          </Aktionsleiste>
        </>
      )}
    </>
  );
}

// ---------- Startkontext ----------

const ohneMarkdown = (z: string) => z.replace(/^\s*[-*]\s*/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "");
const ohneRaute = (z: string | null) => (z ? z.replace(/^#+\s*/, "") : "Ohne Abschnitt");

function Startkontextbereich({ k, eintraege, fehler }: { k: Startkontext | null; eintraege: ArchivEintrag[]; fehler: string | null }) {
  const [ring, setRing] = useState(1);

  if (!k) {
    return (
      <Paneel titel="Startkontext" id="startkontext-titel" rechts="Was Claude bei jedem Start liest">
        {fehler
          ? <Leer>Der Startkontext ließ sich nicht laden: {fehler}</Leer>
          : <Leer>Lade den Startkontext</Leer>}
      </Paneel>
    );
  }

  const ringe = [
    { name: k.global.name, tokens: k.global.tokens, unter: `${k.global.posten.length} ${k.global.posten.length === 1 ? "Datei" : "Dateien"}` },
    { name: k.memory.name, tokens: k.memory.tokens, unter: k.memory.auslastung ? `${k.memory.auslastung.zeilen} Zeilen` : "kein Index" },
    { name: k.projekt.name, tokens: k.projekt.tokens, unter: `${k.projekt.posten.length} ${k.projekt.posten.length === 1 ? "Datei" : "Dateien"}` },
    { name: k.skills.name, tokens: k.skills.tokens, unter: `${k.skills.posten.length} Skills` },
  ];
  const index = k.memory.auslastung;

  return (
    <Paneel titel="Startkontext" id="startkontext-titel" rechts="Was Claude bei jedem Start liest">
      <div className="grid items-start gap-6 handy:grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="text-[13px] text-leise">Beim Start einer Sitzung geladen</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="zahl font-titel text-[44px] leading-none font-medium tracking-[-0.02em] text-text" style={{ textShadow: "0 0 32px rgb(94 230 255 / 0.35)" }}>{zahl(k.gesamt)}</span>
            <span className="text-[14px] text-leise">Tokens, geschätzt</span>
          </div>

          <div className="mt-4 flex h-3 gap-0.5" role="img" aria-label={`Aufteilung: ${ringe.map((r) => `${r.name} ${zahl(r.tokens)}`).join(", ")}`}>
            {ringe.map((r, i) => r.tokens > 0 && (
              <span key={r.name} className="h-full rounded-[3px]"
                style={{ flexGrow: r.tokens, flexBasis: 0, minWidth: 3, background: RING_FARBEN[i], boxShadow: `0 0 10px ${RING_FARBEN[i]}`, opacity: ring === i ? 1 : 0.45, transition: "opacity .15s" }} />
            ))}
          </div>

          <ul className="mt-4 space-y-1">
            {ringe.map((r, i) => (
              <li key={r.name}>
                <button type="button" aria-pressed={ring === i} onClick={() => setRing(i)}
                  className={`grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors ${
                    ring === i ? "border-glut/35 bg-white/[0.05]" : "border-transparent hover:bg-white/[0.03]"}`}>
                  <span className="h-3.5 w-3.5 rounded-[4px]" style={{ background: RING_FARBEN[i], boxShadow: `0 0 10px ${RING_FARBEN[i]}` }} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium text-text">{r.name}</span>
                    <span className="block truncate text-[12px] text-leise">{r.unter}</span>
                  </span>
                  <span className="text-right">
                    <span className="zahl block text-[15px] text-text">{zahl(r.tokens)}</span>
                    <span className="zahl block text-[12px] text-leise">{k.gesamt ? Math.round((r.tokens / k.gesamt) * 100) : 0} %</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {index && (
            <div className="mt-5 space-y-3.5 border-t border-linie px-3 pt-5">
              <div className="text-[13px] font-medium text-text">Ladegrenze des Memory-Index</div>
              <Fuellstand wort="Zeilen" wert={index.zeilen} grenze={index.maxZeilen} warnAb={0.85} text={`${index.zeilen} von ${index.maxZeilen}`} />
              <Fuellstand wort="Größe" wert={index.bytes} grenze={index.maxBytes} warnAb={0.85}
                text={`${(index.bytes / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} von ${index.maxBytes / 1000} KB`} />
            </div>
          )}
        </div>

        <div className="min-w-0 rounded-[14px] border border-linie bg-black/15" role="region" aria-label={`Posten: ${ringe[ring].name}`}>
          {ring === 0 && <DateiPosten titel={k.global.name} farbe={RING_FARBEN[0]} tokens={k.global.tokens}
            text="Gilt in jedem Projekt und wird bei jedem Start vollständig geladen." posten={k.global.posten} />}
          {ring === 1 && <MemoryPosten k={k} />}
          {ring === 2 && <DateiPosten titel={k.projekt.name} farbe={RING_FARBEN[2]} tokens={k.projekt.tokens}
            text={`CLAUDE.md-Dateien im Startordner ${kurzpfad(k.projekt.startordner)} und in allen Ordnern darüber.`} posten={k.projekt.posten} />}
          {ring === 3 && <SkillPosten k={k} eintraege={eintraege} />}
        </div>
      </div>
    </Paneel>
  );
}

function RingKopf({ titel, farbe, tokens, text, children }: { titel: string; farbe: string; tokens: number; text: string; children?: ReactNode }) {
  return (
    <header className="border-b border-linie px-5 py-4">
      <div className="flex items-center gap-3">
        <span className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: farbe, boxShadow: `0 0 10px ${farbe}` }} aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">{titel}</h3>
        <span className="zahl text-[15px] text-text">{zahl(tokens)}<span className="ml-1 text-[12px] text-leise">Tokens</span></span>
      </div>
      <p className="mt-1.5 max-w-[70ch] text-[13px] leading-relaxed text-leise">{text}</p>
      {children}
    </header>
  );
}

function DateiPosten({ titel, farbe, tokens, text, posten }: {
  titel: string; farbe: string; tokens: number; text: string; posten: { name: string; pfad: string; tokens: number }[];
}) {
  return (
    <>
      <RingKopf titel={titel} farbe={farbe} tokens={tokens} text={text} />
      {posten.length === 0 ? <Leer>Hier wird nichts geladen.</Leer> : (
        <ul className="divide-y divide-linie">
          {posten.toSorted((a, b) => b.tokens - a.tokens).map((p) => (
            <li key={p.pfad} className="flex items-center gap-3 px-5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-text">{p.name}</div>
                <div className="truncate font-mono text-[12px] text-leise" title={p.pfad}>{kurzpfad(p.pfad)}</div>
              </div>
              <span className="zahl text-[14px] text-text">{zahl(p.tokens)}</span>
              <MiniKnopf onClick={() => gehe("dateien", { pfad: p.pfad })} label={`${p.name} in der Datei-Zentrale öffnen`}><FileText size={13} aria-hidden />Öffnen</MiniKnopf>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function MiniKnopf({ children, label, onClick, disabled }: { children: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-linie px-2.5 text-[12px] handy:h-10 handy:px-3 whitespace-nowrap text-leise transition-colors hover:border-linie-stark hover:text-text disabled:opacity-50">
      {children}
    </button>
  );
}

function MemoryPosten({ k }: { k: Startkontext }) {
  const m = k.memory;
  const abschnitte = useMemo(() => m.abschnitte.filter((a) => a.zeilen.length > 0).toSorted((x, y) => y.tokens - x.tokens), [m.abschnitte]);
  // Ohne eigene Wahl ist der größte überschaubare Abschnitt (bis 12 Zeilen) offen, lange Listen bleiben zu (abgeleitet, kein gespiegelter Zustand)
  const [auf, setAuf] = useState<Record<string, boolean>>({});
  const vorgabe = abschnitte.findIndex((a) => a.zeilen.length <= 12);
  const schluessel = (a: Startkontext["memory"]["abschnitte"][number]) => a.abschnitt ?? "ohne Abschnitt";
  const hinterGrenze = abschnitte.reduce((s, a) => s + a.zeilen.filter((z) => !z.geladen).length, 0);

  return (
    <>
      <RingKopf titel={m.name} farbe={RING_FARBEN[1]} tokens={m.tokens}
        text="Claude lädt nur den Anfang der Datei MEMORY.md. Jede Zeile kostet bei jedem Start Tokens, auch wenn du das Thema gerade nicht brauchst.">
        {hinterGrenze > 0 && (
          <p className="mt-2 text-[13px] text-warn">{hinterGrenze} {hinterGrenze === 1 ? "Zeile liegt" : "Zeilen liegen"} hinter der Ladegrenze und {hinterGrenze === 1 ? "wird" : "werden"} nicht geladen.</p>
        )}
      </RingKopf>
      {abschnitte.length === 0 ? <Leer>Es gibt keinen Memory-Index mit Einträgen.</Leer> : (
        <ul className="divide-y divide-linie">
          {abschnitte.map((a, i) => {
            const key = schluessel(a);
            const offen = auf[key] ?? i === vorgabe;
            return (
              <li key={key}>
                <button type="button" aria-expanded={offen} onClick={() => setAuf((x) => ({ ...x, [key]: !offen }))}
                  className="flex w-full items-center gap-2.5 px-5 py-3 text-left hover:bg-white/[0.03]">
                  <ChevronDown size={15} className={`shrink-0 text-leise transition-transform ${offen ? "" : "-rotate-90"}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-text">{ohneRaute(a.abschnitt)}</span>
                  <span className="text-[12px] text-leise">{a.zeilen.length} {a.zeilen.length === 1 ? "Zeile" : "Zeilen"}</span>
                  <span className="zahl w-16 text-right text-[14px] text-text">{zahl(a.tokens)}</span>
                </button>
                {offen && (
                  <ul className="pb-2">
                    {a.zeilen.map((z) => {
                      const titel = ohneMarkdown(z.zeile);
                      return (
                        <li key={z.nr} className={`px-5 py-2 pl-12 ${z.geladen ? "" : "opacity-60"}`}>
                          <div className="flex items-start gap-3">
                            <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-text" title={z.zeile}><span className="line-clamp-2">{titel}</span></span>
                            <span className="zahl pt-px text-[13px] text-leise">{z.geladen ? zahl(z.tokens) : "0"}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-leise">
                            <span>Zeile {z.nr}</span>
                            {z.projekt && <span>Projekt <span className="text-text">{z.projekt}</span></span>}
                            {z.datei && !z.projekt && <span className="font-mono">{z.datei}</span>}
                            {!z.geladen && <Marke farbe="var(--color-warn)">wird nicht geladen</Marke>}
                            <span className="ml-auto flex flex-wrap items-center gap-1.5">
                              {z.datei && <MiniKnopf label={`Memory-Eintrag ${z.datei} archivieren`} onClick={() => archivieren("memory", z.datei!, z.datei!)}><Archive size={13} aria-hidden />Archivieren</MiniKnopf>}
                              {z.projekt && <MiniKnopf label={`Projekt ${z.projekt} archivieren`} onClick={() => archivieren("projekt", z.projekt!)}><Archive size={13} aria-hidden />Projekt archivieren</MiniKnopf>}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const ZUSTAND_WORT: Record<StartkontextSkill["zustand"], string> = {
  on: "aktiv", "name-only": "nur Name", "user-invocable-only": "nur manuell", off: "abgeschaltet",
};

function SkillPosten({ k, eintraege }: { k: Startkontext; eintraege: ArchivEintrag[] }) {
  const [alle, setAlle] = useState(false);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const liste = useMemo(() => k.skills.posten.toSorted((a, b) => b.tokens - a.tokens || b.tokensVoll - a.tokensVoll), [k.skills.posten]);
  const sichtbar = alle ? liste : liste.slice(0, SKILLS_ERST);
  const zurueck = async (e: ArchivEintrag) => { setLaeuft(e.id); await wiederherstellen(e); setLaeuft(null); };

  return (
    <>
      <RingKopf titel={k.skills.name} farbe={RING_FARBEN[3]} tokens={k.skills.tokens}
        text="Von jedem aktiven Skill liegen Name und Beschreibung im Kontext, je bis 1.536 Zeichen. Abgeschaltete Skills kosten nichts, bleiben aber installiert." />
      {liste.length === 0 ? <Leer>Es sind keine Skills installiert.</Leer> : (
        <ul className="divide-y divide-linie">
          {sichtbar.map((s) => {
            const eintrag = eintraege.find((e) => e.art === "skill" && e.name === s.name);
            return (
              <li key={s.pfad} className={`px-5 py-2.5 ${s.zustand === "off" ? "opacity-70" : ""}`}>
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-[14px] text-text" title={s.pfad}>{s.name}</span>
                  <span className="zahl text-[14px] text-text">{zahl(s.tokens)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-leise">
                  <span style={s.zustand === "on" ? undefined : { color: s.zustand === "off" ? "var(--color-leise)" : "var(--color-warn)" }}>{ZUSTAND_WORT[s.zustand]}</span>
                  {s.zustand === "off" && s.tokensVoll > 0 && <span>spart {zahl(s.tokensVoll)} Tokens</span>}
                  {s.synchronisiert && <span>aus claude.ai</span>}
                  <span className="ml-auto">
                    {s.zustand === "off" && eintrag ? (
                      <MiniKnopf label={`Skill ${s.name} wiederherstellen`} disabled={laeuft === eintrag.id} onClick={() => void zurueck(eintrag)}><ArchiveRestore size={13} aria-hidden />Wiederherstellen</MiniKnopf>
                    ) : (
                      <MiniKnopf label={`Skill ${s.name} in der Skill-Bibliothek schalten`} onClick={() => gehe("skills")}><Library size={13} aria-hidden />In der Skill-Bibliothek schalten</MiniKnopf>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {liste.length > SKILLS_ERST && (
        <div className="border-t border-linie px-3 py-2">
          <button type="button" onClick={() => setAlle((a) => !a)} aria-expanded={alle}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] text-glut hover:bg-glut/10">
            <ChevronDown size={15} className={alle ? "rotate-180" : ""} aria-hidden />{alle ? "Weniger zeigen" : `Alle ${liste.length} Skills zeigen`}
          </button>
        </div>
      )}
    </>
  );
}

// ---------- Archiv ----------

function ArchivBereich({ eintraege, jetzt, fehler }: { eintraege: ArchivEintrag[] | null; jetzt: number; fehler: string | null }) {
  const [art, setArt] = useState<ArchivArt | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const alle = eintraege ?? [];
  const liste = alle.filter((e) => !art || e.art === art).toSorted((a, b) => b.datum - a.datum);
  const zurueck = async (e: ArchivEintrag) => { setLaeuft(e.id); await wiederherstellen(e); setLaeuft(null); };

  return (
    <section id="archiv" aria-labelledby="archiv-ueberschrift" className="mt-12 scroll-mt-20">
      <h2 id="archiv-ueberschrift" className="mb-1 flex items-baseline gap-3 font-titel text-[22px] font-medium text-text">
        Archiv<span className="zahl text-[14px] text-leise">{alle.length}</span>
      </h2>
      <p className="mb-4 max-w-[80ch] text-[14px] text-leise">
        Archiviertes belastet den Start nicht mehr, geht aber nicht verloren. Claude liest das Archiv nur, wenn du es ausdrücklich verlangst.
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Chip aktiv={art === null} onClick={() => setArt(null)}>Alle<span className="zahl text-leise">{alle.length}</span></Chip>
        {ARCHIV_ARTEN.map((a) => {
          const n = alle.filter((e) => e.art === a).length;
          const { Icon, mehrzahl, farbe } = ART[a];
          return (
            <Chip key={a} aktiv={art === a} onClick={() => setArt(art === a ? null : a)} disabled={n === 0 && art !== a}>
              <Icon size={13} style={{ color: farbe }} aria-hidden />{mehrzahl}<span className="zahl text-leise">{n}</span>
            </Chip>
          );
        })}
      </div>

      {fehler && !eintraege ? (
        <div className="glas"><Leer>Das Archiv ließ sich nicht laden: {fehler}</Leer></div>
      ) : !eintraege ? (
        <div className="glas"><Leer>Lade das Archiv</Leer></div>
      ) : liste.length === 0 ? (
        <div className="glas"><Leer>
          <span className="max-w-md">
            {alle.length === 0
              ? "Noch nichts archiviert. Projekte, Memory-Einträge, Skills, Agents und Pläne landen hier, sobald du sie archivierst, und lassen sich jederzeit zurückholen."
              : "In dieser Art liegt nichts im Archiv."}
          </span>
        </Leer></div>
      ) : (
        <ul className="grid gap-2">
          {liste.map((e) => {
            const { Icon, wort, farbe } = ART[e.art];
            const inOrdnung = (e.lage ?? "archiviert") === "archiviert";
            return (
              <li key={e.id} className="glas flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px]! px-4 py-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${farbe} 14%, transparent)`, color: farbe }}>
                  <Icon size={17} aria-hidden />
                </span>
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[14px] font-medium text-text" title={e.name}>{e.name}</span>
                    {e.lage === "unklar" && <Marke farbe="var(--color-warn)">Zustand unklar</Marke>}
                    {e.lage === "aufgehoben" && <Marke farbe="var(--color-warn)">nicht mehr archiviert</Marke>}
                  </div>
                  <div className="text-[12px] text-leise">{wort}{e.datum ? `, archiviert ${vor(e.datum, jetzt)}` : ""}</div>
                  {e.hinweis && <p className="mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-warn">{e.hinweis}</p>}
                </div>
                {inOrdnung && <span className="text-[13px] text-leise">{ersparnisText(e.ersparnis)}</span>}
                {inOrdnung ? (
                  <Knopf klein art="rand" disabled={laeuft === e.id} onClick={() => void zurueck(e)} aria-label={`${wort} ${e.name} wiederherstellen`}>
                    <ArchiveRestore size={14} aria-hidden />{laeuft === e.id ? "Stelle wieder her …" : "Wiederherstellen"}
                  </Knopf>
                ) : (
                  <Knopf klein art="rand" onClick={() => merkerVerwerfen(e)} aria-label={`Merker für ${wort} ${e.name} verwerfen`}>
                    <Trash2 size={14} aria-hidden />Merker verwerfen
                  </Knopf>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- Befunde ----------

function BefundKarte({ b, offen, setOffen, gewaehlt, onWahl }: {
  b: Befund; offen: boolean; setOffen: (o: boolean) => void; gewaehlt: boolean; onWahl: () => void;
}) {
  const [kopiert, setKopiert] = useState(false);
  const [startet, setStartet] = useState(false);
  const kopieren = async () => {
    await navigator.clipboard.writeText(b.auftrag ?? "");
    setKopiert(true);
    setTimeout(() => setKopiert(false), 1600);
  };
  const beheben = async () => {
    if (!b.auftrag || startet) return;
    setStartet(true);
    // Der Chat läuft im Ordner des Befunds, ohne Ordner im freien Ordner
    // Das Modell löst der Server aus der Einstellung "optimieren" auf, nicht der Client
    await terminalStarten(b.ordner ? { art: "chat", ordner: b.ordner, auftrag: b.auftrag, zweck: "optimieren" } : { art: "chat", frei: true, auftrag: b.auftrag, zweck: "optimieren" });
    setStartet(false);
  };
  const farbe = SCHWERE[b.schwere].farbe;
  // Erste Zeile ist der Satz, weitere Zeilen sind Fundstellen
  const [satz, ...stellen] = (b.detail ?? "").split("\n");
  return (
    <li id={`befund-${b.id}`} className="glas relative overflow-hidden rounded-[16px]!"
      style={offen || gewaehlt ? { borderColor: "rgb(94 230 255 / 0.35)" } : undefined}>
      <span className="absolute top-0 bottom-0 left-0 w-[3px]" style={{ background: farbe, opacity: b.schwere === "hinweis" ? 0.4 : 0.9 }} aria-hidden />
      {b.auftrag && (
        <label className="absolute top-2.5 right-11 z-10 grid h-8 w-8 cursor-pointer place-items-center">
          <input type="checkbox" checked={gewaehlt} onChange={onWahl} aria-label={`Befund auswählen: ${b.titel}`}
            className="h-[18px] w-[18px] cursor-pointer accent-[var(--color-glut)]" />
        </label>
      )}
      <button type="button" onClick={() => setOffen(!offen)} aria-expanded={offen} className="block w-full px-5 py-4 text-left">
        <div className={`flex flex-wrap items-center gap-2.5 ${b.auftrag ? "pr-14" : ""}`}>
          <SchwereMarke schwere={b.schwere} klein />
          <Marke>{b.pruefung}</Marke>
          <ChevronDown size={16} className={`ml-auto text-leise transition-transform ${offen ? "rotate-180" : ""}`} aria-hidden />
        </div>
        <div className="mt-2 text-[15px] font-medium text-text">{b.titel}</div>
        <p className="mt-1 text-[14px] leading-relaxed text-leise">{satz}</p>
      </button>
      {offen && (
        <div className="border-t border-linie px-5 pt-4 pb-5">
          {stellen.length > 0 && (
            <ul className="mb-4 space-y-1 rounded-[12px] bg-black/20 px-4 py-3 font-mono text-[12px] text-[#b9c3e0]">
              {stellen.map((z) => <li key={z} className="truncate" title={z}>{z.replace(/^(Zeile \d+: )?(.*)$/, (_, zeile = "", p) => zeile + kurzpfad(p))}</li>)}
            </ul>
          )}
          {b.datei && (
            <button type="button" onClick={() => gehe("dateien", { pfad: b.datei! })}
              className="mb-3 inline-flex max-w-full items-center gap-2 text-[13px] text-glut hover:underline">
              <FileText size={14} className="shrink-0" aria-hidden /><span className="truncate">{kurzpfad(b.datei)}{b.zeile ? `, Zeile ${b.zeile}` : ""}</span>
            </button>
          )}
          {b.auftrag ? (
            <>
              <div className="text-[12px] text-leise">Auftrag an Claude, ausgeführt in {b.ordner ? kurzpfad(b.ordner) : "einem freien Ordner"}</div>
              <p className="mt-1.5 rounded-[12px] border border-violett/25 bg-violett/[0.06] px-4 py-3 text-[14px] leading-relaxed text-[#d9d2ff]">{b.auftrag}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Knopf art="haupt" disabled={startet} onClick={() => void beheben()}>
                  <Sparkles size={15} aria-hidden />{startet ? "Öffnet den Chat …" : "Mit Claude beheben"}
                </Knopf>
                <Knopf art="rand" onClick={kopieren}>{kopiert ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{kopiert ? "Kopiert" : "Auftrag kopieren"}</Knopf>
              </div>
            </>
          ) : (
            <p className="text-[13px] text-leise">Kein Auftrag nötig, nur zur Kenntnis.</p>
          )}
        </div>
      )}
    </li>
  );
}
