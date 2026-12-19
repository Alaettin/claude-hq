// Dialoge der Dienste-Ansicht: neuen Dienst anlegen, eigenen Dienst entfernen.
// Beide hängen per Portal an document.body (backdrop-filter der Panels sperrt sonst position:fixed ein).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Plus, X } from "lucide-react";
import { Knopf } from "../design/bausteine.tsx";
import { DIENST_NAME_MUSTER, type Dienst, type NeuerDienst } from "../dienste-typen.ts";
import { ENV_NAME_MUSTER, argumenteAus } from "../dienste.ts";

const FOKUSBAR = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Fokus bleibt im Dialog, Esc schließt, beim Schließen kehrt der Fokus zum Auslöser zurück
export function useDialog(ref: RefObject<HTMLElement | null>, schliessen: () => void, erster?: RefObject<HTMLElement | null>, ausweichId = "dienste-titel") {
  useEffect(() => {
    const davor = document.activeElement as HTMLElement | null;
    (erster?.current ?? ref.current?.querySelector<HTMLElement>(FOKUSBAR))?.focus();
    return () => {
      const ziel = davor && document.contains(davor) ? davor : document.getElementById(ausweichId);
      ziel?.focus();
    };
    // nur beim Öffnen und Schließen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); schliessen(); return; }
    if (e.key !== "Tab" || !ref.current) return;
    const liste = [...ref.current.querySelectorAll<HTMLElement>(FOKUSBAR)].filter((el) => el.offsetParent !== null);
    if (!liste.length) return;
    const erstes = liste[0], letztes = liste[liste.length - 1];
    if (e.shiftKey && document.activeElement === erstes) { e.preventDefault(); letztes.focus(); }
    else if (!e.shiftKey && document.activeElement === letztes) { e.preventDefault(); erstes.focus(); }
  };
}

export function Hintergrund({ schliessen, children }: { schliessen: () => void; children: ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-[#04070f]/70 px-4 py-6 backdrop-blur-sm"
      onMouseDown={(e) => { if (e.target === e.currentTarget) schliessen(); }}>
      {children}
    </div>,
    document.body,
  );
}

// ---------- Entfernen ----------

export function EntfernenFrage({ dienst, abbrechen, bestaetigen }: { dienst: Dienst; abbrechen: () => void; bestaetigen: () => Promise<void> }) {
  const ref = useRef<HTMLDivElement>(null);
  const abbruch = useRef<HTMLButtonElement>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const taste = useDialog(ref, () => { if (!laeuft) abbrechen(); }, abbruch);
  const meldungRef = useRef<HTMLParagraphElement>(null);
  // Der gesperrte Knopf verliert den Fokus: auf die Fehlermeldung holen, damit Esc und Tab im Dialog bleiben
  useEffect(() => { if (fehler) meldungRef.current?.focus(); }, [fehler]);
  const los = async () => {
    setLaeuft(true); setFehler(null);
    try { await bestaetigen(); } catch (e) { setFehler((e as Error).message); setLaeuft(false); }
  };
  return (
    <Hintergrund schliessen={() => { if (!laeuft) abbrechen(); }}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="entf-titel" aria-describedby="entf-text" onKeyDown={taste} className="glas w-full max-w-[440px] p-6">
        <h2 id="entf-titel" className="font-titel text-[18px] text-text">„{dienst.name}“ entfernen?</h2>
        <p id="entf-text" className="mt-2 text-[14px] text-leise">
          Der Dienst wird aus deiner Claude-Konfiguration gelöscht und steht in keinem Projekt mehr zur Verfügung.
          Ändern geht nur über Entfernen und neu Anlegen, ein gespeichertes Token musst du dann erneut eingeben.
        </p>
        {fehler && <p ref={meldungRef} tabIndex={-1} role="alert" className="mt-3 rounded-[10px] border border-alarm/40 bg-alarm/10 px-3 py-2 text-[13px] text-alarm">{fehler}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Knopf ref={abbruch} onClick={abbrechen} disabled={laeuft}>Abbrechen</Knopf>
          <Knopf art="haupt" onClick={() => void los()} disabled={laeuft}>{laeuft ? "Entferne …" : "Entfernen"}</Knopf>
        </div>
      </div>
    </Hintergrund>
  );
}

// ---------- Anlegen ----------

// Feld mit Kasten außen und durchsichtigem input: so beschneidet die Autofill-Regel in styles.css nur die Schrift
const KASTEN = "flex h-10 items-center rounded-[10px] border bg-black/20 px-3 focus-within:border-glut/60";
const EINGABE = "feld h-full min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none focus-visible:outline-none placeholder:text-still";

function Zeile({ label, hinweis, fehler, id, children }: { label: string; hinweis?: ReactNode; fehler?: string | null; id: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text">{label}</label>
      {children}
      {fehler ? <p id={`${id}-f`} className="mt-1.5 text-[12.5px] text-alarm">{fehler}</p>
        : hinweis ? <p id={`${id}-h`} className="mt-1.5 text-[12.5px] text-leise">{hinweis}</p> : null}
    </div>
  );
}

const NAME_REGEL = "Nur Buchstaben, Ziffern, Bindestrich und Unterstrich, höchstens 64 Zeichen, nicht mit Bindestrich beginnend.";

function adresseFehler(u: string): string | null {
  if (!u.trim()) return "Bitte eine Adresse angeben.";
  if (/\s/.test(u)) return "Die Adresse darf keine Leerzeichen enthalten.";
  try {
    const x = new URL(u);
    const lokal = ["localhost", "127.0.0.1", "[::1]"].includes(x.hostname);
    if (x.protocol !== "https:" && !(x.protocol === "http:" && lokal)) return "Die Adresse muss mit https:// beginnen (http nur für localhost).";
    if (x.username || x.password) return "Zugangsdaten gehören ins Token-Feld, nicht in die Adresse.";
  } catch { return "Das ist keine gültige Adresse."; }
  return null;
}

export function NeuDialog({ vorhanden, abbrechen, anlegen }: { vorhanden: string[]; abbrechen: () => void; anlegen: (neu: NeuerDienst) => Promise<void> }) {
  const id = useId();
  const ref = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [art, setArt] = useState<"http" | "stdio">("http");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [befehl, setBefehl] = useState("");
  const [args, setArgs] = useState("");
  const [env, setEnv] = useState<{ k: string; v: string }[]>([]);
  const [versucht, setVersucht] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [serverFehler, setServerFehler] = useState<string | null>(null);
  const taste = useDialog(ref, () => { if (!laeuft) abbrechen(); }, nameRef);
  const meldungRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (serverFehler) meldungRef.current?.focus(); }, [serverFehler]);

  // Alle Fehler werden aus den Eingaben abgeleitet, nichts davon ist eigener Zustand
  const nameFehler = !name ? "Bitte einen Namen angeben."
    : !DIENST_NAME_MUSTER.test(name) ? NAME_REGEL
    : vorhanden.some((v) => v.toLowerCase() === name.toLowerCase()) ? "Diesen Namen gibt es schon."
    : null;
  const urlFehler = art === "http" ? adresseFehler(url) : null;
  const tokenFehler = art === "http" && token && /\s/.test(token) ? "Ein Token enthält keine Leerzeichen oder Zeilenumbrüche." : null;
  const befehlFehler = art === "stdio" && !befehl.trim() ? "Bitte einen Befehl angeben." : null;
  const envFehler = art === "stdio" ? env.map((e) => (!e.k && !e.v ? null : !ENV_NAME_MUSTER.test(e.k) ? "Name: Buchstaben, Ziffern und Unterstrich" : null)) : [];
  const nameZeigen = name.length > 0 || versucht;
  const alles = [nameFehler, urlFehler, tokenFehler, befehlFehler, ...envFehler].filter(Boolean);

  const senden = async (e: React.FormEvent) => {
    e.preventDefault();
    setVersucht(true);
    if (alles.length) {
      queueMicrotask(() => ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const neu: NeuerDienst = art === "http"
      ? { name, art, url: url.trim(), ...(token ? { token } : {}) }
      : { name, art, befehl: befehl.trim(), args: argumenteAus(args), ...(env.some((x) => x.k) ? { env: Object.fromEntries(env.filter((x) => x.k).map((x) => [x.k, x.v])) } : {}) };
    setLaeuft(true); setServerFehler(null);
    try { await anlegen(neu); setToken(""); setEnv([]); }
    catch (er) { setServerFehler((er as Error).message); setLaeuft(false); }
  };

  const ungueltig = (f: string | null | undefined, zeigen = versucht) => (zeigen && f ? { "aria-invalid": true as const } : {});

  return (
    <Hintergrund schliessen={() => { if (!laeuft) abbrechen(); }}>
      <form ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-titel`} onKeyDown={taste} onSubmit={(e) => void senden(e)} noValidate
        className="glas flex max-h-[min(92vh,820px)] w-full max-w-[560px] flex-col">
        <div className="flex items-start justify-between gap-4 px-6 pt-5">
          <div>
            <h2 id={`${id}-titel`} className="font-titel text-[18px] text-text">Dienst hinzufügen</h2>
            <p className="mt-1 text-[13px] text-leise">Wird in deinem Benutzerkonto gespeichert und gilt für alle Projekte.</p>
          </div>
          <Knopf art="leise" klein onClick={abbrechen} disabled={laeuft} aria-label="Schließen" className="-mr-2 w-8 px-0 [&_svg]:shrink-0"><X size={16} aria-hidden /></Knopf>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {serverFehler && <p ref={meldungRef} tabIndex={-1} role="alert" className="rounded-[10px] border border-alarm/40 bg-alarm/10 px-3 py-2 text-[13px] text-alarm">{serverFehler}</p>}

          <Zeile label="Name" id={`${id}-name`} fehler={nameZeigen ? nameFehler : null} hinweis="Zum Beispiel „wiki“. Später nicht änderbar.">
            <div className={`${KASTEN} ${nameZeigen && nameFehler ? "border-alarm/60" : "border-linie"}`}>
              <input ref={nameRef} id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false}
                aria-describedby={`${id}-name-${nameZeigen && nameFehler ? "f" : "h"}`} {...ungueltig(nameFehler, nameZeigen)} className={`${EINGABE} font-mono`} />
            </div>
          </Zeile>

          <div role="radiogroup" aria-label="Art des Dienstes" className="flex gap-2">
            {([["http", "Über eine Adresse (HTTP)"], ["stdio", "Lokaler Befehl"]] as const).map(([w, wort]) => (
              <button key={w} type="button" role="radio" aria-checked={art === w} onClick={() => setArt(w)}
                onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setArt(art === "http" ? "stdio" : "http"); } }}
                tabIndex={art === w ? 0 : -1}
                className={`h-9 flex-1 rounded-full border px-3 text-[13px] transition-colors ${art === w ? "border-glut/50 bg-glut/10 text-text" : "border-linie text-leise hover:border-linie-stark hover:text-text"}`}>
                {wort}
              </button>
            ))}
          </div>

          {art === "http" ? (
            <>
              <Zeile label="Adresse" id={`${id}-url`} fehler={versucht || url ? urlFehler : null} hinweis="Die Adresse des MCP-Servers, zum Beispiel https://mcp.example.org/mcp">
                <div className={`${KASTEN} ${(versucht || url) && urlFehler ? "border-alarm/60" : "border-linie"}`}>
                  <input id={`${id}-url`} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://"
                    aria-describedby={`${id}-url-${(versucht || url) && urlFehler ? "f" : "h"}`} {...ungueltig(urlFehler, !!(versucht || url))} className={`${EINGABE} font-mono`} />
                </div>
              </Zeile>
              <Zeile label="Token (optional)" id={`${id}-token`} fehler={tokenFehler} hinweis="Wird als „Authorization: Bearer …“ mitgeschickt und nur in deiner Claude-Konfiguration gespeichert. Danach nie wieder angezeigt.">
                <div className={`${KASTEN} ${tokenFehler ? "border-alarm/60" : "border-linie"}`}>
                  <input id={`${id}-token`} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false}
                    data-lpignore="true" data-1p-ignore aria-describedby={`${id}-token-${tokenFehler ? "f" : "h"}`} {...ungueltig(tokenFehler, true)} className={`${EINGABE} font-mono`} />
                </div>
              </Zeile>
            </>
          ) : (
            <>
              <p className="flex items-start gap-2 rounded-[10px] border border-warn/30 bg-warn/[0.07] px-3 py-2 text-[13px] text-text">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                Ein lokaler Befehl läuft bei jedem Start von Claude auf diesem Rechner. Trag nur Programme ein, denen du vertraust.
              </p>
              <Zeile label="Befehl" id={`${id}-befehl`} fehler={versucht ? befehlFehler : null} hinweis="Das Programm, zum Beispiel npx oder node">
                <div className={`${KASTEN} ${versucht && befehlFehler ? "border-alarm/60" : "border-linie"}`}>
                  <input id={`${id}-befehl`} value={befehl} onChange={(e) => setBefehl(e.target.value)} autoComplete="off" spellCheck={false}
                    aria-describedby={`${id}-befehl-${versucht && befehlFehler ? "f" : "h"}`} {...ungueltig(befehlFehler)} className={`${EINGABE} font-mono`} />
                </div>
              </Zeile>
              <Zeile label="Argumente (optional)" id={`${id}-args`} hinweis="Ein Argument pro Zeile, in der Reihenfolge des Aufrufs.">
                <textarea id={`${id}-args`} value={args} onChange={(e) => setArgs(e.target.value)} rows={3} autoComplete="off" spellCheck={false} aria-describedby={`${id}-args-h`}
                  className="w-full resize-y rounded-[10px] border border-linie bg-black/20 px-3 py-2 font-mono text-[13.5px] text-text outline-none placeholder:text-still focus:border-glut/60 focus-visible:outline-none" />
              </Zeile>
              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium text-text">Umgebungsvariablen (optional)</legend>
                <div className="space-y-2">
                  {env.map((e, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className={`${KASTEN} ${envFehler[i] ? "border-alarm/60" : "border-linie"}`}>
                          <input value={e.k} onChange={(ev) => setEnv(env.map((x, j) => (j === i ? { ...x, k: ev.target.value } : x)))} aria-label={`Variable ${i + 1}, Name`}
                            placeholder="NAME" autoComplete="off" spellCheck={false} {...ungueltig(envFehler[i], true)} className={`${EINGABE} font-mono`} />
                        </div>
                        {envFehler[i] && <p className="mt-1 text-[12px] text-alarm">{envFehler[i]}</p>}
                      </div>
                      <div className={`${KASTEN} min-w-0 flex-1 border-linie`}>
                        <input type="password" value={e.v} onChange={(ev) => setEnv(env.map((x, j) => (j === i ? { ...x, v: ev.target.value } : x)))} aria-label={`Variable ${i + 1}, Wert`}
                          placeholder="Wert" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore className={`${EINGABE} font-mono`} />
                      </div>
                      <Knopf art="leise" onClick={() => setEnv(env.filter((_, j) => j !== i))} aria-label={`Variable ${i + 1} entfernen`} className="w-10 shrink-0 px-0 [&_svg]:shrink-0"><X size={16} aria-hidden /></Knopf>
                    </div>
                  ))}
                </div>
                <Knopf klein art="leise" className="mt-2 -ml-3" onClick={() => setEnv([...env, { k: "", v: "" }])}><Plus size={14} aria-hidden />Variable hinzufügen</Knopf>
              </fieldset>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-linie px-6 py-4">
          <Knopf onClick={abbrechen} disabled={laeuft}>Abbrechen</Knopf>
          <Knopf type="submit" art="haupt" disabled={laeuft}>{laeuft ? "Lege an …" : "Anlegen"}</Knopf>
        </div>
      </form>
    </Hintergrund>
  );
}
