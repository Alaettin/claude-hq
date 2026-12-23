# Claude HQ

Lokales Kommandozentrum für Claude-Dateien (CLAUDE.md, Memory, Skills, Settings), Terminals,
Sitzungen und Optimierung. Läuft nur auf diesem Rechner unter `http://127.0.0.1:3250`, vom Handy aus
über `tailscale serve` (Name in `fernHost`, `~/.claude-hq/einstellungen.json`), nie über Funnel.
Ziel, Entscheidungen und Stolperfallen stehen in der Outline-Akte `13 Claude HQ`
(`01 Projekte` → `01 Privat`), dieses Dokument hält nur fest, was beim Code täglich greift.

## Aufbau

| Ort | Inhalt |
|---|---|
| `server/index.ts` | Fastify-Server, Routen, Anmeldung per Schlüssel-Cookie, Gesamtstand mit 15-s-Cache |
| `server/stand.ts` | fasst alle Scanner zum Gesamtstand zusammen (`/api/stand`) |
| `server/inventar.ts`, `projekte.ts` | Dateien unter `~/.claude` und Projektordner unter `Arbeit/Claude` samt Git-Stand |
| `server/befunde/` | Prüfungen (Memory, Texte, Rechte, Team, Aufräumen), je eine `Pruefung` |
| `server/sitzungen/` | Live-Sitzungen und Verlauf aus den JSONL-Dateien von Claude Code |
| `server/archiv*.ts` | Archivieren und Wiederherstellen von Projekten, Memory, Skills |
| `server/chat.ts`, `terminal.ts`, `bild.ts` | Chat über das Agent-SDK, node-pty-Terminals, Bilder über Codex CLI |
| `server/diktat.ts` | Diktat: Aufnahme aus dem Browser lokal in Text (ffmpeg, `whisper-cli` je Aufnahme), Browserseite in `web/src/terminal/diktat.ts` |
| `web/src/` | React 19, Tailwind 4; `ansichten/` je Seite, `daten.ts` holt Stand und Live-SSE |
| `test/` | Vitest, eine Datei je Bereich |

## Harte Regeln

1. **Tests nie gegen die echten Dateien.** `CLAUDE_HQ_HOME` und `CLAUDE_HQ_ARBEIT` zeigen in Tests auf
   Temp-Ordner (`server/pfade.ts`), sonst schreibt die Suite in `~/.claude`.
2. **Claude nur über das Abo**, nie über API-Schlüssel; der Chat läuft über das Agent-SDK, Bilder über
   Codex CLI (`server/bild.ts`).
3. **Nichts Geheimes ausliefern.** MCP-Ziele, Header und Adressen laufen durch `maskiereArgumente` und
   `zielHttp` (`server/stand.ts`); Remote-URLs nur ohne Zugangsdaten (`repoSeite` in `server/projekte.ts`).
4. **Pixelbüro gehört nicht hinein**, es bleibt ein eigenes Projekt.
5. Oberflächentexte Deutsch, keine Gedankenstriche.
6. **Jede Ansicht muss am Handy gehen** (393 px): Anpassungen mit der Variante `handy:`, in TypeScript
   `useHandy()`; Listen mit Detail nutzen `design/detail.tsx`, Dialoge von unten `design/blatt.tsx`.

## Befehle

```
npm install
npm run dev         # Server (tsx watch) und Vite zusammen
npm test            # Vitest, ganze Suite
npm run typecheck
npm run build       # Oberfläche nach dist/
npm start           # Server ohne Watch, liefert dist/ aus
npm run diktat:einrichten   # einmalig: Whisper und Modelle nach ~/.claude-hq/whisper (1,3 GB)
start.bat           # Desktop-Start: läuft HQ schon, nur Browser öffnen, sonst bauen und starten
```

Port per `HQ_PORT` (Standard 3250). Der Anmeldeschlüssel liegt in `~/.claude-hq/schluessel`,
`start.bat` öffnet den Browser damit.

## Deployment

Keins. HQ läuft nur lokal. Nach Serveränderungen den laufenden Server neu starten, die
Oberfläche lädt den Stand alle zwei Minuten nach.
