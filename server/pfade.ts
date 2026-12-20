// Alle Wurzeln an einer Stelle. Tests setzen CLAUDE_HQ_HOME und CLAUDE_HQ_ARBEIT auf Temp-Ordner.
import os from "node:os";
import path from "node:path";

export function wurzeln() {
  const home = process.env.CLAUDE_HQ_HOME || os.homedir();
  const claude = path.join(home, ".claude");
  const arbeit = process.env.CLAUDE_HQ_ARBEIT || path.join(home, "OneDrive", "Desktop", "Arbeit");
  return {
    home,
    claude,
    claudeJson: path.join(home, ".claude.json"),
    memory: path.join(claude, "memory"),
    skills: path.join(claude, "skills"),
    plaene: path.join(claude, "plans"),
    transkripte: path.join(claude, "projects"),
    // Register der laufenden Claude-Prozesse
    sitzungsRegister: path.join(claude, "sessions"),
    arbeit,
    // Eigener leerer Ordner für Chats ohne Projekt
    frei: path.join(arbeit, "Claude", "_frei"),
    hq: path.join(home, ".claude-hq"),
  };
}

// Grobe Tokenschätzung für deutschen und englischen Text gemischt mit Code.
export const tokens = (zeichen: number) => Math.ceil(zeichen / 3.6);
