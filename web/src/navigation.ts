// Hash-Navigation: #/dateien?pfad=… bleibt beim Neuladen erhalten und lässt sich verlinken.
import { useSyncExternalStore } from "react";

export const ANSICHTEN = ["zentrale", "sitzungen", "terminals", "projekte", "team", "skills", "dienste", "dateien", "archiv", "optimieren", "einstellungen"] as const;
export type Ansicht = (typeof ANSICHTEN)[number];

function lese() {
  const [weg, suche = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const ansicht = (ANSICHTEN as readonly string[]).includes(weg) ? (weg as Ansicht) : "zentrale";
  return { ansicht, param: new URLSearchParams(suche) };
}

let stand = lese();
let schluessel = location.hash;
const abonnieren = (f: () => void) => {
  const h = () => f();
  window.addEventListener("hashchange", h);
  return () => window.removeEventListener("hashchange", h);
};
const holen = () => {
  if (location.hash !== schluessel) { schluessel = location.hash; stand = lese(); }
  return stand;
};

export const useOrt = () => useSyncExternalStore(abonnieren, holen);

export function gehe(ansicht: Ansicht, param: Record<string, string> = {}) {
  const q = new URLSearchParams(param).toString();
  location.hash = `/${ansicht}${q ? `?${q}` : ""}`;
}
