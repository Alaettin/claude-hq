import { useMemo, useState } from "react";
import { History, MessageSquareText, Play, Search, SquareTerminal } from "lucide-react";
import { summe, useStand, type Sitzung } from "../daten.ts";
import { sitzungOeffnen } from "../Schnellstart.tsx";
import { Ansichtskopf, Chip, Knopf, Leer, Paneel, vorschau } from "../design/bausteine.tsx";
import { DetailBereich, zumDetail } from "../design/detail.tsx";
import { Rangbalken } from "../design/diagramme.tsx";
import { Pulspunkt, ZustandMarke } from "../design/zustand.tsx";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { dauer, groesse, kurz, transkriptOrdnerName, vor, werkzeugName, zahl, zeitpunkt } from "../format.ts";

type Sortierung = "neu" | "tokens" | "lang";

export function Sitzungen() {
  const stand = useStand();
  const [suche, setSuche] = useState("");
  const [sortierung, setSortierung] = useState<Sortierung>("neu");
  const [gewaehlt, setGewaehlt] = useState<string | null>(stand.sitzungen.toSorted((a, b) => (b.ende ?? 0) - (a.ende ?? 0))[0]?.id ?? null);

  const liste = useMemo(() => {
    const q = suche.trim().toLowerCase();
    const l = stand.sitzungen.filter((s) => !q || `${s.titel ?? ""} ${s.prompt ?? ""}`.toLowerCase().includes(q));
    const schluessel: Record<Sortierung, (s: Sitzung) => number> = {
      neu: (s) => s.ende ?? 0,
      tokens: (s) => s.tokensGesamt,
      lang: (s) => (s.ende ?? 0) - (s.beginn ?? 0),
    };
    return l.toSorted((a, b) => schluessel[sortierung](b) - schluessel[sortierung](a));
  }, [stand.sitzungen, suche, sortierung]);
  const blatt = useSeiten(liste, 20, `${suche.trim().toLowerCase()}|${sortierung}`);
  // Wahl in der Zeitleiste: die Liste blättert zur Seite dieser Sitzung
  const waehleAusZeitleiste = (id: string) => { setGewaehlt(id); blatt.zeige(liste.findIndex((s) => s.id === id)); };

  // Nur eine Sitzung gleichzeitig öffnen, sonst entstünden bei Doppelklick zwei Tabs
  const [startet, setStartet] = useState<string | null>(null);
  const oeffne = async (id: string, s: Sitzung | undefined) => {
    if (!s) { vorschau("Zu dieser Sitzung gibt es noch kein Transkript, sie lässt sich noch nicht fortsetzen."); return; }
    setStartet(id);
    try { await sitzungOeffnen(s); } finally { setStartet(null); }
  };

  // Karten nur für Hauptsitzungen, Subagenten stehen als Zeilen in der Karte ihrer Elternsitzung
  const haupt = stand.live.filter((l) => !l.eltern);
  const auswahl = stand.sitzungen.find((s) => s.id === gewaehlt) ?? null;
  const gesamt = stand.sitzungen.reduce((s, x) => s + x.tokensGesamt, 0);
  const nachrichten = stand.sitzungen.reduce((s, x) => s + x.nachrichten, 0);

  return (
    <>
      <Ansichtskopf
        titel="Sitzungen"
        unter={`${stand.sitzungen.length} Sitzungen mit ${zahl(nachrichten)} Nachrichten von dir und ${kurz(gesamt)} verarbeiteten Tokens. Laufende Sitzungen stehen oben.`}
      />

      {haupt.length > 0 && (
        <div className="mb-5 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {haupt.map((l) => (
            <div key={l.id} className="glas relative overflow-hidden px-5 py-4">
              <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full bg-glut/10 blur-2xl" />
              <div className="flex items-center gap-2.5">
                <Pulspunkt zustand={l.zustand} groesse={9} />
                <span className="text-[12px] text-leise">Letzte Aktivität {zeitpunkt(l.seit)} Uhr</span>
              </div>
              <div className="mt-2 truncate text-[17px] font-semibold text-text">{l.titel}</div>
              <div className="mt-1.5 flex min-w-0 items-center gap-2 text-[13px]">
                <ZustandMarke zustand={l.zustand} />
                {l.ziel && <span className="truncate text-leise">{l.ziel}</span>}
              </div>
              {stand.live.filter((x) => x.eltern === l.id).map((x) => (
                <div key={x.id} className="mt-2 flex min-w-0 items-center gap-2 border-t border-linie pt-2 text-[13px]">
                  <Pulspunkt zustand={x.zustand} />
                  <span className="min-w-0 truncate text-text">{x.titel}</span>
                  <span className="ml-auto shrink-0"><ZustandMarke zustand={x.zustand} /></span>
                </div>
              ))}
              <div className="mt-4 flex gap-2">
                <Knopf klein art="rand" disabled={startet === l.id}
                  onClick={() => void oeffne(l.id, stand.sitzungen.find((x) => x.id === l.id))}>
                  <SquareTerminal size={14} aria-hidden />{startet === l.id ? "Öffnet …" : "Zum Terminal"}
                </Knopf>
              </div>
            </div>
          ))}
        </div>
      )}

      <Paneel titel="Verlauf der letzten 30 Tage" id="zeitleiste" rechts="Jede Zeile eine Sitzung, von der ersten bis zur letzten Nachricht">
        <Zeitleiste sitzungen={stand.sitzungen} jetzt={stand.erstellt} gewaehlt={gewaehlt} setGewaehlt={waehleAusZeitleiste} />
      </Paneel>

      <div className="mt-5 grid gap-5 handy:grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px]">
        <Paneel
          titel="Alle Sitzungen"
          id="alle"
          rechts={
            <div className="flex flex-wrap items-center gap-2">
              <Chip aktiv={sortierung === "neu"} onClick={() => setSortierung("neu")}>Neueste</Chip>
              <Chip aktiv={sortierung === "tokens"} onClick={() => setSortierung("tokens")}>Meiste Tokens</Chip>
              <Chip aktiv={sortierung === "lang"} onClick={() => setSortierung("lang")}>Längste</Chip>
            </div>
          }
        >
          <label className="mb-3 flex h-10 items-center gap-2.5 rounded-full border border-linie bg-black/15 px-4 focus-within:border-glut/50">
            <Search size={16} className="text-leise" aria-hidden />
            <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="In Titeln und ersten Nachrichten suchen"
              className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none placeholder:text-still" aria-label="Sitzungen durchsuchen" />
          </label>
          {liste.length === 0 ? <Leer>Keine Sitzung passt zu „{suche}“.</Leer> : (
            <ul className="space-y-1">
              {blatt.eintraege.map((s) => {
                const an = s.id === gewaehlt;
                const live = stand.live.find((l) => l.id === s.id);
                return (
                  <li key={s.id}>
                    <button type="button" onClick={() => { setGewaehlt(s.id); zumDetail(); }} aria-pressed={an}
                      className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-[12px] border px-4 py-3 text-left transition-colors md:grid-cols-[minmax(0,1fr)_6rem_6rem_7.5rem] ${
                        an ? "border-glut/40 bg-glut/[0.06]" : "border-transparent hover:bg-white/[0.03]"}`}>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          {live && <Pulspunkt zustand={live.zustand} />}
                          <span className="truncate text-[14px] font-medium text-text">{s.titel ?? "Ohne Titel"}</span>
                        </span>
                        <span className="block truncate text-[13px] text-leise">{s.prompt ?? ""}</span>
                      </span>
                      <span className="zahl hidden text-right text-[13px] text-leise md:block">{s.nachrichten} Nachr.</span>
                      <span className="zahl hidden text-right text-[13px] text-text md:block">{kurz(s.tokensGesamt)}</span>
                      <span className="text-right text-[13px] text-leise">{s.ende ? vor(s.ende, stand.erstellt) : ""}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <Seiten s={blatt} label="Seiten der Sitzungsliste" />
        </Paneel>

        <DetailBereich className="min-w-0 xl:sticky xl:top-20 xl:self-start">
          {auswahl ? <Detail s={auswahl} startet={startet === auswahl.id} oeffne={() => void oeffne(auswahl.id, auswahl)} /> : <Paneel><Leer>Wähle links eine Sitzung.</Leer></Paneel>}
        </DetailBereich>
      </div>
    </>
  );
}

function Detail({ s, startet, oeffne }: { s: Sitzung; startet: boolean; oeffne: () => void }) {
  const dauerMs = (s.ende ?? 0) - (s.beginn ?? 0);
  const teile: [string, number][] = [
    ["aus dem Cache gelesen", s.tokens.cacheLesen],
    ["in den Cache geschrieben", s.tokens.cacheSchreiben],
    ["von Claude geschrieben", s.tokens.aus],
    ["neu eingegeben", s.tokens.ein],
  ];
  return (
    <Paneel innen="p-5">
      <div className="text-[12px] text-leise">Arbeitsordner {transkriptOrdnerName(s.ordner)}</div>
      <h2 className="mt-1 text-[18px] leading-snug font-semibold text-text">{s.titel ?? "Ohne Titel"}</h2>
      {s.prompt && (
        <blockquote className="mt-3 rounded-[12px] border border-linie bg-black/15 px-4 py-3 text-[13px] leading-relaxed text-[#c9d2ee]">
          <MessageSquareText size={14} className="mb-1.5 text-violett" aria-hidden />
          {s.prompt}
        </blockquote>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
        <div><dt className="text-leise">Beginn</dt><dd className="text-text">{s.beginn ? zeitpunkt(s.beginn) : "unbekannt"}</dd></div>
        <div><dt className="text-leise">Dauer</dt><dd className="text-text">{dauer(dauerMs)}</dd></div>
        <div><dt className="text-leise">Deine Nachrichten</dt><dd className="zahl text-text">{s.nachrichten}</dd></div>
        <div><dt className="text-leise">Transkript</dt><dd className="text-text">{groesse(s.groesse)}</dd></div>
        <div className="col-span-2"><dt className="text-leise">Modell</dt><dd className="text-text">{Object.keys(s.modelle).join(", ") || "unbekannt"}</dd></div>
      </dl>

      <div className="mt-5 border-t border-linie pt-4">
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-[13px] font-medium text-text">Tokens</span>
          <span className="zahl font-titel text-[20px] text-text">{zahl(summe(s.tokens))}</span>
        </div>
        <Rangbalken eintraege={teile} farbe="var(--color-reihe-1)" format={kurz} />
      </div>

      {s.werkzeugeTop.length > 0 && (
        <div className="mt-5 border-t border-linie pt-4">
          <div className="mb-3 text-[13px] font-medium text-text">Häufigste Werkzeuge</div>
          <Rangbalken eintraege={s.werkzeugeTop.map(([n, c]) => [werkzeugName(n), c])} />
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        <Knopf art="haupt" disabled={startet} onClick={oeffne}><Play size={15} aria-hidden />{startet ? "Öffnet …" : "Im Terminal fortsetzen"}</Knopf>
      </div>
    </Paneel>
  );
}

function Zeitleiste({ sitzungen, jetzt, gewaehlt, setGewaehlt }: {
  sitzungen: Sitzung[]; jetzt: number; gewaehlt: string | null; setGewaehlt: (id: string) => void;
}) {
  const [hover, setHover] = useState<Sitzung | null>(null);
  const tagMs = 86_400_000;
  const ende = new Date(jetzt); ende.setHours(24, 0, 0, 0);
  const start = ende.getTime() - 30 * tagMs;
  const x = (t: number) => ((t - start) / (ende.getTime() - start)) * 100;
  const reihen = sitzungen.filter((s) => s.beginn && s.ende && s.ende >= start).toSorted((a, b) => (a.beginn ?? 0) - (b.beginn ?? 0));
  if (reihen.length === 0) return <Leer><History size={16} className="mr-2" aria-hidden />Keine Sitzung in den letzten 30 Tagen.</Leer>;

  return (
    <div className="relative pt-3" onPointerLeave={() => setHover(null)}>
      <div className="relative" style={{ height: reihen.length * 11 + 4 }}>
        {Array.from({ length: 31 }, (_, k) => (
          <div key={k} className="absolute top-0 bottom-0 w-px" style={{ left: `${(k / 30) * 100}%`, background: new Date(start + k * tagMs).getDay() === 1 ? "rgb(140 160 220 / 0.14)" : "rgb(140 160 220 / 0.05)" }} />
        ))}
        <div className="absolute top-0 bottom-0 w-px bg-glut/60 shadow-[0_0_8px_#5ee6ff]" style={{ left: `${x(jetzt)}%` }} />
        {reihen.map((s, i) => {
          const links = Math.max(x(s.beginn!), 0);
          const breite = Math.max(x(s.ende!) - links, 0.35);
          const an = s.id === gewaehlt;
          return (
            <button key={s.id} type="button" aria-label={`${s.titel ?? "Sitzung"}, ${zeitpunkt(s.beginn!)}`}
              onClick={() => setGewaehlt(s.id)} onPointerEnter={() => setHover(s)} onFocus={() => setHover(s)}
              className="absolute h-[9px] rounded-[3px] transition-[filter,box-shadow] hover:brightness-125"
              style={{
                top: i * 11, left: `${links}%`, width: `max(${breite}%, 6px)`,
                background: an ? "var(--color-glut)" : "linear-gradient(90deg, var(--color-reihe-1), var(--color-reihe-2))",
                boxShadow: an ? "0 0 14px rgb(94 230 255 / 0.7)" : undefined,
              }} />
          );
        })}
      </div>
      <div className="relative mt-2 h-5 text-[12px] text-leise">
        {Array.from({ length: 31 }, (_, k) => k).filter((k) => k % 7 === 2 && Math.abs((k / 30) * 100 - x(jetzt)) > 7).map((k) => (
          <span key={k} className="absolute -translate-x-1/2" style={{ left: `${(k / 30) * 100}%` }}>
            {new Date(start + k * tagMs).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}
          </span>
        ))}
        <span className="absolute -translate-x-full pr-1 text-glut" style={{ left: `${x(jetzt)}%` }}>jetzt</span>
      </div>
      {hover && (
        <div className="glas pointer-events-none absolute top-0 right-0 max-w-[340px] rounded-[12px]! px-3.5 py-2.5 text-[13px]">
          <div className="font-medium text-text">{hover.titel ?? "Ohne Titel"}</div>
          <div className="text-leise">{zeitpunkt(hover.beginn!)} bis {zeitpunkt(hover.ende!)}, {kurz(hover.tokensGesamt)} Tokens</div>
        </div>
      )}
    </div>
  );
}
