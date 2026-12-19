// Start für das Desktop-Symbol: läuft HQ schon, nur den Browser öffnen; sonst bei Bedarf die
// Oberfläche bauen und den Server in diesem Fenster starten. Fenster schließen beendet HQ.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.HQ_PORT ?? 3250);
const node = process.execPath;

const belegt = () => new Promise((ok) => {
  const s = net.connect(PORT, "127.0.0.1");
  s.once("connect", () => { s.destroy(); ok(true); });
  s.once("error", () => ok(false));
});

function oeffnen() {
  // Schlüssel bleibt über Neustarts gleich, siehe server/sicherheit.ts
  const datei = path.join(os.homedir(), ".claude-hq", "schluessel");
  const t = fs.existsSync(datei) ? fs.readFileSync(datei, "utf8").trim() : "";
  const ziel = t ? `http://127.0.0.1:${PORT}/api/anmelden?t=${t}` : `http://127.0.0.1:${PORT}/`;
  spawn("cmd", ["/c", "start", "", ziel], { detached: true, stdio: "ignore" }).unref();
}

// Jüngste Änderung unter den Quellen der Oberfläche
function juengste(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  return Math.max(st.mtimeMs, ...fs.readdirSync(p).map((n) => juengste(path.join(p, n))));
}

if (await belegt()) {
  console.log("Claude HQ läuft schon, öffne den Browser.");
  oeffnen();
  process.exit(0);
}

const index = path.join(wurzel, "dist", "index.html");
const quellen = Math.max(juengste(path.join(wurzel, "web")), juengste(path.join(wurzel, "vite.config.ts")));
if (!fs.existsSync(index) || fs.statSync(index).mtimeMs < quellen) {
  console.log("Baue die Oberfläche, das dauert beim ersten Mal etwas ...");
  const b = spawnSync(node, [path.join(wurzel, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: wurzel, stdio: "inherit" });
  if (b.status !== 0) { console.error("Bauen fehlgeschlagen."); process.exit(1); }
}

console.log("Claude HQ startet. Dieses Fenster offen lassen; schließen beendet HQ und alle Terminals.\n");
const server = spawn(node, [path.join(wurzel, "node_modules", "tsx", "dist", "cli.mjs"), "server/index.ts", "--oeffnen"], { cwd: wurzel, stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));
