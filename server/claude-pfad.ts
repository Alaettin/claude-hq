// Findet claude.exe. Es gibt mehrere Kopien (PATH, ~/.local/bin, VS-Code-Erweiterung) in
// verschiedenen Versionen; genommen wird die neueste, nicht die erste.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { wurzeln } from "./pfade.ts";

const ausfuehren = promisify(execFile);
const NAME = process.platform === "win32" ? "claude.exe" : "claude";

export interface ClaudeKandidat { pfad: string; version: string | null; herkunft: string }

export function vergleicheVersion(a: string, b: string) {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

async function version(pfad: string): Promise<string | null> {
  try {
    const { stdout } = await ausfuehren(pfad, ["--version"], { timeout: 10_000, windowsHide: true });
    return /(\d+\.\d+\.\d+)/.exec(stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

async function existiert(p: string) {
  try { return (await fs.stat(p)).isFile(); } catch { return false; }
}

export async function claudeKandidaten(): Promise<ClaudeKandidat[]> {
  const w = wurzeln();
  const gefunden: { pfad: string; herkunft: string }[] = [];
  for (const ordner of (process.env.PATH ?? "").split(path.delimiter)) {
    if (ordner && (await existiert(path.join(ordner, NAME)))) gefunden.push({ pfad: path.join(ordner, NAME), herkunft: "PATH" });
  }
  const lokal = path.join(w.home, ".local", "bin", NAME);
  if (await existiert(lokal)) gefunden.push({ pfad: lokal, herkunft: "~/.local/bin" });
  const erweiterungen = path.join(w.home, ".vscode", "extensions");
  try {
    for (const n of await fs.readdir(erweiterungen)) {
      if (!n.startsWith("anthropic.claude-code-")) continue;
      const p = path.join(erweiterungen, n, "resources", "native-binary", NAME);
      if (await existiert(p)) gefunden.push({ pfad: p, herkunft: "VS-Code-Erweiterung" });
    }
  } catch {}
  const eindeutig = [...new Map(gefunden.map((g) => [path.resolve(g.pfad).toLowerCase(), g])).values()];
  const mitVersion = await Promise.all(eindeutig.map(async (g) => ({ ...g, version: await version(g.pfad) })));
  return mitVersion.sort((a, b) => vergleicheVersion(b.version ?? "0", a.version ?? "0"));
}
