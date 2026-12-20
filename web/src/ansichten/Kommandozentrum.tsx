import { useState } from "react";
import { ArrowUpRight, Table2, BarChart3 } from "lucide-react";
import { summe, useStand } from "../daten.ts";
import { gehe } from "../navigation.ts";
import { Ansichtskopf, Leer, Paneel } from "../design/bausteine.tsx";
import { Kontextkern, RING_FARBEN } from "../design/Kontextkern.tsx";
import { Fuellstand, Rangbalken, TagesTabelle, Tagesbalken } from "../design/diagramme.tsx";
import { SCHWERE, SCHWERE_REIHE, SchwereMarke, Pulspunkt, ZustandMarke } from "../design/zustand.tsx";
import { dateiName, kurz, kurzpfad, vor, werkzeugName, zahl } from "../format.ts";

export function Kommandozentrum() {
  const stand = useStand();
  const [aktiv, setAktiv] = useState<number | null>(null);
  const [tabelle, setTabelle] = useState(false);
  // Nur Hauptsitzungen, Subagenten zählen nicht als eigene Sitzung
  const offen = stand.live.filter((l) => !l.eltern);
  const gesamt = stand.kontext.reduce((s, r) => s + r.tokens, 0);
  const index = stand.kontext.find((r) => r.auslastung)?.auslastung;
  const dreissig = stand.tage.reduce((s, t) => s + summe(t.tokens), 0);
  const zaehler = Object.fromEntries(SCHWERE_REIHE.map((s) => [s, stand.befunde.filter((b) => b.schwere === s).length]));
  const wichtig = stand.befunde.filter((b) => b.schwere === "hoch" || b.schwere === "mittel").slice(0, 4);
  const zuletzt = [...stand.dateien].sort((a, b) => b.geaendert - a.geaendert).slice(0, 7);

  return (
    <>
      <Ansichtskopf
        titel="Kommandozentrum"
        unter={`${zahl(stand.dateien.length)} Dateien steuern, wie Claude arbeitet, verteilt auf ${stand.projekte.length} Projekte. In den letzten 30 Tagen liefen ${stand.sitzungen.length} Sitzungen.`}
      />

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Paneel titel="Startkontext" id="startkontext" rechts="Was Claude bei jedem Start liest">
          <div className="@container"><div className="grid items-center gap-6 @[580px]:grid-cols-[minmax(0,300px)_minmax(0,1fr)] @[760px]:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
            <Kontextkern ringe={stand.kontext} live={stand.live} aktiv={aktiv} setAktiv={setAktiv} />
            <div className="min-w-0">
              <ul className="space-y-1" onPointerLeave={() => setAktiv(null)}>
                {stand.kontext.map((r, i) => (
                  <li key={r.name}>
                    <button
                      type="button"
                      onPointerEnter={() => setAktiv(i)}
                      onFocus={() => setAktiv(i)}
                      onBlur={() => setAktiv(null)}
                      onClick={() => r.pfad && gehe("dateien", { pfad: r.pfad })}
                      className={`grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] px-3 py-2.5 text-left transition-colors ${aktiv === i ? "bg-white/[0.05]" : ""}`}
                    >
                      <span className="h-3.5 w-3.5 rounded-[4px]" style={{ background: RING_FARBEN[i], boxShadow: `0 0 10px ${RING_FARBEN[i]}` }} />
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium text-text">{r.name}</span>
                        <span className="block truncate text-[12px] text-leise">
                          {r.pfad ? kurzpfad(r.pfad) : r.dateien === 0 ? "Keine Datei im Startordner Codex" : i === 3 ? `${r.dateien} Skills, je bis 1.536 Zeichen` : `${r.dateien} ${r.dateien === 1 ? "Datei" : "Dateien"}`}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="zahl block text-[15px] text-text">{zahl(r.tokens)}</span>
                        <span className="zahl block text-[12px] text-leise">{gesamt ? Math.round((r.tokens / gesamt) * 100) : 0} %</span>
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
                  <p className="text-[12px] leading-relaxed text-leise">Was über die Grenze hinausgeht, schneidet Claude Code beim Start ab. Token-Werte sind geschätzt.</p>
                </div>
              )}
            </div>
          </div></div>
        </Paneel>

        <div className="grid min-w-0 content-start gap-5">
          <Paneel titel="Jetzt aktiv" id="aktiv" rechts={<a href="#/sitzungen" className="inline-flex items-center gap-1 hover:text-text">Alle Sitzungen<ArrowUpRight size={14} aria-hidden /></a>}>
            {offen.length === 0 ? (
              <Leer>Gerade ist keine Sitzung offen. Starte eine im Terminal.</Leer>
            ) : (
              <ul className="space-y-2">
                {offen.map((l) => (
                  <li key={l.id} className="rounded-[12px] border border-linie bg-white/[0.02] px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Pulspunkt zustand={l.zustand} />
                      <span className="min-w-0 truncate font-medium text-text">{l.titel}</span>
                      <span className="ml-auto shrink-0 text-[12px] text-leise">seit {vor(l.seit, stand.erstellt).replace(/^vor /, "")}</span>
                    </div>
                    <div className="mt-1 flex min-w-0 items-center gap-2 pl-[18px] text-[13px]">
                      <ZustandMarke zustand={l.zustand} />
                      {l.ziel && <span className="truncate text-leise">{l.ziel}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Paneel>

          <Paneel titel="Zu verbessern" id="befunde" rechts={<a href="#/optimieren" className="inline-flex items-center gap-1 hover:text-text">Alle {stand.befunde.length} Befunde<ArrowUpRight size={14} aria-hidden /></a>}>
            <div className="mb-4 grid grid-cols-4 gap-2">
              {SCHWERE_REIHE.map((s) => (
                <a key={s} href={`#/optimieren?schwere=${s}`} className="rounded-[12px] border border-linie px-3 py-2.5 transition-colors hover:border-linie-stark">
                  <div className="zahl font-titel text-[24px] leading-none" style={{ color: zaehler[s] ? SCHWERE[s].farbe : "var(--color-still)" }}>{zaehler[s]}</div>
                  <div className="mt-1.5 text-[12px] text-leise">{SCHWERE[s].wort}</div>
                </a>
              ))}
            </div>
            <ul className="space-y-1">
              {wichtig.map((b) => (
                <li key={b.id}>
                  <a href={`#/optimieren?befund=${encodeURIComponent(b.id)}`} className="block rounded-[10px] px-3 py-2 hover:bg-white/[0.04]">
                    <SchwereMarke schwere={b.schwere} klein />
                    <div className="mt-0.5 truncate text-[14px] text-text">{b.titel}</div>
                  </a>
                </li>
              ))}
            </ul>
          </Paneel>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <Paneel
          titel="Tokens der letzten 30 Tage"
          id="tokens"
          rechts={
            <>
              <span className="zahl hidden sm:inline">{kurz(dreissig)} insgesamt</span>
              <button type="button" onClick={() => setTabelle((t) => !t)} aria-pressed={tabelle}
                className="ml-2 inline-flex h-8 items-center gap-1.5 rounded-full border border-linie px-3 hover:border-linie-stark hover:text-text">
                {tabelle ? <BarChart3 size={14} aria-hidden /> : <Table2 size={14} aria-hidden />}
                {tabelle ? "Diagramm" : "Tabelle"}
              </button>
            </>
          }
        >
          <div className="pt-6">{tabelle ? <TagesTabelle tage={stand.tage} /> : <Tagesbalken tage={stand.tage} />}</div>
          <p className="mt-2 text-[12px] text-leise">Fast alles davon liest Claude aus dem Zwischenspeicher. Fahr über einen Tag für die Aufteilung.</p>
        </Paneel>
        <Paneel titel="Meistgenutzte Werkzeuge" id="werkzeuge" rechts="Aufrufe, alle Sitzungen">
          <div className="pt-2"><Rangbalken eintraege={stand.werkzeuge.slice(0, 10).map(([n, c]) => [werkzeugName(n), c] as [string, number])} /></div>
        </Paneel>
      </div>

      <Paneel titel="Zuletzt geändert" id="zuletzt" className="mt-5" rechts={<a href="#/dateien" className="inline-flex items-center gap-1 hover:text-text">Datei-Zentrale<ArrowUpRight size={14} aria-hidden /></a>}>
        <ul className="divide-y divide-linie">
          {zuletzt.map((d) => (
            <li key={d.pfad}>
              <button type="button" onClick={() => gehe("dateien", { pfad: d.pfad })}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-[10px] px-2 py-2.5 text-left hover:bg-white/[0.03] md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_7rem_9rem]">
                <span className="truncate text-[14px] font-medium text-text">{dateiName(d)}</span>
                <span className="hidden truncate text-[13px] text-leise md:block">{d.beschreibung ?? kurzpfad(d.pfad)}</span>
                <span className="zahl hidden text-right text-[13px] text-leise md:block">{zahl(d.tokens)} Tokens</span>
                <span className="text-right text-[13px] text-leise">{vor(d.geaendert, stand.erstellt)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Paneel>
    </>
  );
}
