// Hilfen für den Chat: Markdown sicher rendern, Zeilen-Diff, Ziel eines Werkzeugs, Zahlen.
import { marked } from "marked";
import DOMPurify from "dompurify";

// Eigene Instanz, damit die Haken nicht auf andere Markdown-Ansichten im HQ wirken
const reiniger = DOMPurify(window);
const ERLAUBT = /^(https?:|mailto:)/i;

function linkRegeln(a: Element) {
  const href = a.getAttribute("href") ?? "";
  if (!ERLAUBT.test(href.trim())) { a.removeAttribute("href"); return; }
  a.setAttribute("target", "_blank");
  a.setAttribute("rel", "noopener noreferrer");
}

// Bilder laden fremde Adressen ohne Rückfrage nach. Sie werden noch im inerten Dokument von DOMPurify
// zu einem Link „Bild: …“, bevor irgendetwas im echten Dokument landet.
reiniger.addHook("uponSanitizeElement", (k, d) => {
  if (d.tagName !== "img" || !k.parentNode) return;
  const el = k as Element;
  const src = (el.getAttribute("src") ?? "").trim();
  const a = el.ownerDocument.createElement("a");
  a.textContent = `Bild: ${el.getAttribute("alt")?.trim() || src || "ohne Adresse"}`;
  if (src) a.setAttribute("href", src);
  linkRegeln(a);
  k.parentNode.replaceChild(a, k);
});
reiniger.addHook("afterSanitizeAttributes", (k) => { if (k.tagName === "A") linkRegeln(k); });

// Alles, was von sich aus etwas nachladen oder einbetten kann, fliegt raus
const VERBOTEN = {
  FORBID_TAGS: ["img", "picture", "source", "video", "audio", "track", "iframe", "frame", "object", "embed", "svg", "math",
    "style", "link", "meta", "base", "form", "input", "button", "image"],
  FORBID_ATTR: ["style", "src", "srcset", "poster", "background", "action", "formaction", "xlink:href", "ping"],
};

export function markdown(text: string): string {
  // breaks: einzelne Zeilenumbrüche aus Claudes Antworten bleiben Zeilenumbrüche
  const html = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
  return reiniger.sanitize(html, VERBOTEN);
}

// Zeilen-Diff über die längste gemeinsame Teilfolge; gleiche Anfangs- und Endzeilen werden vorher abgeschnitten.
export type DiffZeile = { art: "gleich" | "weg" | "neu"; text: string };
export function zeilenDiff(alt: string, neu: string): DiffZeile[] {
  const a = alt.split("\n"), b = neu.split("\n");
  let vorn = 0;
  while (vorn < a.length && vorn < b.length && a[vorn] === b[vorn]) vorn++;
  let hinten = 0;
  while (hinten < a.length - vorn && hinten < b.length - vorn && a[a.length - 1 - hinten] === b[b.length - 1 - hinten]) hinten++;
  const am = a.slice(vorn, a.length - hinten), bm = b.slice(vorn, b.length - hinten);
  const mitte: DiffZeile[] = [];
  if (am.length * bm.length > 250_000) {
    // Zu groß für die Tabelle: alles Alte weg, alles Neue dazu
    for (const t of am) mitte.push({ art: "weg", text: t });
    for (const t of bm) mitte.push({ art: "neu", text: t });
  } else {
    const n = am.length, m = bm.length;
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      t[i]![j] = am[i] === bm[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && am[i] === bm[j]) { mitte.push({ art: "gleich", text: am[i]! }); i++; j++; }
      // Bei Gleichstand zuerst das Alte weg, dann das Neue: liest sich wie ein gewohnter Diff
      else if (i < n && (j >= m || t[i + 1]![j]! >= t[i]![j + 1]!)) { mitte.push({ art: "weg", text: am[i]! }); i++; }
      else { mitte.push({ art: "neu", text: bm[j]! }); j++; }
    }
  }
  // Höchstens zwei Zeilen Zusammenhang davor und danach
  const davor = a.slice(Math.max(0, vorn - 2), vorn).map((text) => ({ art: "gleich" as const, text }));
  const danach = a.slice(a.length - hinten, a.length - hinten + 2).map((text) => ({ art: "gleich" as const, text }));
  return [...davor, ...mitte, ...danach];
}

export const dateiName = (pfad: string) => pfad.split(/[\\/]/).filter(Boolean).at(-1) ?? pfad;

const s = (v: unknown) => (typeof v === "string" ? v : "");

/** Das Wichtigste an einem Werkzeug-Aufruf, in einer Zeile. titel ist der volle Wert für den Tooltip. */
export function werkzeugZiel(name: string, eingabe: Record<string, unknown> | null): { text: string; titel?: string; mono: boolean } {
  if (!eingabe) return { text: "", mono: false };
  const pfad = s(eingabe.file_path) || s(eingabe.notebook_path) || s(eingabe.path);
  if (["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"].includes(name) && pfad) return { text: dateiName(pfad), titel: pfad, mono: true };
  if (name === "Bash" || name === "PowerShell") return { text: s(eingabe.command), titel: s(eingabe.description) || s(eingabe.command), mono: true };
  if (name === "Grep" || name === "Glob") {
    const wo = pfad ? ` in ${dateiName(pfad)}` : "";
    return { text: `${s(eingabe.pattern)}${wo}`, titel: pfad || undefined, mono: true };
  }
  if (name === "Agent" || name === "Task") return { text: s(eingabe.description), titel: s(eingabe.prompt).slice(0, 600) || undefined, mono: false };
  if (name === "WebFetch") return { text: s(eingabe.url), mono: true };
  if (name === "WebSearch") return { text: s(eingabe.query), mono: false };
  if (name === "Skill") return { text: s(eingabe.skill), mono: true };
  if (name === "TodoWrite" && Array.isArray(eingabe.todos)) return { text: `${eingabe.todos.length} Aufgaben`, mono: false };
  // Sonst: die ersten Werte kompakt
  const teile = Object.entries(eingabe).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  const text = teile.join(", ");
  return { text: text.length > 160 ? `${text.slice(0, 160)}…` : text, titel: text.length > 160 ? JSON.stringify(eingabe, null, 2).slice(0, 1500) : undefined, mono: true };
}

const ganz = new Intl.NumberFormat("de-DE");
const eineStelle = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
export const tokens = (n: number) => (n >= 10_000 ? `${eineStelle.format(n / 1000)} Tsd.` : ganz.format(n));
export function laufDauer(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  const sek = ms / 1000;
  if (sek < 60) return `${eineStelle.format(sek)} s`;
  const min = Math.floor(sek / 60);
  return `${min} min ${Math.round(sek - min * 60)} s`;
}
