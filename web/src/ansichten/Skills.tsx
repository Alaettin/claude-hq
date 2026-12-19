// Skill-Bibliothek: jeden Skill auf An, Auf Abruf oder Aus stellen, einzeln oder mehrere auf einmal.
// Geschrieben wird über POST /api/skills/zustand in settings.json (skillOverrides); Änderungen gelten für neue Sitzungen.
import { useMemo, useState } from "react";
import { ChevronDown, Lock, Search } from "lucide-react";
import { api, standNeuLaden, useStand } from "../daten.ts";
import { Ansichtskopf, Chip, Knopf, Leer, Marke, vorschau } from "../design/bausteine.tsx";
import { Aktionsleiste, LEISTE_PLATZ } from "../design/aktionsleiste.tsx";
import { Segment, type SegmentOption } from "../design/segment.tsx";
import { zahl } from "../format.ts";

type Eintrag = ReturnType<typeof useStand>["skills"][number];
type Zustand = Eintrag["zustand"];
type Setzbar = "on" | "user-invocable-only" | "off";

const OPTIONEN: SegmentOption<Setzbar>[] = [
  { wert: "on", wort: "An", titel: "Claude nutzt den Skill von selbst" },
  { wert: "user-invocable-only", wort: "Auf Abruf", titel: "Kostet nichts, du startest ihn mit /name" },
  { wert: "off", wort: "Aus", titel: "Ganz weg" },
];
const KURZ: Record<Setzbar, string> = { on: "An", "user-invocable-only": "Auf Abruf", off: "Aus" };

type ZFilter = "alle" | "an" | "abruf" | "aus";
type Herkunft = "eigene" | "claude-ai";
const imFilter = (z: Zustand, f: ZFilter) => f === "alle" || (f === "an" ? z === "on" || z === "name-only" : f === "abruf" ? z === "user-invocable-only" : z === "off");

export function Skills() {
  const stand = useStand();
  const [suche, setSuche] = useState("");
  const [zfilter, setZfilter] = useState<ZFilter>("alle");
  const [herkunft, setHerkunft] = useState<Herkunft | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  // Wünsche, die der Server noch nicht bestätigt hat; sie überdecken nur die Anzeige und fallen nach dem Neuladen weg
  const [wunsch, setWunsch] = useState<Record<string, Setzbar>>({});
  const [sammel, setSammel] = useState(false);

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
    imFilter(zustandVon(s), zfilter)
    && (!herkunft || (herkunft === "eigene") === s.eigene)
    && (!q || s.name.toLowerCase().includes(q) || s.beschreibung.toLowerCase().includes(q)));
  // Wirksame Auswahl: nur Skills, die es noch gibt, sichtbar sind und sich schalten lassen
  const wirksam = sichtbar.filter((s) => gewaehlt.has(s.name) && !s.lokalGesperrt);
  const waehlbar = sichtbar.filter((s) => !s.lokalGesperrt);
  const alleGewaehlt = waehlbar.length > 0 && waehlbar.every((s) => gewaehlt.has(s.name));

  const umschalten = (name: string) => setGewaehlt((alt) => { const neu = new Set(alt); if (!neu.delete(name)) neu.add(name); return neu; });
  const alleUmschalten = () => setGewaehlt((alt) => {
    const neu = new Set(alt);
    for (const s of waehlbar) { if (alleGewaehlt) neu.delete(s.name); else neu.add(s.name); }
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

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex h-9 w-full items-center gap-2 rounded-full border border-linie bg-black/15 px-3.5 focus-within:border-glut/50 sm:w-80">
          <Search size={15} className="text-leise" aria-hidden />
          <input value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Name oder Beschreibung suchen" aria-label="Skills durchsuchen" autoComplete="off"
            className="feld h-full min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none focus-visible:outline-none placeholder:text-still" />
        </label>
        <span className="mx-1 h-5 w-px bg-linie" aria-hidden />
        {zfilterChips.map(({ w, wort }) => (
          <Chip key={w} aktiv={zfilter === w} onClick={() => setZfilter(w)}>{wort}<span className="zahl text-leise">{zaehler[w]}</span></Chip>
        ))}
        <span className="mx-1 h-5 w-px bg-linie" aria-hidden />
        <Chip aktiv={herkunft === "eigene"} onClick={() => setHerkunft(herkunft === "eigene" ? null : "eigene")}>Eigene<span className="zahl text-leise">{skills.filter((s) => s.eigene).length}</span></Chip>
        <Chip aktiv={herkunft === "claude-ai"} onClick={() => setHerkunft(herkunft === "claude-ai" ? null : "claude-ai")}>Aus claude.ai<span className="zahl text-leise">{skills.filter((s) => !s.eigene).length}</span></Chip>
      </div>

      <div className="mb-3 flex min-h-8 flex-wrap items-center gap-3 text-[13px] text-leise">
        <span>{sichtbar.length === skills.length ? `${skills.length} Skills` : `${sichtbar.length} von ${skills.length} Skills`}</span>
        {waehlbar.length > 0 && (
          <Knopf klein art="leise" onClick={alleUmschalten}>{alleGewaehlt ? "Auswahl aufheben" : "Alle sichtbaren auswählen"}</Knopf>
        )}
      </div>

      {sichtbar.length === 0 ? (
        <div className="glas"><Leer>{skills.length === 0 ? "Es sind keine Skills installiert." : "Kein Skill passt zu dieser Auswahl."}</Leer></div>
      ) : (
        <ul className="grid gap-2">
          {sichtbar.map((s) => (
            <Zeile key={s.pfad} s={s} zustand={zustandVon(s)} gekoppelt={gekoppelt.has(s.name)} gewaehlt={gewaehlt.has(s.name) && !s.lokalGesperrt} beschaeftigt={s.name in wunsch || sammel}
              onWahl={() => umschalten(s.name)} onZustand={(z) => void setze([s.name], z)} />
          ))}
        </ul>
      )}

      <p className="mt-6 max-w-[80ch] text-[12.5px] text-leise">
        Eingebaute Skills von Claude Code und Skills aus installierten Plugins erscheinen hier nicht und lassen sich so nicht schalten. Änderungen gelten für neue Sitzungen.
      </p>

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

function Zeile({ s, zustand, gekoppelt, gewaehlt, beschaeftigt, onWahl, onZustand }: {
  s: Eintrag; zustand: Zustand; gekoppelt: boolean; gewaehlt: boolean; beschaeftigt: boolean; onWahl: () => void; onZustand: (z: Setzbar) => void;
}) {
  const [ganz, setGanz] = useState(false);
  const lang = s.beschreibung.length > 160;
  const hinweis = `sperre-${s.pfad.replace(/\W+/g, "-")}`;
  return (
    <li className="glas flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[14px]! px-4 py-3" style={gewaehlt ? { borderColor: "rgb(94 230 255 / 0.35)" } : undefined}>
      <label className="grid h-8 w-6 shrink-0 cursor-pointer place-items-center">
        <input type="checkbox" checked={gewaehlt} disabled={s.lokalGesperrt} onChange={onWahl} aria-label={`Skill auswählen: ${s.name}`}
          className="h-[18px] w-[18px] cursor-pointer accent-[var(--color-glut)] disabled:cursor-not-allowed disabled:opacity-40" />
      </label>
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[14.5px] font-medium text-text" title={s.pfad}>{s.name}</span>
          <Marke farbe={s.eigene ? "var(--color-glut)" : "var(--color-leise)"}>{s.eigene ? "eigener Skill" : "aus claude.ai"}</Marke>
          {gekoppelt && <Marke farbe="var(--color-warn)">gleicher Name, wird gemeinsam geschaltet</Marke>}
          {zustand === "name-only" && <Marke farbe="var(--color-warn)">Nur Name</Marke>}
        </div>
        {s.beschreibung ? (
          lang ? (
            <button type="button" onClick={() => setGanz(!ganz)} aria-expanded={ganz} title={ganz ? "Kürzen" : "Ganz zeigen"}
              className="mt-1 flex w-full items-start gap-1.5 text-left text-[13px] leading-relaxed text-leise hover:text-text">
              <span className={ganz ? "" : "line-clamp-2"}>{s.beschreibung}</span>
              <ChevronDown size={14} className={`mt-[3px] shrink-0 transition-transform ${ganz ? "rotate-180" : ""}`} aria-hidden />
            </button>
          ) : <p className="mt-1 text-[13px] leading-relaxed text-leise">{s.beschreibung}</p>
        ) : <p className="mt-1 text-[13px] text-still">Keine Beschreibung.</p>}
        {s.lokalGesperrt && (
          <p id={hinweis} className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-warn"><Lock size={12} aria-hidden />In settings.local.json festgelegt, dort ändern</p>
        )}
      </div>
      <div className="zahl w-28 shrink-0 text-right text-[13px] text-leise" title="Tokens je Sitzung">
        <div className="text-text">{zahl(s.tokensVoll)} Tokens</div>
        {s.tokensJetzt !== s.tokensVoll && <div>jetzt {zahl(s.tokensJetzt)}</div>}
      </div>
      <Segment<Setzbar> label={`Zustand von ${s.name}`} optionen={OPTIONEN} wert={zustand === "name-only" ? null : zustand}
        gesperrt={s.lokalGesperrt} beschaeftigt={beschaeftigt} beschreibung={s.lokalGesperrt ? hinweis : undefined} onWahl={onZustand} />
    </li>
  );
}
