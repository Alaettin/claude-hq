import { describe, expect, it } from "vitest";
import { repoSeite } from "../server/projekte.ts";

describe("repoSeite", () => {
  it("https-Remote ohne .git", () => {
    expect(repoSeite("https://github.com/Alaettin/claude-hq.git")).toBe("https://github.com/Alaettin/claude-hq");
    expect(repoSeite("https://github.com/Alaettin/claude-hq/")).toBe("https://github.com/Alaettin/claude-hq");
  });

  it("SSH-Formen werden https", () => {
    expect(repoSeite("git@github.com:Alaettin/claude-hq.git")).toBe("https://github.com/Alaettin/claude-hq");
    expect(repoSeite("ssh://git@forgejo.example.de:2222/a/b.git")).toBe("https://forgejo.example.de/a/b");
  });

  it("Zugangsdaten in der URL landen nie im Link", () => {
    const s = repoSeite("https://alaettin:ghp_geheim123@github.com/Alaettin/x.git");
    expect(s).toBe("https://github.com/Alaettin/x");
    expect(s).not.toContain("geheim");
  });

  it("lokale Pfade und Unsinn geben null", () => {
    expect(repoSeite("C:/repos/x.git")).toBeNull();
    expect(repoSeite("../anderes")).toBeNull();
    expect(repoSeite("file:///c/repos/x")).toBeNull();
    expect(repoSeite("https://github.com")).toBeNull();
  });
});
