// Titel einer Sitzung, an einer Stelle für Live-Liste und Sitzungsverlauf.
// Rangfolge: HQ-Tab, Name im Register, custom-title, ai-title, erster Prompt.
import path from "node:path";

export interface TitelQuellen {
  tab?: string | null;
  register?: string | null;
  custom?: string | null;
  ai?: string | null;
  prompt?: string | null;
}

export function waehleTitel(q: TitelQuellen): string | null {
  for (const t of [q.tab, q.register, q.custom, q.ai]) if (t?.trim()) return t.trim();
  const p = q.prompt?.trim().replace(/\s+/g, " ");
  return p ? p.slice(0, 80) : null;
}

// terminal.ts hält die Tabs und meldet sich hier an; so braucht stand.ts keinen Import von terminal.ts (node-pty).
interface Tab { sitzung: string | null; titel: string; ordner: string; titelAuto?: boolean }
let tabs: () => Iterable<Tab> = () => [];
export const tabQuelle = (f: () => Iterable<Tab>) => { tabs = f; };

// Titel der HQ-Tabs je Sitzungs-ID. Platzhalter zählen nicht: "Neuer Chat" (titelAuto) und der Ordnername, den Tabs ohne eigenen Namen tragen.
export function tabTitelJeSitzung(): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of tabs()) {
    if (!t.sitzung || t.titelAuto || !t.titel.trim() || t.titel === path.basename(t.ordner)) continue;
    m.set(t.sitzung, t.titel);
  }
  return m;
}
