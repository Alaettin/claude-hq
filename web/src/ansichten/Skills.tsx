// Skill-Bibliothek: links alle Skills in zwei Abschnitten (eigene, aus claude.ai), rechts der ganze Skill:
// Schalter, Frontmatter, Anleitung und alle Dateien seines Ordners.
// Geschrieben wird über POST /api/skills/zustand in settings.json (skillOverrides); Änderungen gelten für neue Sitzungen.
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, FilePen, FileText, Lock, Search } from "lucide-react";
import { api, standNeuLaden, useStand } from "../daten.ts";
import { gehe } from "../navigation.ts";
import { Ansichtskopf, Chip, Knopf, Leer, Marke, Paneel, vorschau } from "../design/bausteine.tsx";
import { DetailBereich, zumDetail } from "../design/detail.tsx";
import { Aktionsleiste, LEISTE_PLATZ } from "../design/aktionsleiste.tsx";
import { Segment, type SegmentOption } from "../design/segment.tsx";
import { Seiten, useSeiten } from "../design/seiten.tsx";
import { Prosa } from "../design/prosa.tsx";
import { groesse, kurzpfad, zahl } from "../format.ts";
import type { SkillDatei, SkillInhalt } from "../../../server/skills.ts";

type Eintrag = ReturnType<typeof useStand>["skills"][number];
type Zustand = Eintrag["zustand"];
type Setzbar = "on" | "user-invocable-only" | "off";

const OPTIONEN: SegmentOption<Setzbar>[] = [
  { wert: "on", wort: "An", titel: "Claude nutzt den Skill von selbst" },
  { wert: "user-invocable-only", wort: "Auf Abruf", titel: "Kostet nichts, du startest ihn mit /name" },
  { wert: "off", wort: "Aus", titel: "Ganz weg" },
];
const KURZ: Record<Setzbar, string> = { on: "An", "user-invocable-only": "Auf Abruf", off: "Aus" };
const ZUSTAND_WORT: Record<Zustand, string> = { ...KURZ, "name-only": "Nur Name" };
const ZUSTAND_FARBE: Record<Zustand, string> = {
  on: "var(--color-gut)", "name-only": "var(--color-warn)", "user-invocable-only": "var(--color-glut)", off: "var(--color-still)",
};

type ZFilter = "alle" | "an" | "abruf" | "aus";
const imFilter = (z: Zustand, f: ZFilter) => f === "alle" || (f === "an" ? z === "on" || z === "name-only" : f === "abruf" ? z === "user-invocable-only" : z === "off");

const JE_SEITE = 20;

export function Skills() {
  const stand = useStand();
  const [suche, setSuche] = useState("");
  const [zfilter, setZfilter] = useState<ZFilter>("alle");
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  // Wünsche, die der Server noch nicht bestätigt hat; sie überdecken nur die Anzeige und fallen nach dem Neuladen weg
  const [wunsch, setWunsch] = useState<Record<string, Setzbar>>({});
  const [sammel, setSammel] = useState(false);
  const [offenPfad, setOffenPfad] = useState<string | null>(null);

  const skills = useMemo(() => stand.skills.toSorted((a, b) => a.name.localeCompare(b.name, "de")), [stand.skills]);
  // Namen, die mehr als eine Zeile tragen (eigener Skill und claude.ai-Skill): sie werden gemeinsam geschaltet
  const gekoppelt = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of stand.skills) n.set(s.name, (n.get(s.name) ?? 0) + 1);
    return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
  }, [stand.skills]);
  const zustandVon = (s: Eintrag): Zustand => wunsch[s.name] ?? s.zustand;

  const zaehler = { alle: skills.length, an: 0, abruf: 0, aus: 0 };
  for (const s of skills) {
    const z = zustandVon(s);
    if (z === "off") zaehler.aus++; else if (z === "user-invocable-only") zaehler.abruf++; else zaehler.an++;
  }
  // Ein unbestätigter Wunsch rechnet mit den vollen Kosten, sonst gilt, was der Server meldet
  const jetzt = skills.reduce((n, s) => n + (s.name in wunsch ? (wunsch[s.name] === "on" ? s.tokensVoll : 0) : s.tokensJetzt), 0);
  const maximal = skills.reduce((n, s) => n + s.tokensVoll, 0);

  const q = suche.trim().toLowerCase();
  const sichtbar = skills.filter((s) =>
    imFilter(zustandVon(s), zfilter) && (!q || s.name.toLowerCase().includes(q) || s.beschreibung.toLowerCase().includes(q)));
  const eigene = sichtbar.filter((s) => s.eigene);
  const fremde = sichtbar.filter((s) => !s.eigene);
  // Wirksame Auswahl: nur Skills, die es noch gibt, sichtbar sind und sich schalten lassen
  const wirksam = sichtbar.filter((s) => gewaehlt.has(s.name) && !s.lokalGesperrt);
  // Offen ist der gewählte Skill, sonst der erste sichtbare (abgeleitet, damit nach einem Filter nie ein leeres Detail steht)
  const offen = sichtbar.find((s) => s.pfad === offenPfad) ?? sichtbar[0] ?? null;

  const umschalten = (name: string) => setGewaehlt((alt) => { const neu = new Set(alt); if (!neu.delete(name)) neu.add(name); return neu; });
  const gruppeUmschalten = (liste: Eintrag[]) => setGewaehlt((alt) => {
    const waehlbar = liste.filter((s) => !s.lokalGesperrt);
    const alleDrin = waehlbar.every((s) => alt.has(s.name));
    const neu = new Set(alt);
    for (const s of waehlbar) { if (alleDrin) neu.delete(s.name); else neu.add(s.name); }
    return neu;
  });

  const setze = async (namen: string[], zustand: Setzbar) => {
    setWunsch((w) => ({ ...w, ...Object.fromEntries(namen.map((n) => [n, zustand])) }));
    const wunschWeg = () => setWunsch((w) => { const neu = { ...w }; for (const n of namen) delete neu[n]; return neu; });
    try {
      await api<{ zustaende: Record<string, Zustand> }>("/api/skills/zustand", { method: "POST", json: { namen, zustand } });
    } catch (e) {
      vorschau(`Nicht geändert: ${(e as Error).message}`);
      wunschWeg();
      return false;
    }
    // Ab hier ist geschrieben: ein Fehler beim Neuladen ändert daran nichts und wird getrennt gemeldet
    vorschau(namen.length === 1 ? `${namen[0]}: ${KURZ[zustand]}. Gilt für neue Sitzungen.` : `${namen.length} Skills auf „${KURZ[zustand]}“ gestellt. Gilt für neue Sitzungen.`);
    try {
      await standNeuLaden();
    } catch (e) {
      vorschau(`Geändert, aber die Anzeige ließ sich nicht neu laden und kann veraltet sein. Lade die Seite neu: ${(e as Error).message}`);
    } finally { wunschWeg(); }
    return true;
  };

  const sammelSetzen = async (zustand: Setzbar) => {
    if (sammel || wirksam.length === 0) return;
    setSammel(true);
    const ok = await setze([...new Set(wirksam.map((s) => s.name))], zustand);
    if (ok) setGewaehlt(new Set());
    setSammel(false);
  };

  const zfilterChips: { w: ZFilter; wort: string }[] = [
    { w: "alle", wort: "Alle" }, { w: "an", wort: "An" }, { w: "abruf", wort: "Auf Abruf" }, { w: "aus", wort: "Aus" },
  ];
  const schluessel = `${zfilter}|${q}`;
  const abschnitt = (titel: string, id: string, liste: Eintrag[], leer: string) => (
    <Abschnitt titel={titel} id={id} liste={liste} leer={leer} schluessel={schluessel} offen={offen?.pfad ?? null} gewaehlt={gewaehlt} gekoppelt={gekoppelt}
      zustandVon={zustandVon} onOeffnen={setOffenPfad} onWahl={umschalten} onAlle={() => gruppeUmschalten(liste)} />
  );

  return (
    <>
      <Ansichtskopf titel="Skills"
        unter="Jeder angeschaltete Skill legt Name und Beschreibung in jede Sitzung. Stell hier ein, welche Claude von selbst nutzt und welche du nur bei Bedarf startest." />

      <section aria-labelledby="skills-kosten" className="glas mb-6 grid items-end gap-x-10 gap-y-3 p-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <h2 id="skills-kosten" className="text-[13px] text-leise">Skill-Beschreibungen kosten je Sitzung rund</h2>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="zahl font-titel text-[44px] leading-none font-medium tracking-[-0.02em] text-text" style={{ textShadow: "0 0 32px rgb(94 230 255 / 0.35)" }}>{zahl(jetzt)}</span>
            <span className="text-[14px] text-leise">Tokens, geschätzt</span>
          </div>
        </div>
        <div className="space-y-1.5 text-[13.5px] text-leise">
          <p>Alle {zahl(skills.length)} Skills angeschaltet kosten zusammen höchstens rund <span className="zahl text-text">{zahl(maximal)}</span> Tokens.</p>
          <p><span className="text-text">An:</span> Claude nutzt den Skill von selbst. <span className="text-text">Auf Abruf:</span> kostet nichts, du startest ihn mit /name. <span className="text-text">Aus:</span> ganz weg.</p>
        </div>
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-80">
          <Search size={15} className="text-leise" aria-hidden />
          <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Name oder Beschreibung suchen" aria-label="Skills durchsuchen" autoComplete="off"
            className="feld h-full min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none focus-visible:outline-none placeholder:text-still" />
        </label>
        <span className="mx-1 h-5 w-px bg-linie" aria-hidden />
        {zfilterChips.map(({ w, wort }) => (
          <Chip key={w} aktiv={zfilter === w} onClick={() => setZfilter(w)}>{wort}<span className="zahl text-leise">{zaehler[w]}</span></Chip>
        ))}
        <span className="ml-auto text-[13px] text-leise">{sichtbar.length === skills.length ? `${skills.length} Skills` : `${sichtbar.length} von ${skills.length} Skills`}</span>
      </div>

      {skills.length === 0 ? (
        <div className="glas"><Leer>Es sind keine Skills installiert.</Leer></div>
      ) : (
        <div className="grid items-start gap-5 handy:grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="min-w-0 space-y-5">
            {abschnitt("Eigene", "skills-eigene", eigene, q || zfilter !== "alle" ? "Kein eigener Skill passt zu dieser Auswahl." : "Noch keine eigenen Skills in ~/.claude/skills.")}
            {abschnitt("Aus claude.ai", "skills-claude-ai", fremde, q || zfilter !== "alle" ? "Kein Skill aus claude.ai passt zu dieser Auswahl." : "Aus claude.ai sind keine Skills synchronisiert.")}
            <p className="max-w-[80ch] text-[12.5px] text-leise">
              Eingebaute Skills von Claude Code und Skills aus installierten Plugins erscheinen hier nicht und lassen sich so nicht schalten. Änderungen gelten für neue Sitzungen.
            </p>
          </div>
          <DetailBereich className="min-w-0 xl:sticky xl:top-16 xl:self-start">
            {offen
              ? <Detail key={offen.pfad} s={offen} zustand={zustandVon(offen)} gekoppelt={gekoppelt.has(offen.name)} beschaeftigt={offen.name in wunsch || sammel}
                  onZustand={(z) => void setze([offen.name], z)} />
              : <Paneel><Leer>Kein Skill passt zu dieser Auswahl.</Leer></Paneel>}
          </DetailBereich>
        </div>
      )}

      {wirksam.length > 0 && (
        <>
          {LEISTE_PLATZ}
          <Aktionsleiste label="Auswahl bearbeiten">
            <span className="zahl text-[14px] text-text">{new Set(wirksam.map((s) => s.name)).size} ausgewählt</span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] text-leise">Stellen auf</span>
              {OPTIONEN.map((o) => (
                <Knopf key={o.wert} klein art={o.wert === "on" ? "haupt" : "rand"} aria-busy={sammel || undefined} title={o.titel}
                  onClick={() => void sammelSetzen(o.wert)}>{o.wort}</Knopf>
              ))}
            </div>
            <Knopf klein art="leise" onClick={() => setGewaehlt(new Set())}>Auswahl aufheben</Knopf>
          </Aktionsleiste>
        </>
      )}
    </>
  );
}

// ---------- Liste ----------

function Abschnitt({ titel, id, liste, leer, schluessel, offen, gewaehlt, gekoppelt, zustandVon, onOeffnen, onWahl, onAlle }: {
  titel: string; id: string; liste: Eintrag[]; leer: string; schluessel: string; offen: string | null; gewaehlt: Set<string>; gekoppelt: Set<string>;
  zustandVon: (s: Eintrag) => Zustand; onOeffnen: (pfad: string) => void; onWahl: (name: string) => void; onAlle: () => void;
}) {
  const blatt = useSeiten(liste, JE_SEITE, schluessel);
  const waehlbar = liste.filter((s) => !s.lokalGesperrt);
  const alleDrin = waehlbar.length > 0 && waehlbar.every((s) => gewaehlt.has(s.name));
  return (
    <Paneel titel={<>{titel}<span className="zahl ml-2 text-[13px] font-normal text-leise">{liste.length}</span></>} id={id} innen="px-2 pt-2 pb-3"
      rechts={waehlbar.length > 0 && (
        <button type="button" onClick={onAlle} className="hover:text-text" title={blatt.seiten > 1 ? "Wählt die Skills aller Seiten dieses Abschnitts" : undefined}>
          {alleDrin ? "Auswahl aufheben" : `Alle ${waehlbar.length} auswählen`}
        </button>
      )}>
      {liste.length === 0 ? <Leer>{leer}</Leer> : (
        <ul>
          {blatt.eintraege.map((s) => {
            const an = s.pfad === offen;
            const z = zustandVon(s);
            return (
              <li key={s.pfad} className={`flex items-center gap-1 rounded-[12px] border transition-colors ${an ? "border-glut/40 bg-glut/[0.06]" : "border-transparent hover:bg-white/[0.03]"}`}>
                <label className="grid h-11 w-9 shrink-0 cursor-pointer place-items-center">
                  <input type="checkbox" checked={gewaehlt.has(s.name) && !s.lokalGesperrt} disabled={s.lokalGesperrt} onChange={() => onWahl(s.name)} aria-label={`Skill auswählen: ${s.name}`}
                    className="h-[17px] w-[17px] cursor-pointer accent-[var(--color-glut)] disabled:cursor-not-allowed disabled:opacity-40" />
                </label>
                <button type="button" onClick={() => { onOeffnen(s.pfad); zumDetail(); }} aria-pressed={an} title={s.beschreibung || undefined}
                  className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_5.5rem] handy:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-2 pr-3 text-left">
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[14px] font-medium text-text">{s.name}</span>
                      {s.lokalGesperrt && <Lock size={12} className="shrink-0 text-warn" aria-label="in settings.local.json festgelegt" />}
                      {gekoppelt.has(s.name) && <span className="shrink-0 text-[11.5px] text-warn">doppelt</span>}
                    </span>
                    <span className="block truncate text-[12.5px] text-leise">{s.beschreibung || "Keine Beschreibung"}</span>
                  </span>
                  <span className="zahl text-right text-[12.5px] text-leise">{zahl(z === "off" || z === "user-invocable-only" ? 0 : s.tokensVoll)}</span>
                  <span className="inline-flex items-center justify-end gap-1.5 text-[12.5px] whitespace-nowrap" style={{ color: ZUSTAND_FARBE[z] }}>
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: ZUSTAND_FARBE[z] }} aria-hidden />{ZUSTAND_WORT[z]}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Seiten s={blatt} label={`Seiten: ${titel}`} className="mt-2 px-3" />
    </Paneel>
  );
}

// ---------- Detail ----------

type Reiter = "anleitung" | "dateien";

function Detail({ s, zustand, gekoppelt, beschaeftigt, onZustand }: {
  s: Eintrag; zustand: Zustand; gekoppelt: boolean; beschaeftigt: boolean; onZustand: (z: Setzbar) => void;
}) {
  const [inhalt, setInhalt] = useState<SkillInhalt | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<Reiter>("anleitung");
  const [datei, setDatei] = useState<string | null>(null);
  const hinweis = `sperre-${s.pfad.replace(/\W+/g, "-")}`;

  // Das Bauteil wird je Skill neu angelegt (key), ein Wechsel braucht also kein Zurücksetzen; eine überholte Antwort verfällt
  useEffect(() => {
    let aktuell = true;
    api<SkillInhalt>(`/api/skills/inhalt?pfad=${encodeURIComponent(s.pfad)}`)
      .then((i) => { if (aktuell) setInhalt(i); })
      .catch((e: Error) => { if (aktuell) setFehler(e.message); });
    return () => { aktuell = false; };
  }, [s.pfad]);

  // SKILL.md steht schon unter Anleitung
  const weitere = inhalt?.dateien.filter((d) => d.rel !== "SKILL.md") ?? [];
  const felder = inhalt?.felder.filter(([k]) => k !== "name" && k !== "description") ?? [];

  return (
    <Paneel innen="p-0" className="xl:max-h-[calc(100vh-5.5rem)]">
      <div className="flex min-h-0 flex-col xl:max-h-[calc(100vh-5.5rem)]">
        <header className="border-b border-linie px-5 pt-5 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-1 text-[19px] leading-snug font-semibold text-text">{s.name}</h2>
            <Marke farbe={s.eigene ? "var(--color-glut)" : "var(--color-leise)"}>{s.eigene ? "eigener Skill" : "aus claude.ai"}</Marke>
            {gekoppelt && <Marke farbe="var(--color-warn)">gleicher Name, wird gemeinsam geschaltet</Marke>}
            {zustand === "name-only" && <Marke farbe="var(--color-warn)">Nur Name</Marke>}
          </div>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#c9d2ee]">{s.beschreibung || <span className="text-still">Keine Beschreibung.</span>}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Segment<Setzbar> label={`Zustand von ${s.name}`} optionen={OPTIONEN} wert={zustand === "name-only" ? null : zustand}
              gesperrt={s.lokalGesperrt} beschaeftigt={beschaeftigt} beschreibung={s.lokalGesperrt ? hinweis : undefined} onWahl={onZustand} />
            <span className="zahl text-[13px] text-leise" title="Tokens je Sitzung für Name und Beschreibung">
              <span className="text-text">{zahl(s.tokensVoll)}</span> Tokens angeschaltet{s.tokensJetzt !== s.tokensVoll && <>, jetzt <span className="text-text">{zahl(s.tokensJetzt)}</span></>}
            </span>
          </div>
          {s.lokalGesperrt && (
            <p id={hinweis} className="mt-2 flex items-center gap-1.5 text-[12.5px] text-warn"><Lock size={12} aria-hidden />In settings.local.json festgelegt, dort ändern</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 truncate font-mono text-[12px] text-still" title={s.pfad}>{kurzpfad(s.pfad)}</span>
            {s.eigene && (
              <button type="button" onClick={() => gehe("dateien", { pfad: s.pfad })} className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] text-glut hover:underline">
                <FilePen size={13} aria-hidden />In der Datei-Zentrale bearbeiten
              </button>
            )}
          </div>
        </header>

        <div className="flex gap-1 border-b border-linie px-3 pt-2" role="tablist" aria-label={`Inhalt von ${s.name}`}>
          {([["anleitung", "Anleitung"], ["dateien", `Dateien${inhalt ? ` ${weitere.length}` : ""}`]] as [Reiter, string][]).map(([id, wort]) => (
            <button key={id} type="button" role="tab" id={`skill-reiter-${id}`} aria-controls="skill-feld" aria-selected={reiter === id} onClick={() => { setReiter(id); setDatei(null); }}
              className={`-mb-px rounded-t-[10px] border-b-2 px-3.5 py-2 text-[13.5px] transition-colors ${reiter === id ? "border-glut text-text" : "border-transparent text-leise hover:text-text"}`}>
              {wort}
            </button>
          ))}
        </div>

        <div className="min-h-48 flex-1 overflow-y-auto" role="tabpanel" id="skill-feld" aria-labelledby={`skill-reiter-${reiter}`}>
          {fehler ? <Leer>Der Skill ließ sich nicht laden: {fehler}</Leer>
            : !inhalt ? <Leer>Lade den Skill</Leer>
            : reiter === "anleitung" ? (
              <div className="px-5 py-5">
                {felder.length > 0 && (
                  <dl className="mb-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1 rounded-[12px] border border-linie bg-black/15 px-4 py-3 text-[13px]">
                    {felder.map(([k, v]) => (
                      <div key={k} className="contents"><dt className="text-leise">{k}</dt><dd className="break-words text-text">{v}</dd></div>
                    ))}
                  </dl>
                )}
                {inhalt.text.trim() ? <Prosa text={inhalt.text} /> : <p className="text-[13.5px] text-leise">SKILL.md enthält außer dem Frontmatter keinen Text.</p>}
              </div>
            ) : datei ? (
              <DateiAnsicht pfad={s.pfad} rel={datei} zurueck={() => setDatei(null)} />
            ) : (
              <DateiListe dateien={weitere} abgeschnitten={inhalt.abgeschnitten} oeffne={setDatei} />
            )}
        </div>
      </div>
    </Paneel>
  );
}

function DateiListe({ dateien, abgeschnitten, oeffne }: { dateien: SkillInhalt["dateien"]; abgeschnitten: boolean; oeffne: (rel: string) => void }) {
  const blatt = useSeiten(dateien, JE_SEITE);
  if (dateien.length === 0) return <Leer>Der Skill besteht nur aus SKILL.md.</Leer>;
  return (
    <div className="px-2 py-2">
      <ul>
        {blatt.eintraege.map((d) => {
          const i = d.rel.lastIndexOf("/");
          return (
            <li key={d.rel}>
              <button type="button" onClick={() => oeffne(d.rel)}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-white/[0.04]">
                <FileText size={14} className="shrink-0 text-still" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={d.rel}>
                  {i >= 0 && <span className="text-leise">{d.rel.slice(0, i + 1)}</span>}<span className="text-text">{d.rel.slice(i + 1)}</span>
                </span>
                <span className="zahl shrink-0 text-[12px] text-leise">{groesse(d.groesse)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Seiten s={blatt} label="Seiten der Dateien" className="mt-2 px-3 pb-1" />
      {abgeschnitten && <p className="px-3 pt-2 pb-1 text-[12.5px] text-warn">Der Ordner enthält mehr Dateien, gezeigt werden nur die ersten 300.</p>}
    </div>
  );
}

function DateiAnsicht({ pfad, rel, zurueck }: { pfad: string; rel: string; zurueck: () => void }) {
  const [d, setD] = useState<SkillDatei | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aktuell = true;
    setD(null); setFehler(null);
    api<SkillDatei>(`/api/skills/datei?pfad=${encodeURIComponent(pfad)}&datei=${encodeURIComponent(rel)}`)
      .then((x) => { if (aktuell) setD(x); })
      .catch((e: Error) => { if (aktuell) setFehler(e.message); });
    return () => { aktuell = false; };
  }, [pfad, rel]);
  return (
    <div className="px-5 py-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Knopf klein art="leise" onClick={zurueck}><ArrowLeft size={14} aria-hidden />Alle Dateien</Knopf>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-text" title={rel}>{rel}</span>
        {d && <span className="zahl text-[12px] text-leise">{groesse(d.groesse)}</span>}
      </div>
      {fehler ? <Leer>Die Datei ließ sich nicht laden: {fehler}</Leer>
        : !d ? <Leer>Lade die Datei</Leer>
        : d.grund === "binaer" ? <Leer>Das ist keine Textdatei, HQ zeigt sie nicht an.</Leer>
        : d.grund === "zu-gross" ? <Leer>Die Datei ist größer als 200 KB, HQ zeigt sie nicht an.</Leer>
        : /\.(md|markdown)$/i.test(rel) ? <Prosa text={d.text ?? ""} />
        : <pre className="overflow-x-auto rounded-[12px] border border-linie bg-[#0c1222] px-4 py-3 font-mono text-[12.5px] leading-relaxed whitespace-pre text-[#cfd8f3]">{d.text}</pre>}
    </div>
  );
}
