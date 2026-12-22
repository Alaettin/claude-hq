const ganz = new Intl.NumberFormat("de-DE");
const eineStelle = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

export const zahl = (n: number) => ganz.format(n);

// 24.039.550 → "24,0 Mio."; 9.414 → "9.414"
export function kurz(n: number) {
  if (n >= 1e9) return `${eineStelle.format(n / 1e9)} Mrd.`;
  if (n >= 1e6) return `${eineStelle.format(n / 1e6)} Mio.`;
  if (n >= 1e5) return `${ganz.format(Math.round(n / 1e3))} Tsd.`;
  return ganz.format(n);
}

export function groesse(bytes: number) {
  if (bytes >= 1e6) return `${eineStelle.format(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${eineStelle.format(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

const relativ = new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" });
export function vor(ms: number, jetzt = Date.now()) {
  const s = Math.round((ms - jetzt) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "gerade eben";
  if (a < 3600) return relativ.format(Math.round(s / 60), "minute");
  if (a < 86400) return relativ.format(Math.round(s / 3600), "hour");
  if (a < 86400 * 30) return relativ.format(Math.round(s / 86400), "day");
  if (a < 86400 * 365) return relativ.format(Math.round(s / (86400 * 30)), "month");
  return relativ.format(Math.round(s / (86400 * 365)), "year");
}

const datumZeit = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const datumLang = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "long" });
const uhr = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
export const zeitpunkt = (ms: number) => datumZeit.format(ms);
export const tagLang = (iso: string) => datumLang.format(new Date(`${iso}T12:00:00`));
export const uhrzeit = (ms: number) => uhr.format(ms);

export function dauer(ms: number) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min`;
}

// Ordner aus den Einstellungen, nach denen Pfade gekürzt werden; die Datenschicht setzt sie mit jedem Stand
let anzeige: { home: string; arbeit: string } | null = null;
export function setzeAnzeigePfade(p: { home: string; arbeit: string } | null) { anzeige = p; }

const beginntMit = (p: string, ordner: string) => {
  const o = ordner.replace(/[\\/]+$/, "");
  return p.length >= o.length && p.slice(0, o.length).toLowerCase() === o.toLowerCase() && (p.length === o.length || /[\\/]/.test(p[o.length]));
};
const letzterTeil = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;

// Pfad kürzen: unter dem Arbeitsordner "Arbeit\…", sonst unter dem Benutzerordner "~\…"
export function kurzpfad(p: string) {
  if (anzeige) {
    if (beginntMit(p, anzeige.arbeit)) return letzterTeil(anzeige.arbeit) + p.slice(anzeige.arbeit.replace(/[\\/]+$/, "").length);
    if (beginntMit(p, anzeige.home)) return "~" + p.slice(anzeige.home.replace(/[\\/]+$/, "").length);
    return p;
  }
  return p.replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~").replace(/^~\\OneDrive\\Desktop\\Arbeit/, "Arbeit");
}

// Transkriptordner von Claude Code (Pfad mit Bindestrichen statt Sonderzeichen) als Ordnername unter dem Arbeitsordner:
// c--Users-x-OneDrive-Desktop-Arbeit-Codex → Codex
export function transkriptOrdnerName(o: string) {
  if (anzeige) {
    const kopf = anzeige.arbeit.replace(/[\\/]+$/, "").replace(/[^A-Za-z0-9]/g, "-").toLowerCase() + "-";
    if (o.toLowerCase().startsWith(kopf)) return o.slice(kopf.length);
    const heim = anzeige.home.replace(/[\\/]+$/, "").replace(/[^A-Za-z0-9]/g, "-").toLowerCase();
    if (o.toLowerCase() === heim) return "Benutzerordner";
  }
  return o.replace(/^.*-Arbeit-/, "").replace(/^c--Users-[^-]+$/, "Benutzerordner");
}

// mcp__outline__update_document → "outline: update_document"
export function werkzeugName(n: string) {
  const m = /^mcp__(.+?)__(.+)$/.exec(n);
  return m ? `${m[1].replace(/^claude_ai_/, "")}: ${m[2]}` : n;
}

// Lesbarer Name einer Datei: Skills heißen nach dem Skill, Projektdateien mit Projekt davor
export function dateiName(d: { gruppe: string; name: string; projekt?: string | null }) {
  if (d.gruppe === "skills" || d.gruppe === "team") return d.projekt ?? d.name;
  if (d.gruppe === "projekte") return `${(d.projekt ?? "").replace(/^Claude\//, "")}/${d.name}`;
  return d.name;
}
