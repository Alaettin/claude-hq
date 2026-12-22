// Markdown als gesetzter Text (Datei-Zentrale, Skill-Bibliothek). Fremde Inhalte: nichts lädt von selbst nach,
// Links öffnen nur http(s) in einem neuen Tab, lokale .md-Links springen in die Datei-Zentrale.
import { useMemo, type MouseEvent } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { gehe } from "../navigation.ts";

// Bilder und Einbettungen würden beim Anzeigen sofort fremde Adressen abrufen
const SAEUBERN = { FORBID_TAGS: ["img", "picture", "source", "video", "audio", "iframe", "object", "embed", "style", "link", "form", "input", "button", "svg", "math"], FORBID_ATTR: ["style", "srcset", "src", "background", "poster"] };

function markdownHtml(text: string): string {
  const koerper = text.replace(/\[\[([^\]\n]+)\]\]/g, '<span class="verweis">$1</span>');
  return DOMPurify.sanitize(marked.parse(koerper, { async: false, gfm: true }) as string, SAEUBERN);
}

/** memoryLinks: lokale Links wie [x](name.md) springen zur gleichnamigen Memory-Datei (nur dort sinnvoll, wo der Text aus dem Memory stammt). */
export function Prosa({ text, className = "", memoryLinks = false }: { text: string; className?: string; memoryLinks?: boolean }) {
  const html = useMemo(() => markdownHtml(text), [text]);
  const klick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href) return;
    if (memoryLinks && /^[\w-]+\.md$/.test(href)) { e.preventDefault(); gehe("dateien", { pfad: `memory:${href}` }); return; }
    if (!/^https?:/.test(href)) { e.preventDefault(); return; }
    a!.setAttribute("target", "_blank");
    a!.setAttribute("rel", "noreferrer");
  };
  return <div className={`prosa ${className}`} onClick={klick} dangerouslySetInnerHTML={{ __html: html }} />;
}
