// Bilder für den Chat im Browser aufbereiten: verkleinern, Format wählen, als base64 liefern.
// Das Verkleinern spart Übertragung und Token; die API nimmt höchstens 8000 px und 10 MB je Bild.
import { BILD_BYTES_MAX, BILDER_MAX, CHAT_BILDTYPEN, typAusBytes, type ChatBild, type ChatBildTyp } from "./chat-typen.ts";

export const KANTE_MAX = 1568;
export const JPEG_QUALITAET = 0.85;

/** Zielgröße: lange Kante höchstens max, Seitenverhältnis bleibt, kleinere Bilder bleiben unverändert */
export function zielGroesse(breite: number, hoehe: number, max = KANTE_MAX): { breite: number; hoehe: number } {
  if (!(breite > 0) || !(hoehe > 0)) return { breite: 0, hoehe: 0 };
  const lang = Math.max(breite, hoehe);
  if (lang <= max) return { breite: Math.round(breite), hoehe: Math.round(hoehe) };
  const f = max / lang;
  return { breite: Math.max(1, Math.round(breite * f)), hoehe: Math.max(1, Math.round(hoehe * f)) };
}

const istChatTyp = (t: string): t is ChatBildTyp => (CHAT_BILDTYPEN as readonly string[]).includes(t);

/** Ob die Datei unverändert durchgehen darf: PNG oder JPEG, klein genug in Kante und Größe */
export const unveraendert = (typ: string, breite: number, hoehe: number, bytes: number) =>
  (typ === "image/png" || typ === "image/jpeg") && Math.max(breite, hoehe) <= KANTE_MAX && bytes <= BILD_BYTES_MAX;

/** Wie viele der neuen Dateien noch Platz haben */
export const platzFuer = (schon: number, neu: number) => Math.max(0, Math.min(neu, BILDER_MAX - schon));

export class BildFehler extends Error {}

const alsBase64 = (blob: Blob) => new Promise<string>((ok, nein) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); ok(s.slice(s.indexOf(",") + 1)); };
  r.onerror = () => nein(new BildFehler("Datei ließ sich nicht lesen"));
  r.readAsDataURL(blob);
});
const alsBlob = (c: HTMLCanvasElement, typ: string, q?: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, typ, q));

/**
 * Macht aus einer Bilddatei einen Chat-Anhang. PNG bleibt PNG, solange es nach dem Verkleinern unter 5 MB liegt (Screenshots),
 * sonst JPEG mit Qualität 0,85; JPEG bleibt JPEG; GIF, WebP und anderes: erstes Bild über Canvas als PNG oder JPEG.
 * Wirft BildFehler mit verständlichem Text.
 */
export async function bildAufbereiten(datei: File): Promise<ChatBild> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(datei); } catch { throw new BildFehler(`„${datei.name || "Bild"}“ ist kein lesbares Bild`); }
  try {
    // Der Typ kommt aus den Bytes, nicht aus datei.type (das kann der Absender setzen, wie er will).
    // Passt beides zusammen und ist die Datei klein genug, geht sie unverändert durch, sonst wird sie neu kodiert.
    const echt = typAusBytes(new Uint8Array(await datei.slice(0, 12).arrayBuffer()));
    if (echt && echt === datei.type && unveraendert(echt, bmp.width, bmp.height, datei.size)) return { typ: echt, daten: await alsBase64(datei) };
    const { breite, hoehe } = zielGroesse(bmp.width, bmp.height);
    const c = document.createElement("canvas");
    c.width = breite; c.height = hoehe;
    const g = c.getContext("2d");
    if (!g) throw new BildFehler("Bild ließ sich nicht verarbeiten");
    const jpegGewuenscht = echt === "image/jpeg";
    // JPEG kennt keine Transparenz: erst weiß hinterlegen
    if (jpegGewuenscht) { g.fillStyle = "#fff"; g.fillRect(0, 0, breite, hoehe); }
    g.drawImage(bmp, 0, 0, breite, hoehe);
    let typ: ChatBildTyp = jpegGewuenscht ? "image/jpeg" : "image/png";
    let blob = await alsBlob(c, typ, jpegGewuenscht ? JPEG_QUALITAET : undefined);
    if (blob && typ === "image/png" && blob.size > BILD_BYTES_MAX) {
      g.globalCompositeOperation = "destination-over"; g.fillStyle = "#fff"; g.fillRect(0, 0, breite, hoehe);
      typ = "image/jpeg";
      blob = await alsBlob(c, typ, JPEG_QUALITAET);
    }
    if (!blob || !istChatTyp(blob.type)) throw new BildFehler("Bild ließ sich nicht verarbeiten");
    if (blob.size > BILD_BYTES_MAX) throw new BildFehler(`„${datei.name || "Bild"}“ ist auch verkleinert größer als 5 MB`);
    // Auch das Ergebnis des Canvas gegen seine Bytes prüfen: der Server lehnt sonst die ganze Nachricht ab
    if (typAusBytes(new Uint8Array(await blob.slice(0, 12).arrayBuffer())) !== blob.type) throw new BildFehler("Bild ließ sich nicht verarbeiten");
    return { typ: blob.type, daten: await alsBase64(blob) };
  } finally { bmp.close(); }
}
