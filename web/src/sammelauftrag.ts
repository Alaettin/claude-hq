// Sammelauftrag: mehrere Befunde aus Optimieren als eine Nachricht an einen Chat. Reine Funktionen, ohne Oberfläche.
import { AUFTRAG_MAX } from "./terminal/chat-typen.ts";

export interface SammelBefund { titel: string; datei?: string | undefined; auftrag: string }

const einrueckung = (text: string) => text.split("\n").map((z, i) => (i === 0 ? z : `   ${z}`)).join("\n");

/** Ein Befund: der Auftrag unverändert. Mehrere: Kopfzeile, dann je Befund nummeriert mit Datei und Auftrag. */
export function baueSammelauftrag(befunde: readonly SammelBefund[]): string {
  if (befunde.length === 1) return befunde[0]!.auftrag;
  const kopf = `Behebe diese ${befunde.length} Befunde aus Claude HQ. Unabhängiges parallel an Rollen delegieren. Melde am Ende je Befund: behoben oder übersprungen mit Grund.`;
  const teile = befunde.map((b, i) => [
    `${i + 1}. ${b.titel}`,
    ...(b.datei ? [`   Datei: ${b.datei}`] : []),
    `   Auftrag: ${einrueckung(b.auftrag)}`,
  ].join("\n"));
  return `${kopf}\n\n${teile.join("\n")}`;
}

/** Ordner für den Sammelchat: haben alle Befunde denselben Ordner, dieser, sonst undefined (freier Ordner). */
export function sammelOrdner(befunde: readonly { ordner?: string | undefined }[]): string | undefined {
  const erster = befunde[0]?.ordner;
  return erster && befunde.every((b) => b.ordner === erster) ? erster : undefined;
}

export const passtAuftrag = (text: string) => text.length <= AUFTRAG_MAX;

/** Um wie viele Befunde (vom Ende her) die Auswahl zu groß ist; 0, wenn sie passt. */
export function zuViele(befunde: readonly SammelBefund[]): number {
  let n = befunde.length;
  while (n > 0 && !passtAuftrag(baueSammelauftrag(befunde.slice(0, n)))) n--;
  return befunde.length - n;
}
