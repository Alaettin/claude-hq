// Team: Rollen (global und je Projekt) und alle Delegationen mit Rolle, Modell und Verbrauch.
import { useState } from "react";
import { ArrowUpRight, CircleAlert, FolderGit2, Users } from "lucide-react";
import { useStand } from "../daten.ts";
import { gehe } from "../navigation.ts";
import { Ansichtskopf, Chip, Leer, Marke, Paneel } from "../design/bausteine.tsx";
import { kurz, vor, zahl } from "../format.ts";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { FAMILIE, FAMILIEN, ModellMarke, Wahl, summe, type Familie } from "../team/modelle.tsx";

// Kleine Anteile nicht auf 0 runden: der Kopf liest fast alles aus dem Zwischenspeicher
const prozent = (a: number) => (a > 0 && a < 0.1 ? `${(a * 100).toLocaleString("de-DE", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %` : `${Math.round(a * 100)} %`);

export function Team() {
  const stand = useStand();
  const t = stand.team;
  const [rolleFilter, setRolleFilter] = useState<string | null>(null);
  const gesamt = t.kopfTokens + t.teamTokens || 1;
  const teamAnteil = t.teamTokens / gesamt;
  const laeufe = rolleFilter ? t.laeufe.filter((l) => l.rolle === rolleFilter) : t.laeufe;
  const blatt = useSeiten(laeufe, 20, rolleFilter ?? "");
  const nutzung = new Map(t.jeRolle.map((r) => [r.rolle, r]));
  const familienGesamt = t.jeFamilie.reduce((a, f) => a + summe(f.tokens), 0) || 1;
  const global = t.rollen.filter((r) => r.quelle === "global");
  const projekt = t.rollen.filter((r) => r.quelle !== "global");

  return (
    <>
      <Ansichtskopf
        titel="Team"
        unter="Fable ist der Kopf: plant, zerlegt, prüft. Die Rollen setzen um, jede mit dem Modell, das zur Aufgabe passt. Hier siehst du, wer was gemacht hat."
      />

      <section className="glas p-6" aria-label="Kopf und Team">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
          <div>
            <div className="font-titel text-[44px] leading-none font-medium tracking-[-0.02em] text-text">{prozent(teamAnteil)}</div>
            <div className="mt-2 text-[13px] text-leise">der Tokens hat das Team verbraucht, den Rest der Kopf (fast alles davon Lesen aus dem Zwischenspeicher)</div>
          </div>
          <dl className="flex flex-wrap gap-x-10 gap-y-3 text-[13px]">
            <div><dt className="text-leise">Delegationen</dt><dd className="zahl text-[20px] text-text">{zahl(t.laeufe.length)}</dd></div>
            <div><dt className="text-leise">Ohne Modellwahl auf Fable oder Opus</dt>
              <dd className={`zahl text-[20px] ${t.teuerGeerbt ? "text-warn" : "text-text"}`}>{zahl(t.teuerGeerbt)}</dd></div>
            <div><dt className="text-leise">Rollen</dt><dd className="zahl text-[20px] text-text">{global.length} global, {projekt.length} im Projekt</dd></div>
          </dl>
        </div>
        <div className="mt-6 flex h-3 overflow-hidden rounded-full bg-white/[0.05]" role="img"
          aria-label={`Kopf ${kurz(t.kopfTokens)} Tokens, Team ${kurz(t.teamTokens)} Tokens`}>
          <span className="h-full bg-white/25" style={{ width: `${(1 - teamAnteil) * 100}%` }} />
          {FAMILIEN.map((f) => {
            const z = t.jeFamilie.find((x) => x.familie === f);
            if (!z) return null;
            return <span key={f} className="h-full border-l-2 border-flaeche" style={{ width: `${(summe(z.tokens) / gesamt) * 100}%`, background: FAMILIE[f].farbe }} />;
          })}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-leise">
          <li className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-white/25" aria-hidden />Kopf <span className="zahl text-text">{kurz(t.kopfTokens)}</span></li>
          {t.jeFamilie.map((f) => (
            <li key={f.familie} className="flex items-center gap-1.5">
              <ModellMarke familie={f.familie} /><span className="zahl text-text">{kurz(summe(f.tokens))}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Paneel titel="Rollen" id="rollen" rechts="Klick öffnet die Rolle in der Datei-Zentrale">
          {t.rollen.length === 0 ? (
            <Leer>Noch keine Rollen. Lege sie in ~/.claude/agents an.</Leer>
          ) : (
            <ul className="divide-y divide-linie">
              {[...global, ...projekt].map((r) => {
                const n = nutzung.get(r.name);
                return (
                  <li key={r.pfad}>
                    <button type="button" onClick={() => gehe("dateien", { pfad: r.pfad })}
                      className="group grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-[10px] px-2 py-3 text-left hover:bg-white/[0.03]">
                      <span className="flex min-w-0 items-center gap-2">
                        <Users size={15} className="shrink-0 text-violett" aria-hidden />
                        <span className="truncate text-[14px] font-medium text-text">{r.name}</span>
                        {r.quelle !== "global" && <Marke farbe="var(--color-glut)"><FolderGit2 size={12} aria-hidden />{r.quelle.replace(/^Claude\//, "")}</Marke>}
                        {r.ueberschreibt && <Marke farbe="var(--color-warn)">ersetzt die globale Rolle</Marke>}
                        {r.modell && <Marke>festes Modell {r.modell}</Marke>}
                      </span>
                      <span className="zahl text-right text-[13px] text-leise">{n ? `${zahl(n.aufrufe)} Aufrufe` : "noch nie"}</span>
                      <span className="col-span-2 line-clamp-2 text-[13px] text-leise">
                        {r.beschreibung ?? <span className="inline-flex items-center gap-1 text-warn"><CircleAlert size={13} aria-hidden />Ohne Beschreibung wählt Claude diese Rolle nie gezielt</span>}
                      </span>
                      {n && (
                        <span className="col-span-2 flex flex-wrap gap-3">
                          {FAMILIEN.filter((f) => n.familien[f]).map((f) => (
                            <span key={f} className="flex items-center gap-1"><ModellMarke familie={f} /><span className="zahl text-[12px] text-leise">{n.familien[f]}</span></span>
                          ))}
                          
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Paneel>

        <Paneel titel="Welches Modell wofür" id="modelle">
          <ul className="space-y-4">
            {(["fable", "opus", "sonnet", "haiku"] as Familie[]).map((f) => {
              const z = t.jeFamilie.find((x) => x.familie === f);
              const anteil = z ? summe(z.tokens) / familienGesamt : 0;
              return (
                <li key={f}>
                  <div className="flex items-baseline justify-between gap-3">
                    <ModellMarke familie={f} />
                    <span className="zahl text-[13px] text-leise">{z ? `${zahl(z.aufrufe)} Aufrufe, ${kurz(summe(z.tokens))}` : "nicht im Team genutzt"}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                    <div className="h-full rounded-full" style={{ width: `${anteil * 100}%`, background: FAMILIE[f].farbe }} />
                  </div>
                  <p className="mt-1 text-[12px] text-still">{FAMILIE[f].wofuer}</p>
                </li>
              );
            })}
          </ul>
        </Paneel>
      </div>

      <Paneel titel="Delegationen" id="laeufe" className="mt-5"
        rechts={rolleFilter ? <button type="button" onClick={() => setRolleFilter(null)} className="hover:text-text">Filter {rolleFilter} aufheben</button> : `${zahl(t.laeufe.length)} insgesamt`}>
        <div className="mb-3 flex flex-wrap gap-2">
          {t.jeRolle.map((r) => (
            <Chip key={r.rolle} aktiv={rolleFilter === r.rolle} onClick={() => setRolleFilter(rolleFilter === r.rolle ? null : r.rolle)}>
              {r.rolle} <span className="zahl text-leise">{r.aufrufe}</span>
            </Chip>
          ))}
        </div>
        {laeufe.length === 0 ? (
          <Leer>Noch keine Delegation. Sobald Fable eine Aufgabe an eine Rolle abgibt, steht sie hier.</Leer>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] text-leise">
                <tr className="border-b border-linie">
                  <th scope="col" className="py-2 pr-4 font-normal">Wann</th>
                  <th scope="col" className="py-2 pr-4 font-normal">Rolle</th>
                  <th scope="col" className="py-2 pr-4 font-normal">Auftrag</th>
                  <th scope="col" className="py-2 pr-4 font-normal">Modell</th>
                  <th scope="col" className="py-2 pr-4 font-normal">Wahl</th>
                  <th scope="col" className="py-2 text-right font-normal">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linie">
                {blatt.eintraege.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-4 whitespace-nowrap text-leise">{l.beginn ? vor(l.beginn, stand.erstellt) : "?"}</td>
                    <td className="py-2.5 pr-4 whitespace-nowrap text-text">{l.rolle}</td>
                    <td className="max-w-[28rem] truncate py-2.5 pr-4 text-leise" title={l.beschreibung ?? ""}>{l.beschreibung ?? "ohne Beschreibung"}</td>
                    <td className="py-2.5 pr-4 whitespace-nowrap"><ModellMarke familie={l.familie} /></td>
                    <td className="py-2.5 pr-4"><Wahl genannt={l.modellGenannt} familie={l.familie} /></td>
                    <td className="zahl py-2.5 text-right text-text">{kurz(summe(l.tokens))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Seiten s={blatt} label="Seiten der Delegationen" />
        <a href="#/optimieren" className="mt-4 inline-flex items-center gap-1 text-[13px] text-leise hover:text-text">Befunde zum Team in Optimieren<ArrowUpRight size={14} aria-hidden /></a>
      </Paneel>
    </>
  );
}
