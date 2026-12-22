// Handy-Ansicht: ein Umschaltpunkt für alles. Dieselbe Bedingung steht als Variante „handy:“ in styles.css.
import { useSyncExternalStore } from "react";

/** Schmales Fenster oder Handy im Querformat (flach und mit dem Finger bedient) */
export const HANDY = "(max-width: 767px), ((max-height: 500px) and (pointer: coarse))";
const abfrage = () => window.matchMedia(HANDY);

export const istHandy = () => abfrage().matches;
export const useHandy = () => useSyncExternalStore((f) => {
  const m = abfrage();
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
}, istHandy);

/** Ab diesem Verlust an Höhe gilt die Bildschirmtastatur als offen (die Adressleiste nimmt höchstens rund 60 px) */
export const TASTATUR_PX = 140;

/**
 * Hält die sichtbare Höhe als --hoehe und die offene Bildschirmtastatur als data-tastatur am <html> fest.
 * Je nach Browser verkleinert die Tastatur das Fenster oder legt sich nur darüber: visualViewport stimmt in beiden Fällen.
 * Der Vergleichswert ist die größte Höhe bei gleicher Breite, damit Drehen nicht als Tastatur zählt.
 */
export function hoeheVerfolgen() {
  const vv = window.visualViewport;
  if (!vv) return;
  const wurzel = document.documentElement;
  let breite = 0, groesste = 0;
  const messen = () => {
    // Hineinzoomen verkleinert den Ausschnitt ebenfalls, die Skala rechnet es heraus
    const hoehe = Math.round(vv.height * vv.scale);
    if (window.innerWidth !== breite) { breite = window.innerWidth; groesste = 0; }
    groesste = Math.max(groesste, hoehe);
    wurzel.style.setProperty("--hoehe", `${hoehe}px`);
    wurzel.toggleAttribute("data-tastatur", istHandy() && groesste - hoehe > TASTATUR_PX);
  };
  messen();
  vv.addEventListener("resize", messen);
  window.addEventListener("resize", messen);
}
