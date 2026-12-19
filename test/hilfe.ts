// Temp-Wurzeln für Tests: nie gegen echte Dateien.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function tempWurzeln() {
  const basis = await fs.mkdtemp(path.join(os.tmpdir(), "claude-hq-test-"));
  const home = path.join(basis, "home");
  const arbeit = path.join(basis, "arbeit");
  await fs.mkdir(path.join(home, ".claude", "memory"), { recursive: true });
  await fs.mkdir(path.join(arbeit, "Claude", "projekt"), { recursive: true });
  const alt = { home: process.env.CLAUDE_HQ_HOME, arbeit: process.env.CLAUDE_HQ_ARBEIT };
  process.env.CLAUDE_HQ_HOME = home;
  process.env.CLAUDE_HQ_ARBEIT = arbeit;
  return {
    basis, home, arbeit,
    claude: path.join(home, ".claude"),
    async aufraeumen() {
      if (alt.home === undefined) delete process.env.CLAUDE_HQ_HOME; else process.env.CLAUDE_HQ_HOME = alt.home;
      if (alt.arbeit === undefined) delete process.env.CLAUDE_HQ_ARBEIT; else process.env.CLAUDE_HQ_ARBEIT = alt.arbeit;
      // Windows gibt den Ordner einer gerade beendeten Shell erst kurz danach frei
      await fs.rm(basis, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
    },
  };
}
