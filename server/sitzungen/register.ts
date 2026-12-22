// Register der laufenden Claude-Prozesse: ~/.claude/sessions/<pid>.json (daneben <pid>.<hash>.key, wird ignoriert).
// Claude Code schreibt dort sessionId, Name und Status; beendete Prozesse lassen mitunter ihre Datei liegen.
import fs from "node:fs/promises";
import path from "node:path";
import { wurzeln } from "../pfade.ts";

// Werte aus der Erweiterung anthropic.claude-code 2.1.353: ["busy","shell","idle","waiting"].
// busy = Claude arbeitet, shell = eine Shell läuft, idle = wartet auf den Nutzer, waiting = wartet auf eine Antwort oder Freigabe.
export const REGISTER_STATUS = ["busy", "shell", "idle", "waiting"] as const;
export type RegisterStatus = (typeof REGISTER_STATUS)[number];

export interface RegisterEintrag {
  sessionId: string;
  pid: number;
  cwd: string | null;
  name: string | null;
  nameSource: string | null;
  // Unbekannter Wert heißt offen, nicht arbeitend
  status: RegisterStatus | null;
  updatedAt: number;
}

// Feste Sitzungs-ID der Abo-Abfrage (server/nutzung.ts): der Prozess lebt nur für die Abfrage und ist keine Sitzung des Nutzers
export const NUTZUNG_SITZUNG = "7a1c0b52-3f0e-4d7b-9c55-0e6b1f2a9d34";

// EPERM heißt: Prozess existiert, gehört aber einem anderen Benutzer
export function lebt(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export async function leseRegister(): Promise<RegisterEintrag[]> {
  const ordner = wurzeln().sitzungsRegister;
  let namen: string[] = [];
  try { namen = await fs.readdir(ordner); } catch { return []; }
  const je = new Map<string, RegisterEintrag>();
  for (const n of namen) {
    if (!/^\d+\.json$/.test(n)) continue;
    let j: Record<string, unknown>;
    try { j = JSON.parse(await fs.readFile(path.join(ordner, n), "utf8")); } catch { continue; }
    if (!j || typeof j !== "object") continue;
    const pid = j.pid;
    const id = j.sessionId;
    if (typeof pid !== "number" || typeof id !== "string" || !id || id === NUTZUNG_SITZUNG || !lebt(pid)) continue;
    const e: RegisterEintrag = {
      sessionId: id, pid, cwd: text(j.cwd), name: text(j.name), nameSource: text(j.nameSource),
      status: (REGISTER_STATUS as readonly unknown[]).includes(j.status) ? (j.status as RegisterStatus) : null,
      updatedAt: typeof j.updatedAt === "number" ? j.updatedAt : 0,
    };
    const alt = je.get(id);
    if (!alt || e.updatedAt >= alt.updatedAt) je.set(id, e);
  }
  return [...je.values()];
}
