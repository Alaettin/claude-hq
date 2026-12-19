import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bleibendesToken, erlaubteHosts, hostErlaubt, leseCookie, originErlaubt, pruefePfad, tokenStimmt } from "../server/sicherheit.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
beforeEach(async () => { w = await tempWurzeln(); });
afterEach(async () => { await w.aufraeumen(); });

const fehler = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { status?: number }).status ?? -1; } };

describe("pruefePfad", () => {
  it("erlaubt .md und .json unter ~/.claude und Arbeit", async () => {
    const a = path.join(w.claude, "CLAUDE.md");
    const b = path.join(w.arbeit, "Claude", "projekt", "CLAUDE.md");
    await fs.writeFile(a, "x"); await fs.writeFile(b, "y");
    expect(await pruefePfad(a, "lesen")).toBe(await fs.realpath(a));
    expect(await pruefePfad(b, "schreiben")).toBe(await fs.realpath(b));
  });

  it("sperrt Ausbruch mit ..", async () => {
    await fs.writeFile(path.join(w.basis, "geheim.md"), "x");
    expect(await fehler(pruefePfad(path.join(w.claude, "..", "..", "geheim.md"), "lesen"))).toBe(403);
  });

  it("sperrt andere Endungen und .env", async () => {
    await fs.writeFile(path.join(w.claude, "a.txt"), "x");
    expect(await fehler(pruefePfad(path.join(w.claude, "a.txt"), "lesen"))).toBe(403);
    await fs.mkdir(path.join(w.arbeit, "Claude", "projekt", ".env.d"), { recursive: true });
    await fs.writeFile(path.join(w.arbeit, "Claude", "projekt", ".env.d", "x.json"), "{}");
    expect(await fehler(pruefePfad(path.join(w.arbeit, "Claude", "projekt", ".env.d", "x.json"), "lesen"))).toBe(403);
  });

  it("sperrt keykanban auch innerhalb der Wurzeln", async () => {
    await fs.mkdir(path.join(w.arbeit, "keykanban"));
    await fs.writeFile(path.join(w.arbeit, "keykanban", "a.md"), "x");
    expect(await fehler(pruefePfad(path.join(w.arbeit, "keykanban", "a.md"), "lesen"))).toBe(403);
  });

  it("folgt Verknüpfungen und sperrt Ziele außerhalb", async () => {
    const draussen = path.join(w.basis, "draussen");
    await fs.mkdir(draussen);
    await fs.writeFile(path.join(draussen, "a.md"), "x");
    const link = path.join(w.claude, "link");
    await fs.symlink(draussen, link, "junction");
    expect(await fehler(pruefePfad(path.join(link, "a.md"), "lesen"))).toBe(403);
  });

  it("~/.claude.json nur lesend", async () => {
    const j = path.join(w.home, ".claude.json");
    await fs.writeFile(j, "{}");
    expect(await pruefePfad(j, "lesen")).toBe(await fs.realpath(j));
    expect(await fehler(pruefePfad(j, "schreiben"))).toBe(403);
  });

  it("sperrt fremde Wurzeln und relative Pfade", async () => {
    await fs.writeFile(path.join(w.home, "x.md"), "x");
    expect(await fehler(pruefePfad(path.join(w.home, "x.md"), "lesen"))).toBe(403);
    expect(await fehler(pruefePfad("CLAUDE.md", "lesen"))).toBe(400);
  });
});

describe("Token, Host, Origin", () => {
  it("Token zeitkonstant und exakt", () => {
    expect(tokenStimmt("abc", "abc")).toBe(true);
    expect(tokenStimmt("abc", "abd")).toBe(false);
    expect(tokenStimmt("abc", undefined)).toBe(false);
    expect(tokenStimmt("abc", "abcd")).toBe(false);
  });
  it("Cookie lesen", () => {
    expect(leseCookie("a=1; hq=xyz; b=2")).toBe("xyz");
    expect(leseCookie("a=1")).toBeUndefined();
  });
  it("Host und Origin nur Loopback mit erlaubtem Port", () => {
    const e = erlaubteHosts([3250]);
    expect(hostErlaubt("127.0.0.1:3250", e)).toBe(true);
    expect(hostErlaubt("localhost:3250", e)).toBe(true);
    expect(hostErlaubt("boese.de:3250", e)).toBe(false);
    expect(hostErlaubt("127.0.0.1:9999", e)).toBe(false);
    expect(hostErlaubt(undefined, e)).toBe(false);
    expect(originErlaubt(undefined, e)).toBe(true);
    expect(originErlaubt("http://localhost:3250", e)).toBe(true);
    expect(originErlaubt("https://boese.de", e)).toBe(false);
    expect(originErlaubt("null", e)).toBe(false);
  });
});

describe("Token über Neustarts", () => {
  it("legt das Token einmal an, liest es danach wieder und ersetzt einen kaputten Inhalt", async () => {
    const a = await bleibendesToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await bleibendesToken()).toBe(a);
    await fs.writeFile(path.join(w.home, ".claude-hq", "schluessel"), "kaputt");
    const b = await bleibendesToken();
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(b).not.toBe(a);
  });
});
