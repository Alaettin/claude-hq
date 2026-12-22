import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Check, ChevronDown, Copy, FileText, Library, Sparkles } from "lucide-react";
import { useStand, type Befund, type Schwere } from "../daten.ts";
import { gehe, useOrt } from "../navigation.ts";
import { Ansichtskopf, Chip, Knopf, Leer, Marke, Paneel, vorschau } from "../design/bausteine.tsx";
import { RING_FARBEN } from "../design/Kontextkern.tsx";
import { Fuellstand } from "../design/diagramme.tsx";
import { SCHWERE, SCHWERE_REIHE, SchwereMarke } from "../design/zustand.tsx";
import { kurzpfad, zahl } from "../format.ts";
import { archivieren, useArchiv, wiederherstellen } from "../archivieren.tsx";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { terminalStarten } from "../Schnellstart.tsx";
import { Aktionsleiste, LEISTE_PLATZ } from "../design/aktionsleiste.tsx";
import { ModellWahl } from "../design/segment.tsx";
import { useEinstellungen } from "../einstellungen.ts";
import { baueSammelauftrag, sammelOrdner, zuViele } from "../sammelauftrag.ts";
import { AUFTRAG_MAX, type ChatModell } from "../terminal/chat-typen.ts";
import type { ArchivEintrag, Startkontext, StartkontextSkill } from "../archiv-typen.ts";

const BEFUNDE_JE_SEITE = 10;
const POSTEN_JE_SEITE = 10;

export function Optimieren() {
  const stand = useStand();
  const { param } = useOrt();
  const ziel = param.get("befund");
  const vorgabe = param.get("schwere") as Schwere | null;
  const [schweren, setSchweren] = useState<Set<Schwere>>(() => new Set(vorgabe ? [vorgabe] : SCHWERE_REIHE));
  const [pruefung, setPruefung] = useState<string | null>(null);
  const [offen, setOffen] = useState<string | null>(ziel);
  const { daten: archiv, fehler: archivFehler } = useArchiv();
  const { daten: einstellungen } = useEinstellungen();
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [startModell, setStartModell] = useState<ChatModell | null>(null);
  const [sammelStartet, setSammelStartet] = useState(false);

  // Aufklappen hier, Blättern und Hinrollen macht die Gruppe, in der das Ziel steht
  useEffect(() => { if (ziel) setOffen(ziel); }, [ziel]);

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

  return (
    <>
      <Ansichtskopf
        titel="Optimieren"
        unter={`${stand.befunde.length} Befunde aus ${pruefungen.length} Prüfungen. Nichts wird von selbst geändert: Jeder Befund bringt einen fertigen Auftrag mit, den Claude im passenden Ordner abarbeitet, und du gibst jede Änderung frei.`}
        rechts={
          <Knopf klein art="rand" onClick={() => gehe("archiv")}>
            <Archive size={14} aria-hidden />Archiv<span className="zahl text-leise">{archiv?.eintraege.length ?? 0}</span>
          </Knopf>
        }
      />

      <Startkontextbereich k={archiv?.startkontext ?? null} eintraege={archiv?.eintraege ?? []} fehler={archivFehler} />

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
        {SCHWERE_REIHE.filter((s) => schweren.has(s)).map((s) => (
          <BefundGruppe key={s} s={s} gruppe={gefiltert.filter((b) => b.schwere === s)} filter={pruefung ?? ""} ziel={ziel}
            offen={offen} setOffen={setOffen} gewaehlt={gewaehlt} auswahlWechseln={auswahlWechseln} />
        ))}
      </div>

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
                {offen && <MemoryZeilen zeilen={a.zeilen} />}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function MemoryZeilen({ zeilen }: { zeilen: Startkontext["memory"]["abschnitte"][number]["zeilen"] }) {
  const blatt = useSeiten(zeilen, POSTEN_JE_SEITE);
  return (
    <>
      <ul className="pb-2">
        {blatt.eintraege.map((z) => {
          const titel = ohneMarkdown(z.zeile);
          return (
            <li key={z.nr} className={`px-5 py-2 pl-12 handy:pl-5 ${z.geladen ? "" : "opacity-60"}`}>
              <div className="flex items-start gap-3">
                <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-text" title={z.zeile}><span className="line-clamp-2">{titel}</span></span>
                <span className="zahl pt-px text-[13px] text-leise">{z.geladen ? zahl(z.tokens) : "0"}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-leise">
                <span>Zeile {z.nr}</span>
                {z.projekt && <span>Projekt <span className="text-text">{z.projekt}</span></span>}
                {z.datei && !z.projekt && <span className="font-mono handy:break-all">{z.datei}</span>}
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
      <Seiten s={blatt} label="Seiten der Memory-Zeilen" className="px-5 pb-3 pl-12 handy:pl-5" />
    </>
  );
}

const ZUSTAND_WORT: Record<StartkontextSkill["zustand"], string> = {
  on: "aktiv", "name-only": "nur Name", "user-invocable-only": "nur manuell", off: "abgeschaltet",
};

function SkillPosten({ k, eintraege }: { k: Startkontext; eintraege: ArchivEintrag[] }) {
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const liste = useMemo(() => k.skills.posten.toSorted((a, b) => b.tokens - a.tokens || b.tokensVoll - a.tokensVoll), [k.skills.posten]);
  const blatt = useSeiten(liste, POSTEN_JE_SEITE);
  const zurueck = async (e: ArchivEintrag) => { setLaeuft(e.id); await wiederherstellen(e); setLaeuft(null); };

  return (
    <>
      <RingKopf titel={k.skills.name} farbe={RING_FARBEN[3]} tokens={k.skills.tokens}
        text="Von jedem aktiven Skill liegen Name und Beschreibung im Kontext, je bis 1.536 Zeichen. Abgeschaltete Skills kosten nichts, bleiben aber installiert." />
      {liste.length === 0 ? <Leer>Es sind keine Skills installiert.</Leer> : (
        <ul className="divide-y divide-linie">
          {blatt.eintraege.map((s) => {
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
      <Seiten s={blatt} label="Seiten der Skills im Startkontext" className="border-t border-linie px-5 py-2.5" />
    </>
  );
}

// ---------- Befunde ----------

function BefundGruppe({ s, gruppe, filter, ziel, offen, setOffen, gewaehlt, auswahlWechseln }: {
  s: Schwere; gruppe: Befund[]; filter: string; ziel: string | null; offen: string | null; setOffen: (id: string | null) => void;
  gewaehlt: Set<string>; auswahlWechseln: (ids: string[]) => void;
}) {
  const blatt = useSeiten(gruppe, BEFUNDE_JE_SEITE, filter);
  const zielIndex = ziel ? gruppe.findIndex((b) => b.id === ziel) : -1;
  const zielSeite = zielIndex < 0 ? 0 : Math.floor(zielIndex / BEFUNDE_JE_SEITE) + 1;
  // Verlinkter Befund: erst zu seiner Seite blättern, dann hinrollen, sobald die Karte dort steht
  useEffect(() => { if (zielIndex >= 0) blatt.zeige(zielIndex); }, [ziel, zielIndex]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nur einmal je Ziel, sonst rollt die Seite bei jedem Zurückblättern wieder hin
  const gerollt = useRef<string | null>(null);
  useEffect(() => {
    if (!ziel || zielSeite !== blatt.nr || gerollt.current === ziel) return;
    gerollt.current = ziel;
    document.getElementById(`befund-${ziel}`)?.scrollIntoView({ block: "center" });
  }, [ziel, zielSeite, blatt.nr]);
  if (gruppe.length === 0) return null;
  const ids = gruppe.filter((b) => b.auftrag).map((b) => b.id);
  const alleDrin = ids.length > 0 && ids.every((i) => gewaehlt.has(i));
  return (
    <section aria-labelledby={`gruppe-${s}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 id={`gruppe-${s}`} className="flex items-baseline gap-3">
          <span className="font-titel text-[19px] font-medium" style={{ color: SCHWERE[s].farbe }}>{SCHWERE[s].wort}</span>
          <span className="zahl text-[14px] text-leise">{gruppe.length}</span>
        </h3>
        {ids.length > 0 && (
          <Knopf klein art="leise" onClick={() => auswahlWechseln(ids)} aria-describedby={`gruppe-${s}`}
            title={blatt.seiten > 1 ? "Wählt die Befunde aller Seiten dieser Gruppe" : undefined}>
            {alleDrin ? "Auswahl aufheben" : `Alle ${ids.length} auswählen`}
          </Knopf>
        )}
      </div>
      <ul className="grid items-start gap-3 2xl:grid-cols-2">
        {blatt.eintraege.map((b) => (
          <BefundKarte key={b.id} b={b} offen={offen === b.id} setOffen={(o) => setOffen(o ? b.id : null)}
            gewaehlt={gewaehlt.has(b.id)} onWahl={() => auswahlWechseln([b.id])} />
        ))}
      </ul>
      <Seiten s={blatt} label={`Seiten der Befunde: ${SCHWERE[s].wort}`} />
    </section>
  );
}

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
