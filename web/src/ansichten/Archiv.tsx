// Archiv: alles, was aus dem Startkontext genommen wurde, mit Wiederherstellen, dazu Vorschläge für lange Unberührtes.
import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Search, Trash2 } from "lucide-react";
import { useStand } from "../daten.ts";
import { Ansichtskopf, Chip, Knopf, Leer, Marke, Paneel } from "../design/bausteine.tsx";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { vor, zahl } from "../format.ts";
import { ART, archivieren, ersparnisText, merkerVerwerfen, useArchiv, wiederherstellen } from "../archivieren.tsx";
import { ARCHIV_ARTEN, VORSCHLAG_AB_TAGEN, type ArchivArt, type ArchivEintrag } from "../archiv-typen.ts";

export function Archiv() {
  const stand = useStand();
  const { daten: archiv, fehler } = useArchiv();
  const [art, setArt] = useState<ArchivArt | null>(null);
  const [suche, setSuche] = useState("");
  const [laeuft, setLaeuft] = useState<string | null>(null);

  const alle = useMemo(() => archiv?.eintraege ?? [], [archiv]);
  const q = suche.trim().toLowerCase();
  const liste = useMemo(
    () => alle.filter((e) => (!art || e.art === art) && (!q || e.name.toLowerCase().includes(q))).toSorted((a, b) => b.datum - a.datum),
    [alle, art, q],
  );
  const blatt = useSeiten(liste, 20, `${art ?? ""}|${q}`);
  const vorschlaege = archiv?.vorschlaege ?? [];
  const blattVorschlag = useSeiten(vorschlaege, 10);
  const zurueck = async (e: ArchivEintrag) => { setLaeuft(e.id); await wiederherstellen(e); setLaeuft(null); };

  // Summe nur über Einträge mit bekannter Ersparnis; unbekannte (Agents) zählen getrennt
  const inOrdnung = alle.filter((e) => (e.lage ?? "archiviert") === "archiviert");
  const gespart = inOrdnung.reduce((n, e) => n + (e.ersparnis ?? 0), 0);
  const unklar = alle.length - inOrdnung.length;

  return (
    <>
      <Ansichtskopf titel="Archiv"
        unter="Archiviertes belastet den Start nicht mehr, geht aber nicht verloren. Claude liest das Archiv nur, wenn du es ausdrücklich verlangst." />

      <section aria-label="Überblick" className="glas mb-5 flex flex-wrap items-end gap-x-10 gap-y-4 p-5">
        <div>
          <div className="text-[13px] text-leise">Im Archiv</div>
          <div className="zahl mt-1 font-titel text-[44px] leading-none font-medium tracking-[-0.02em] text-text">{zahl(alle.length)}</div>
        </div>
        <dl className="flex flex-wrap gap-x-10 gap-y-3 text-[13px]">
          <div><dt className="text-leise">Spart je Sitzung rund</dt><dd className="zahl text-[20px] text-text">{zahl(gespart)} Tokens</dd></div>
          {ARCHIV_ARTEN.map((a) => (
            <div key={a}><dt className="text-leise">{ART[a].mehrzahl}</dt><dd className="zahl text-[20px] text-text">{alle.filter((e) => e.art === a).length}</dd></div>
          ))}
          {unklar > 0 && <div><dt className="text-leise">Zu klären</dt><dd className="zahl text-[20px] text-warn">{unklar}</dd></div>}
        </dl>
      </section>

      {vorschlaege.length > 0 && (
        <Paneel titel={`Seit über ${VORSCHLAG_AB_TAGEN} Tagen unverändert`} id="vorschlaege-titel" className="mb-5" innen="px-5 pt-1 pb-4"
          rechts={<span className="zahl">{vorschlaege.length} {vorschlaege.length === 1 ? "Vorschlag" : "Vorschläge"}</span>}>
          <p className="max-w-[80ch] text-[13px] text-leise">
            An diesen Projekten hat sich lange nichts getan.{" "}
            {archiv!.vorschlagSumme !== null
              ? `Archiviert spart ihr Memory-Eintrag zusammen rund ${zahl(archiv!.vorschlagSumme)} Tokens je Sitzung.`
              : "Die Werte je Projekt lassen sich nicht addieren: der Memory-Index wird abgeschnitten, und für jede entfernte Zeile rückt eine bisher abgeschnittene nach."}
          </p>
          <ul className="mt-2 divide-y divide-linie">
            {blattVorschlag.eintraege.map((v) => (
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
          <Seiten s={blattVorschlag} label="Seiten der Vorschläge" className="mt-2" />
        </Paneel>
      )}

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
        <label className="ml-auto flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-72">
          <Search size={15} className="text-leise" aria-hidden />
          <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Im Archiv suchen" aria-label="Archiv durchsuchen" autoComplete="off"
            className="feld h-full min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none focus-visible:outline-none placeholder:text-still" />
        </label>
      </div>

      {fehler && !archiv ? (
        <div className="glas"><Leer>Das Archiv ließ sich nicht laden: {fehler}</Leer></div>
      ) : !archiv ? (
        <div className="glas"><Leer>Lade das Archiv</Leer></div>
      ) : liste.length === 0 ? (
        <div className="glas"><Leer>
          <span className="max-w-md">
            {alle.length === 0
              ? "Noch nichts archiviert. Projekte, Memory-Einträge, Skills, Agents und Pläne landen hier, sobald du sie archivierst, und lassen sich jederzeit zurückholen."
              : q ? "Nichts im Archiv passt zur Suche." : "In dieser Art liegt nichts im Archiv."}
          </span>
        </Leer></div>
      ) : (
        <ul className="grid gap-2">
          {blatt.eintraege.map((e) => {
            const { Icon, wort, farbe } = ART[e.art];
            const ok = (e.lage ?? "archiviert") === "archiviert";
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
                  <div className="text-[12px] text-leise">{wort}{e.datum ? `, archiviert ${vor(e.datum, stand.erstellt)}` : ""}</div>
                  {e.hinweis && <p className="mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-warn">{e.hinweis}</p>}
                </div>
                {ok && <span className="text-[13px] text-leise">{ersparnisText(e.ersparnis)}</span>}
                {ok ? (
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
      <Seiten s={blatt} label="Seiten des Archivs" />
    </>
  );
}
