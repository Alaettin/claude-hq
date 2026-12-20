import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pruefeAufraeumen } from "../server/befunde/aufraeumen.ts";
import { neuerKontext } from "../server/befunde/typen.ts";
import type { Projekt } from "../server/projekte.ts";

let home = "";
const alt = process.env.CLAUDE_HQ_HOME;
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "hq-aufr-"));
  await fs.mkdir(path.join(home, ".claude"));
  process.env.CLAUDE_HQ_HOME = home;
});
afterEach(async () => {
  if (alt === undefined) delete process.env.CLAUDE_HQ_HOME; else process.env.CLAUDE_HQ_HOME = alt;
  await fs.rm(home, { recursive: true, force: true });
});

const projekt = (name: string, teil: Partial<Projekt>): Projekt => ({
  name, pfad: `/x/${name}`, claudeMd: false, agentsMd: false, memory: null, akte: null, geaendert: 0, archiviert: false,
  git: { zweig: "main", geaendert: 0, letzterCommit: null, letzterCommitZeit: null, voraus: 0, repo: null }, ...teil,
});

describe("Projekte ohne CLAUDE.md", () => {
  it("zählt nur aktive Projekte mit Git und ohne Regeldatei", async () => {
    const b = await pruefeAufraeumen(neuerKontext([], [
      projekt("aktiv-ohne", {}),
      projekt("archiviert-ohne", { archiviert: true }),
      projekt("mit-regeln", { claudeMd: true }),
      projekt("mit-agents", { agentsMd: true }),
      projekt("ohne-git", { git: null }),
    ]));
    const f = b.find((x) => x.id === "projekte-ohne-claude-md");
    expect(f?.titel).toBe("1 Projekte mit Git, aber ohne CLAUDE.md");
    expect(f?.detail).toBe("aktiv-ohne");
  });

  it("kein Befund, wenn nur archivierte fehlen", async () => {
    const b = await pruefeAufraeumen(neuerKontext([], [projekt("archiviert-ohne", { archiviert: true })]));
    expect(b.find((x) => x.id === "projekte-ohne-claude-md")).toBeUndefined();
  });
});
