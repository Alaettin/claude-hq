// Claude HQ Server: nur 127.0.0.1, Zugang über Token-Cookie, Daten unter /api, Oberfläche aus dist/.
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import { wurzeln } from "./pfade.ts";
import { COOKIE, PfadFehler, bleibendesToken, cookieSetzen, erlaubteHosts, hostErlaubt, istFern, leseCookie, neuesToken, originErlaubt, tokenStimmt } from "./sicherheit.ts";
import { Konflikt, lese, schreibe, sicherungLesen, verlauf, wiederherstellen } from "./dateien.ts";
import { kopfDerSitzung, laeufeDerSitzung } from "./team.ts";
import { gesamtstand, type Gesamtstand } from "./stand.ts";
import { liveRunde } from "./sitzungen/live.ts";
import { terminalRouten } from "./terminal.ts";
import type { ChatErsatz } from "./terminal.ts";
import { diensteRouten, type DiensteErsatz } from "./dienste.ts";
import { nutzungRouten, type NutzungErsatz } from "./nutzung.ts";
import { diktatRouten, type DiktatErsatz } from "./diktat.ts";
import { archivRouten } from "./archiv.ts";
import { einstellungenRouten, ladePfade, leseFernHost } from "./einstellungen.ts";
import { skillRouten } from "./skills.ts";
import { UUID, bilderOrdner, bildPfad } from "./bild.ts";
import { bildName } from "./chat.ts";
import { typAusBytes } from "../web/src/terminal/chat-typen.ts";

/** Genau diese Dateien sind ohne Anmeldung lesbar */
const OHNE_SCHLUESSEL = new Set(["/manifest.webmanifest", "/symbol-192.png", "/symbol-512.png"]);

export interface Optionen { port?: number; token?: string; devPorts?: number[]; leise?: boolean; vorwaermen?: boolean; chat?: ChatErsatz; dienste?: DiensteErsatz; nutzung?: NutzungErsatz; diktat?: DiktatErsatz }

export async function baueServer(opt: Optionen = {}) {
  const port = opt.port ?? 3250;
  const token = opt.token ?? neuesToken();
  const erlaubt = erlaubteHosts([port, ...(opt.devPorts ?? [5250])]);
  // Eingestellte Pfade gelten, bevor der erste Scan läuft
  await ladePfade();
  const fern = await leseFernHost();
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  // Bilder im Chat gehen als base64 durch den WebSocket: 10 Bilder je höchstens 5 MiB sind zusammen rund 70 MB base64, dazu Luft für den Text: 80 MiB (ws-Standard wären 100 MiB)
  await app.register(fastifyWebsocket, { options: { maxPayload: 80 * 1024 * 1024 } });

  // 1. Host gegen DNS-Rebinding, 2. Origin bei Schreibzugriffen und WebSocket, 3. Token
  app.addHook("onRequest", async (req, reply) => {
    const vonFern = istFern(req.headers.host, fern);
    if (!vonFern && !hostErlaubt(req.headers.host, erlaubt)) return reply.code(403).send({ fehler: "Fremder Host" });
    const schreibend = req.method !== "GET" && req.method !== "HEAD";
    const ws = req.headers.upgrade?.toLowerCase() === "websocket";
    // Über den Fernzugriff zählt nur die eigene https-Adresse, lokal nur die lokalen
    const herkunftOk = vonFern ? !req.headers.origin || req.headers.origin === `https://${fern}` : originErlaubt(req.headers.origin, erlaubt);
    if ((schreibend || ws) && !herkunftOk) return reply.code(403).send({ fehler: "Fremde Herkunft" });
    if (req.url.startsWith("/api/anmelden")) return;
    // Symbole und Manifest holt der Browser beim Ablegen auf dem Startbildschirm ohne Cookie; sie verraten nichts
    if (req.method === "GET" && OHNE_SCHLUESSEL.has(req.url)) return;
    if (!tokenStimmt(token, leseCookie(req.headers.cookie))) {
      if (req.url.startsWith("/api/")) return reply.code(401).send({ fehler: "Nicht angemeldet. Öffne Claude HQ über start.bat." });
      return reply.code(401).type("text/html; charset=utf-8").send(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Claude HQ</title><body style="background:#0a0f1e;color:#e6ecff;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><div style="padding:24px"><h1 style="font-weight:500">Claude HQ ist gesperrt</h1><p style="color:#8a96b8">${vonFern ? "Die Anmeldung auf diesem Gerät fehlt oder ist abgelaufen. Du brauchst einen neuen Anmeldelink vom PC." : "Öffne Claude HQ über <b>start.bat</b>, der Link dort enthält den Zugangsschlüssel."}</p></div>`,
      );
    }
  });

  app.get("/api/anmelden", async (req, reply) => {
    const t = (req.query as { t?: string }).t;
    if (!tokenStimmt(token, t)) return reply.code(401).send({ fehler: "Falscher Schlüssel" });
    reply.header("set-cookie", cookieSetzen(token, istFern(req.headers.host, fern))).header("cache-control", "no-store");
    return reply.redirect("/");
  });

  // Gesamtstand: ein Scan dauert rund 2,5 s. Ausgeliefert wird immer der letzte fertige Stand; ist er älter als
  // 15 s, frischt ein Scan im Hintergrund auf. Nur `frisch` (nach eigenem Speichern) wartet auf einen neuen Scan.
  let fertig: { zeit: number; daten: Gesamtstand } | null = null;
  let laeuft: Promise<Gesamtstand> | null = null;
  // Fassung der Pfade: ein Scan, der vor einer Pfadänderung begann, darf den Stand danach nicht mehr füllen
  let fassung = 0;
  const scan = () => {
    const meine = fassung;
    const p: Promise<Gesamtstand> = gesamtstand()
      .then((daten) => { if (meine === fassung) fertig = { zeit: Date.now(), daten }; return daten; })
      .finally(() => { if (laeuft === p) laeuft = null; });
    laeuft = p;
    return p;
  };
  const veraltet = () => { if (fertig) fertig.zeit = 0; };
  // Nach einer Pfadänderung ist der alte Stand falsch, nicht nur alt: nichts davon wird mehr ausgeliefert
  const verwerfen = () => { fassung++; fertig = null; laeuft = null; };
  const holeStand = async (frisch = false): Promise<Gesamtstand> => {
    if (frisch) return scan();
    if (!fertig) return laeuft ?? scan();
    if (Date.now() - fertig.zeit > 15_000 && !laeuft) scan().catch(() => {});
    return fertig.daten;
  };
  if (opt.vorwaermen) scan().catch(() => {});
  app.get("/api/stand", async (req) => holeStand((req.query as { frisch?: string }).frisch === "1"));

  const fehlerAntwort = (reply: FastifyReply, e: unknown) => {
    if (e instanceof Konflikt) return reply.code(409).send({ fehler: e.message, aktuell: e.aktuell });
    if (e instanceof PfadFehler) return reply.code(e.status).send({ fehler: e.message });
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return reply.code(404).send({ fehler: "Datei nicht gefunden" });
    return reply.code(500).send({ fehler: (e as Error)?.message ?? "Unbekannter Fehler" });
  };
  const pfadAus = (req: FastifyRequest) => String((req.query as { pfad?: string }).pfad ?? "");

  app.get("/api/datei", async (req, reply) => {
    try { return await lese(pfadAus(req)); } catch (e) { return fehlerAntwort(reply, e); }
  });
  app.put("/api/datei", async (req, reply) => {
    const b = (req.body ?? {}) as { pfad?: string; inhalt?: string; basis?: string | null };
    try {
      const r = await schreibe(String(b.pfad ?? ""), b.inhalt as string, b.basis ?? null);
      veraltet();
      return r;
    } catch (e) { return fehlerAntwort(reply, e); }
  });
  app.get("/api/datei/verlauf", async (req, reply) => {
    try { return await verlauf(pfadAus(req)); } catch (e) { return fehlerAntwort(reply, e); }
  });
  app.get("/api/datei/sicherung", async (req, reply) => {
    try { return await sicherungLesen(pfadAus(req), String((req.query as { id?: string }).id ?? "")); } catch (e) { return fehlerAntwort(reply, e); }
  });
  app.post("/api/datei/wiederherstellen", async (req, reply) => {
    const b = (req.body ?? {}) as { pfad?: string; id?: string; basis?: string | null };
    try {
      const r = await wiederherstellen(String(b.pfad ?? ""), String(b.id ?? ""), b.basis ?? null);
      veraltet();
      return r;
    } catch (e) { return fehlerAntwort(reply, e); }
  });

  // Volltextsuche über alle bekannten Dateien (nur die aus dem Inventar, also nur erlaubte Pfade)
  app.get("/api/suche", async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").trim().toLowerCase();
    if (q.length < 2) return [];
    const s = await holeStand();
    const treffer: string[] = [];
    await Promise.all(s.dateien.filter((d) => !d.nurLesen).map(async (d) => {
      try { if ((await fs.readFile(d.pfad, "utf8")).toLowerCase().includes(q)) treffer.push(d.pfad); } catch {}
    }));
    return treffer;
  });

  // Live-Sitzungen per SSE: jede Sekunde prüfen, nur bei Änderung senden, Puls alle 15 s gegen Proxy-Abbrüche
  app.get("/api/live", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    let letzte = "";
    let aus = false;
    const runde = async () => {
      if (aus) return;
      try {
        const live = await liveRunde();
        const text = JSON.stringify(live);
        if (text !== letzte) { letzte = text; res.write(`event: live\ndata: ${text}\n\n`); }
      } catch {}
      if (!aus) zeitgeber = setTimeout(runde, 1000);
    };
    let zeitgeber = setTimeout(runde, 0);
    const puls = setInterval(() => res.write(": puls\n\n"), 15_000);
    res.on("close", () => { aus = true; clearTimeout(zeitgeber); clearInterval(puls); });
  });

  // Subagenten einer Sitzung, für die Team-Seitenleiste am Claude-Tab
  app.get("/api/team/sitzung/:id", async (req) => {
    const id = (req.params as { id: string }).id;
    const [laeufe, kopf] = await Promise.all([laeufeDerSitzung(id), kopfDerSitzung(id)]);
    return { laeufe, kopf };
  });
  // Erzeugte Bilder (hinter der Token-Prüfung oben). Nur UUID, Pfad per realpath im Bilderordner, Typ aus den Magic Bytes
  app.get("/api/bilder/:id", async (req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(400).send({ fehler: "Ungültige Bild-ID" });
    let daten: Buffer;
    try {
      const echt = await fs.realpath(bildPfad(id));
      const ordner = await fs.realpath(bilderOrdner());
      if (path.dirname(echt) !== ordner) return reply.code(404).send({ fehler: "Bild nicht gefunden" });
      daten = await fs.readFile(echt);
    } catch { return reply.code(404).send({ fehler: "Bild nicht gefunden" }); }
    const typ = typAusBytes(daten.subarray(0, 12));
    if (typ !== "image/png" && typ !== "image/jpeg" && typ !== "image/webp") return reply.code(404).send({ fehler: "Bild nicht gefunden" });
    reply.header("cache-control", "private, max-age=31536000, immutable").header("x-content-type-options", "nosniff").type(typ);
    if ((req.query as { download?: string }).download === "1") {
      const ende = typ === "image/jpeg" ? "jpg" : typ === "image/webp" ? "webp" : "png";
      reply.header("content-disposition", `attachment; filename="${bildName((req.query as { name?: string }).name)}.${ende}"`);
    }
    return reply.send(daten);
  });
  await terminalRouten(app, { wurzeln, chat: opt.chat });
  await diensteRouten(app, { ersatz: opt.dienste });
  await nutzungRouten(app, { ersatz: opt.nutzung });
  // register statt Aufruf: der Audio-Parser gilt so nur für diese Routen
  await app.register(diktatRouten, { ersatz: opt.diktat });
  await archivRouten(app, { nachAenderung: veraltet });
  await einstellungenRouten(app, { nachAenderung: verwerfen });
  await skillRouten(app, { nachAenderung: veraltet });

  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, prefix: "/", maxAge: 0 });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api/") ? reply.code(404).send({ fehler: "Unbekannt" }) : reply.sendFile("index.html")));
  }

  return { app, token, port };
}

// Direkt gestartet: lauschen, Anmeldelink ausgeben, mit --oeffnen den Browser öffnen
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.HQ_PORT ?? 3250);
  const { app, token } = await baueServer({ port, token: process.env.HQ_TOKEN || await bleibendesToken(), vorwaermen: true });
  await app.listen({ host: "127.0.0.1", port });
  const basis = process.argv.includes("--dev") ? "http://127.0.0.1:5250" : `http://127.0.0.1:${port}`;
  const link = `${basis}/api/anmelden?t=${token}`;
  await fs.mkdir(wurzeln().hq, { recursive: true });
  await fs.writeFile(path.join(wurzeln().hq, "anmelden.txt"), link + "\n", { mode: 0o600 });
  console.log(`Claude HQ läuft auf http://127.0.0.1:${port}`);
  console.log(`Anmelden: ${link}`);
  if (process.argv.includes("--oeffnen")) spawn("cmd", ["/c", "start", "", link], { detached: true, stdio: "ignore" }).unref();
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { app.close().finally(() => process.exit(0)); });
}

export { COOKIE };
