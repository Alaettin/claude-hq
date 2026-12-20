// Laufende Sitzungen kommen aus dem Register (~/.claude/sessions), nie aus dem Alter des Transkripts.
// Alles gegen Temp-Ordner (CLAUDE_HQ_HOME), nie gegen die echten Dateien.
import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { leseRegister } from "../server/sitzungen/register.ts";
import { liveRunde } from "../server/sitzungen/live.ts";
import { tabQuelle, waehleTitel } from "../server/sitzungen/titel.ts";
import { gesamtstand } from "../server/stand.ts";
import { tempWurzeln } from "./hilfe.ts";

let w: Awaited<ReturnType<typeof tempWurzeln>>;
beforeEach(async () => { w = await tempWurzeln(); });
afterEach(async () => { tabQuelle(() => []); await w.aufraeumen(); });

const ordner = () => path.join(w.claude, "projects", "C--proj");
const transkript = (id: string) => path.join(ordner(), `${id}.jsonl`);
const zeile = (o: object) => JSON.stringify(o) + "\n";
const jetzt = () => new Date().toISOString();

async function register(id: string, extra: Record<string, unknown> = {}, pid: number = process.pid) {
  const d = path.join(w.claude, "sessions");
  await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(d, `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: "C:\\x", name: "Registername", nameSource: "auto", status: "busy", updatedAt: Date.now(), ...extra }));
  // Der Schlüssel neben der Datei ist kein Register-Eintrag
  await fs.writeFile(path.join(d, `${pid}.abc123.key`), "{}");
}

async function schreibe(id: string, zeilen: object[], alterMs = 0) {
  await fs.mkdir(ordner(), { recursive: true });
  await fs.writeFile(transkript(id), zeilen.map(zeile).join(""));
  if (alterMs) { const t = new Date(Date.now() - alterMs); await fs.utimes(transkript(id), t, t); }
}

const prompt = (text: string) => ({ type: "user", timestamp: jetzt(), message: { content: text } });
const werkzeug = (name = "Edit") => ({ type: "assistant", timestamp: jetzt(), message: { content: [{ type: "tool_use", id: "t1", name, input: { file_path: "a.ts" } }] } });

// PID eines Prozesses, der sicher beendet ist
function totePid() {
  const r = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  return Number(r.stdout);
}

describe("Register", () => {
  it("nimmt lebende PIDs, verwirft tote und ignoriert die .key-Dateien", async () => {
    await register("11111111-1111-4111-8111-111111111111");
    await register("22222222-2222-4222-8222-222222222222", {}, totePid());
    const r = await leseRegister();
    expect(r.map((e) => e.sessionId)).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(r[0]).toMatchObject({ pid: process.pid, name: "Registername", status: "busy" });
  });

  it("unbekannter Status gilt als offen, nicht arbeitend", async () => {
    await register("33333333-3333-4333-8333-333333333333", { status: "neu-erfunden" });
    expect((await leseRegister())[0].status).toBeNull();
  });
});

describe("Live-Liste", () => {
  it("ein frisches Transkript ohne Register-Eintrag erscheint nicht", async () => {
    await schreibe("44444444-4444-4444-8444-444444444444", [prompt("Hallo"), werkzeug()]);
    expect(await liveRunde()).toEqual([]);
  });

  it("eine alte, aber laufende Sitzung erscheint", async () => {
    const id = "55555555-5555-4555-8555-555555555555";
    await schreibe(id, [prompt("Hallo")], 3 * 86_400_000);
    await register(id, { status: "idle" });
    const l = await liveRunde();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id, eltern: null, arbeitet: false });
  });

  it("ein Subagent zählt nicht als Sitzung und fehlt unter einer nicht laufenden Elternsitzung", async () => {
    const lebend = "66666666-6666-4666-8666-666666666666";
    const tot = "77777777-7777-4777-8777-777777777777";
    await schreibe(lebend, [prompt("Hallo"), werkzeug()]);
    await schreibe(tot, [prompt("Hallo"), werkzeug()]);
    for (const id of [lebend, tot]) {
      const unter = path.join(ordner(), id, "subagents");
      await fs.mkdir(unter, { recursive: true });
      await fs.writeFile(path.join(unter, "agent-a1.jsonl"), zeile(werkzeug("Read")));
    }
    await register(lebend);
    const l = await liveRunde();
    expect(l.filter((x) => !x.eltern).map((x) => x.id)).toEqual([lebend]);
    expect(l.filter((x) => x.eltern).map((x) => x.eltern)).toEqual([lebend]);
  });

  it("Status idle heißt nie arbeitet, busy schon", async () => {
    const id = "88888888-8888-4888-8888-888888888888";
    await schreibe(id, [prompt("Hallo"), werkzeug("Edit")]);
    await register(id, { status: "idle" });
    expect((await liveRunde())[0]).toMatchObject({ arbeitet: false });
    expect((await liveRunde())[0].zustand).not.toBe("schreibt");
    await register(id, { status: "busy" });
    expect((await liveRunde())[0]).toMatchObject({ arbeitet: true, zustand: "schreibt" });
  });

  it("ein langer Befehl ist bei busy keine Freigabe, bei waiting schon", async () => {
    const id = "99999999-9999-4999-8999-999999999999";
    const vorEinerMinute = new Date(Date.now() - 60_000).toISOString();
    await schreibe(id, [prompt("Hallo"), { ...werkzeug("Bash"), timestamp: vorEinerMinute }]);
    await register(id, { status: "busy" });
    expect((await liveRunde())[0]).toMatchObject({ arbeitet: true, zustand: "fuehrtaus" });
    await register(id, { status: "waiting" });
    expect((await liveRunde())[0]).toMatchObject({ arbeitet: false, zustand: "freigabe" });
  });
});

describe("Titel", () => {
  it("Rangfolge: Tab, Register, custom-title, ai-title, erster Prompt", () => {
    const alle = { tab: "Tab", register: "Register", custom: "Custom", ai: "KI", prompt: "Erster Prompt" };
    expect(waehleTitel(alle)).toBe("Tab");
    expect(waehleTitel({ ...alle, tab: null })).toBe("Register");
    expect(waehleTitel({ ...alle, tab: null, register: null })).toBe("Custom");
    expect(waehleTitel({ ...alle, tab: null, register: null, custom: null })).toBe("KI");
    expect(waehleTitel({ prompt: "Erster Prompt" })).toBe("Erster Prompt");
    expect(waehleTitel({})).toBeNull();
  });

  it("Live-Liste und Sitzungsverlauf tragen denselben Namen, der Tab gewinnt", async () => {
    const id = "99999999-9999-4999-8999-999999999999";
    await schreibe(id, [
      prompt("Erster Prompt"), { type: "ai-title", aiTitle: "KI-Titel" }, { type: "custom-title", customTitle: "Eigener Titel" }, prompt("Zweiter Prompt"),
    ]);
    await register(id, { name: "Registername" });
    const titel = async () => {
      const st = await gesamtstand();
      return [st.live.find((x) => x.id === id)?.titel, st.sitzungen.find((x) => x.id === id)?.titel];
    };
    expect(await titel()).toEqual(["Registername", "Registername"]);
    tabQuelle(() => [{ sitzung: id, titel: "Neuer Chat", ordner: "C:\\x\\proj", titelAuto: true }]);
    expect(await titel()).toEqual(["Registername", "Registername"]);
    tabQuelle(() => [{ sitzung: id, titel: "Tab-Name", ordner: "C:\\x\\proj" }]);
    expect(await titel()).toEqual(["Tab-Name", "Tab-Name"]);
  });
});
