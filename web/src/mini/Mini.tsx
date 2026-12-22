// Mini-Fenster wie das Bild-im-Bild eines Streams: Der Stand wird in ein Canvas gezeichnet, als Video-Strom in ein
// stummes <video> geleitet und das ins Bild-im-Bild geschickt. So gibt es keinen Rahmen und keine Adressleiste,
// nur die Anzeige; das Schließen-X blendet Chrome beim Darüberfahren selbst ein.
import { useSyncExternalStore } from "react";
import { PictureInPicture2 } from "lucide-react";
import { aktuellerStand } from "../daten.ts";
import { ZUSTAND_FARBE, zustandGruppe, zustandWort } from "../design/zustand.tsx";
import { werkzeugName } from "../format.ts";
import { laufzeit, miniKopf, miniSignatur, miniZeilen, sichtbar, type LiveEintrag } from "./mini-daten.ts";

const BREITE = 720;
const HOEHE = 240;
const SKALA = 2;
const KOPF = 44;
const ZEILE = 64;
const MAX_ZEILEN = 3;
const RAND = 18;
/** Takt aus einem Worker: Timer und requestAnimationFrame stehen im Hintergrund-Tab (fast) still, Worker-Nachrichten nicht.
 *  Einmal je Sekunde reicht, gezeichnet wird ohnehin nur, wenn sich etwas Sichtbares geändert hat. */
const TAKT_MS = 1000;

interface Lauf { video: HTMLVideoElement; ende: () => void }
let lauf: Lauf | null = null;
const hoerer = new Set<() => void>();
const melden = () => { for (const h of hoerer) h(); };
const useOffen = () => useSyncExternalStore((h) => { hoerer.add(h); return () => hoerer.delete(h); }, () => lauf !== null);
const moeglich = () => typeof document !== "undefined" && document.pictureInPictureEnabled === true;

function farben() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string, rueckfall: string) => css.getPropertyValue(n).trim() || rueckfall;
  return {
    grund: v("--color-tiefsee", "#0a0f1e"), linie: "rgba(140,160,220,0.16)", text: v("--color-text", "#e6ecff"),
    leise: v("--color-leise", "#8a96b8"), still: v("--color-still", "#5d6889"), glut: v("--color-glut", "#5ee6ff"),
    zustand: (f: string) => (f.startsWith("var(") ? v(f.slice(4, -1), "#5ee6ff") : f),
  };
}

/** Text auf die Breite kürzen und mit … abschließen */
function passend(ctx: CanvasRenderingContext2D, t: string, breite: number) {
  if (ctx.measureText(t).width <= breite) return t;
  let lo = 0, hi = t.length;
  while (lo < hi) {
    const mitte = (lo + hi + 1) >> 1;
    if (ctx.measureText(t.slice(0, mitte) + "…").width <= breite) lo = mitte; else hi = mitte - 1;
  }
  return t.slice(0, lo).trimEnd() + "…";
}

/** Ruhiger Punkt ohne Animation (jede Bewegung kostet ein neues Bild); wer auf dich wartet, bekommt einen Ring */
function punkt(ctx: CanvasRenderingContext2D, x: number, y: number, farbe: string, ring: boolean) {
  ctx.fillStyle = farbe;
  if (ring) {
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
}

const SANS = '"IBM Plex Sans", sans-serif';

function zeichnen(ctx: CanvasRenderingContext2D, zeilen: ReturnType<typeof miniZeilen>, jetzt: number) {
  const f = farben();
  ctx.setTransform(SKALA, 0, 0, SKALA, 0, 0);
  ctx.fillStyle = f.grund;
  ctx.fillRect(0, 0, BREITE, HOEHE);
  ctx.textBaseline = "middle";

  const { zeigen, mehr } = sichtbar(zeilen, MAX_ZEILEN);

  // Kopf: Marke links, Zusammenfassung daneben
  ctx.font = `500 15px "Unbounded Variable", ${SANS}`;
  ctx.fillStyle = f.glut;
  ctx.fillText("Claude HQ", RAND, KOPF / 2);
  const marke = ctx.measureText("Claude HQ").width + 16;
  ctx.font = `400 15px ${SANS}`;
  ctx.fillStyle = zeilen.length ? f.text : f.leise;
  ctx.fillText(passend(ctx, miniKopf(zeilen), BREITE - RAND * 2 - marke), RAND + marke, KOPF / 2);
  ctx.fillStyle = f.linie;
  ctx.fillRect(0, KOPF, BREITE, 1);

  zeigen.forEach((z, i) => {
    const y = KOPF + i * ZEILE;
    const gruppe = zustandGruppe(z.zustand);
    const farbe = f.zustand(ZUSTAND_FARBE[gruppe]);
    punkt(ctx, RAND + 4, y + 22, farbe, gruppe === "wartet");

    ctx.font = `400 13px ${SANS}`;
    const zeit = laufzeit(jetzt - z.seit);
    const zeitBreite = ctx.measureText(zeit).width;
    ctx.fillStyle = f.still;
    ctx.fillText(zeit, BREITE - RAND - zeitBreite, y + 22);

    ctx.font = `500 16px ${SANS}`;
    ctx.fillStyle = f.text;
    ctx.fillText(passend(ctx, z.titel, BREITE - RAND * 2 - 22 - zeitBreite - 16), RAND + 22, y + 22);

    ctx.font = `600 13px ${SANS}`;
    ctx.fillStyle = farbe;
    const wort = zustandWort(z.zustand);
    ctx.fillText(wort, RAND + 22, y + 45);
    const links = RAND + 22 + ctx.measureText(wort).width + 10;
    ctx.font = `400 13px ${SANS}`;
    let rechts = BREITE - RAND;
    if (z.helfer > 0) {
      const h = z.helfer === 1 ? "1 Subagent" : `${z.helfer} Subagenten`;
      const b = ctx.measureText(h).width;
      ctx.fillStyle = f.still;
      ctx.fillText(h, rechts - b, y + 45);
      rechts -= b + 16;
    }
    if (z.gruppe === "arbeitet" && z.werkzeug) {
      ctx.fillStyle = f.leise;
      ctx.fillText(passend(ctx, `${werkzeugName(z.werkzeug)}${z.ziel ? `: ${z.ziel}` : ""}`, Math.max(0, rechts - links)), links, y + 45);
    }
    if (i < zeigen.length - 1 || mehr) { ctx.fillStyle = f.linie; ctx.fillRect(RAND, y + ZEILE, BREITE - RAND * 2, 1); }
  });
  if (mehr) {
    ctx.font = `400 13px ${SANS}`;
    ctx.fillStyle = f.leise;
    ctx.fillText(`+${mehr} weitere`, RAND + 22, KOPF + zeigen.length * ZEILE + 22);
  }
}

function taktWorker() {
  const quelle = `setInterval(() => postMessage(0), ${TAKT_MS});`;
  const url = URL.createObjectURL(new Blob([quelle], { type: "text/javascript" }));
  const w = new Worker(url);
  URL.revokeObjectURL(url);
  return w;
}

async function oeffnen() {
  if (lauf || !moeglich()) return;
  // Schriften fürs Canvas laden: Ohne Verwendung im DOM lädt der Browser sie sonst nicht
  await Promise.all(["400", "500", "600"].map((g) => document.fonts.load(`${g} 15px "IBM Plex Sans"`))
    .concat(document.fonts.load('500 15px "Unbounded Variable"')).map((p) => p.catch(() => [])));
  const canvas = document.createElement("canvas");
  canvas.width = BREITE * SKALA;
  canvas.height = HOEHE * SKALA;
  const ctx = canvas.getContext("2d")!;
  // Ohne Bildrate: Ein neues Videobild gibt es nur auf Anforderung, und angefordert wird nur bei sichtbarer Änderung
  const strom = canvas.captureStream(0);
  const spur = strom.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  // Chrome kennt requestFrame an der Spur, Firefox nur am Strom. Ohne Anforderung nimmt Firefox das Canvas nur beim
  // Neuzeichnen der Seite mit, und ein Hintergrund-Tab zeichnet nicht: Das Mini fröre ein.
  const anfordern = spur.requestFrame ? () => spur.requestFrame!() : () => (strom as MediaStream & { requestFrame?: () => void }).requestFrame?.();
  let zuletzt = "";
  const malen = () => {
    const jetzt = Date.now();
    const zeilen = miniZeilen((aktuellerStand()?.live ?? []) as LiveEintrag[]);
    const sig = miniSignatur(zeilen, MAX_ZEILEN, jetzt);
    if (sig === zuletzt) return;
    zuletzt = sig;
    zeichnen(ctx, zeilen, jetzt);
    anfordern();
  };
  malen();

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = strom;
  video.setAttribute("aria-hidden", "true");
  video.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(video);

  const takt = taktWorker();
  takt.onmessage = malen;
  const ende = () => {
    if (lauf?.video !== video) return;
    takt.terminate();
    for (const s of strom.getTracks()) s.stop();
    video.remove();
    lauf = null;
    melden();
  };
  lauf = { video, ende };
  melden();
  video.addEventListener("leavepictureinpicture", ende);
  try {
    await video.play();
    // Ein Live-Bild hat nichts zu pausieren: ohne Handler blendet Chrome den Knopf möglichst aus
    try { navigator.mediaSession.setActionHandler("play", null); navigator.mediaSession.setActionHandler("pause", null); } catch { /* nicht unterstützt */ }
    await video.requestPictureInPicture();
  } catch (e) {
    ende();
    throw e;
  }
}

async function umschalten() {
  if (!lauf) return oeffnen();
  if (document.pictureInPictureElement) await document.exitPictureInPicture();
  else lauf.ende();
}

/** Knopf für die Kopfzeile; ohne Bild-im-Bild im Browser erscheint er nicht */
export function MiniKnopf() {
  const offen = useOffen();
  if (!moeglich()) return null;
  return (
    <button type="button" onClick={() => void umschalten().catch(() => {})} aria-pressed={offen}
      title={offen ? "Mini-Fenster schließen" : "Mini-Fenster öffnen: bleibt über allen Fenstern und zeigt, was gerade läuft"}
      className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 hover:bg-white/[0.05] hover:text-text ${offen ? "text-glut" : ""}`}>
      <PictureInPicture2 size={14} aria-hidden />Mini
    </button>
  );
}
