// Der Umschaltpunkt der Handy-Ansicht steht in TypeScript und in CSS: beide müssen dieselbe Bedingung nennen
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HANDY } from "../web/src/handy.ts";

const web = path.join(import.meta.dirname, "..", "web");

describe("Handy-Ansicht", () => {
  it("styles.css nutzt für Variante und Leistenhöhe dieselbe Bedingung wie handy.ts", async () => {
    const css = await fs.readFile(path.join(web, "src", "styles.css"), "utf8");
    expect(css.split(`@media ${HANDY} {`)).toHaveLength(3);
    // Die Kurzform @custom-variant handy (@media …) zerlegt Tailwind am Komma, das Querformat fiele still weg
    expect(css).toMatch(/@custom-variant handy \{/);
  });
  it("jedes Symbol aus dem Manifest liegt in web/public und startet bei den Chats", async () => {
    const m = JSON.parse(await fs.readFile(path.join(web, "public", "manifest.webmanifest"), "utf8")) as { start_url: string; icons: { src: string }[] };
    expect(m.start_url).toBe("/#/terminals");
    for (const i of m.icons) expect((await fs.stat(path.join(web, "public", i.src))).size).toBeGreaterThan(500);
  });
});
