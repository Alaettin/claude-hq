// Einstellungen: welches Modell neue Chats, Terminals und die Optimierung als Kopf nehmen.
import { useState } from "react";
import { Ansichtskopf, Leer, Paneel, vorschau } from "../design/bausteine.tsx";
import { ModellWahl } from "../design/segment.tsx";
import { FAMILIE } from "../team/modelle.tsx";
import { einstellungenLaden, modellSetzen, useEinstellungen, type EinstellungSchluessel } from "../einstellungen.ts";
import type { ChatModell } from "../terminal/chat-typen.ts";

const ZEILEN: { schluessel: EinstellungSchluessel; titel: string; satz: string }[] = [
  { schluessel: "chat", titel: "Chat", satz: "Neue Chats starten mit diesem Modell." },
  { schluessel: "terminal", titel: "Terminal", satz: "Claude im Terminal startet mit diesem Modell." },
  { schluessel: "optimieren", titel: "Optimieren", satz: "Mit Claude beheben startet mit diesem Modell." },
];

export function Einstellungen() {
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
    <>
      <Ansichtskopf titel="Einstellungen" unter="Hier legst du fest, mit welchem Modell Claude in Claude HQ startet." />
      <Paneel titel="Kopfmodell" id="kopfmodell-titel" rechts="Das Modell, das plant und mit dir spricht" innen="px-5 pt-2 pb-3">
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
      <p className="mt-4 max-w-[80ch] text-[13px] text-leise">
        Die Wahl gilt für neu gestartete Chats und Terminals. Laufende Tabs behalten ihr Modell.
      </p>
    </>
  );
}
