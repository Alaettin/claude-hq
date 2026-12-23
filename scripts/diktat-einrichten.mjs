// Richtet das Diktat ein: lädt whisper.cpp (CUDA) und die Modelle nach ~/.claude-hq/whisper, rund 1,3 GB.
// Feste Fassungen mit Prüfsumme; ein zweiter Lauf lädt nur, was fehlt. Aufruf: npm run diktat:einrichten
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const ziel = path.join(process.env.CLAUDE_HQ_HOME || os.homedir(), ".claude-hq", "whisper");
const hf = (repo, fassung, datei) => `https://huggingface.co/${repo}/resolve/${fassung}/${datei}`;

const PROGRAMM = {
  name: "whisper-cuda.zip",
  url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip",
  sha: "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
};
// Die Namen liest auch server/diktat.ts
const MODELLE = [
  { name: "modell.bin", url: hf("ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1", "ggml-large-v3-turbo-q5_0.bin"),
    sha: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2" },
  { name: "stille.bin", url: hf("ggml-org/whisper-vad", "9ffd54a1e1ee413ddf265af9913beaf518d1639b", "ggml-silero-v6.2.0.bin"),
    sha: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987" },
];

/** Lädt nach `<name>.teil` und benennt erst nach stimmender Prüfsumme um: Eine Datei mit dem endgültigen Namen ist immer vollständig. */
async function lade({ name, url, sha }) {
  const datei = path.join(ziel, name);
  if (fs.existsSync(datei)) { console.log(`${name}: schon da`); return datei; }
  const teil = `${datei}.teil`;
  const antwort = await fetch(url);
  if (!antwort.ok || !antwort.body) throw new Error(`${name}: Server antwortet mit ${antwort.status}`);
  const gesamt = Number(antwort.headers.get("content-length")) || 0;
  const hash = crypto.createHash("sha256");
  let da = 0;
  let gemeldet = 0;
  const zaehlen = new Transform({
    transform(stueck, _k, weiter) {
      hash.update(stueck);
      da += stueck.length;
      if (gesamt && da / gesamt >= gemeldet + 0.1) { gemeldet = Math.floor((da / gesamt) * 10) / 10; console.log(`${name}: ${Math.round(gemeldet * 100)} %`); }
      weiter(null, stueck);
    },
  });
  try {
    await pipeline(Readable.fromWeb(antwort.body), zaehlen, fs.createWriteStream(teil));
    if (hash.digest("hex") !== sha) throw new Error(`${name}: Prüfsumme stimmt nicht, Datei verworfen`);
    fs.renameSync(teil, datei);
  } finally { fs.rmSync(teil, { force: true }); }
  return datei;
}

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Das Diktat ist nur für Windows x64 eingerichtet");
fs.mkdirSync(ziel, { recursive: true });
for (const m of MODELLE) await lade(m);

const programm = path.join(ziel, "programm");
if (fs.existsSync(programm)) console.log("programm: schon da");
else {
  const zip = await lade(PROGRAMM);
  const neu = `${programm}.neu`;
  fs.rmSync(neu, { recursive: true, force: true });
  fs.mkdirSync(neu);
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const r = spawnSync(tar, ["-xf", zip, "-C", neu], { stdio: "inherit" });
  if (r.status !== 0) throw new Error("Entpacken fehlgeschlagen");
  fs.renameSync(neu, programm);
  fs.rmSync(zip);
}
if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) console.warn("Es fehlt noch ffmpeg: winget install Gyan.FFmpeg");
console.log(`Fertig: ${ziel}`);
