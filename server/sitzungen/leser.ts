// Liest eine wachsende JSONL-Datei stückweise. Übernommen aus pixelbuero/server/leser.js.
import fs from "node:fs/promises";

export const START_ENDE = 512 * 1024;
const HOECHSTENS_JE_RUNDE = 8 * 1024 * 1024;

export interface Leser { datei: string; pos: number | null; rest: Buffer; verwerfen: boolean }

export function neuerLeser(datei: string): Leser {
  return { datei, pos: null, rest: Buffer.alloc(0), verwerfen: false };
}

async function lies(datei: string, von: number, laenge: number) {
  const puffer = Buffer.alloc(laenge);
  const fh = await fs.open(datei, "r");
  try {
    let gelesen = 0;
    while (gelesen < laenge) {
      const { bytesRead } = await fh.read(puffer, gelesen, laenge - gelesen, von + gelesen);
      if (bytesRead === 0) break;
      gelesen += bytesRead;
    }
    return puffer.subarray(0, gelesen);
  } finally {
    await fh.close();
  }
}

export async function neueZeilen(leser: Leser): Promise<string[]> {
  const { size } = await fs.stat(leser.datei);
  if (leser.pos === null || size < leser.pos || size - leser.pos > HOECHSTENS_JE_RUNDE) {
    leser.pos = Math.max(0, size - START_ENDE);
    leser.rest = Buffer.alloc(0);
    leser.verwerfen = leser.pos > 0;
  }
  if (size === leser.pos) return [];
  const neu = await lies(leser.datei, leser.pos, size - leser.pos);
  leser.pos += neu.length;
  const daten = Buffer.concat([leser.rest, neu]);
  const zeilen: string[] = [];
  let anfang = 0;
  for (let i = daten.indexOf(0x0a); i !== -1; i = daten.indexOf(0x0a, anfang)) {
    if (leser.verwerfen) leser.verwerfen = false;
    else zeilen.push(daten.subarray(anfang, i).toString("utf8"));
    anfang = i + 1;
  }
  leser.rest = Buffer.from(daten.subarray(anfang));
  return zeilen.filter((z) => z.trim());
}
