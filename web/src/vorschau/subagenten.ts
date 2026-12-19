// Beispielverlauf mit Subagenten für die Vorschau: laufende, fertige, fehlgeschlagene und verschachtelte Karten
// sowie eine Freigabe, die ein Subagent stellt (sie muss oben im Verlauf stehen, nicht in der Karte).
import type { ChatEintrag } from "../terminal/chat-typen.ts";

const BASIS = new Date(2026, 11, 19, 14, 2).getTime();
const min = (m: number, s = 0) => BASIS + m * 60_000 + s * 1000;
const ORDNER = "C:\\Users\\alaet\\OneDrive\\Desktop\\Arbeit\\Claude\\claude-hq";
const OHNE = { werkzeugId: null, ohneKuerzel: false, pfad: null, antworten: null };

const AUSGABE = Array.from({ length: 34 }, (_, i) => `web/src/terminal/datei-${String(i + 1).padStart(2, "0")}.tsx:${10 + i}:  const modus = MODUS[zustand.modus]; // Treffer ${i + 1}`).join("\n");

export function szenarioS(): ChatEintrag[] {
  return [
    { id: "n1", art: "nutzer", zeit: min(0), text: "Setz Teil B um. Die Suche nach den Modus-Farben und die Prüfung laufen parallel." },
    { id: "t1", art: "text", zeit: min(0, 6), text: "Ich teile das auf: Der **umsetzer** baut die Oberfläche, der **erkunder** sucht die Fundstellen, danach prüft der **pruefer**.", fertig: true },

    // Läuft, mit Schritten, einem verschachtelten Subagenten und einer offenen Freigabe
    { id: "ag1", art: "werkzeug", zeit: min(0, 10), name: "Agent", eingabe: {
      subagent_type: "umsetzer", model: "sonnet", description: "HQ Teil B: Oberfläche bauen",
      prompt: "Setze Abschnitt B des Plans um.\n\n1. Terminal-Ansicht auf volle Breite und Höhe.\n2. Modell und Modus als klare Statusanzeige in der Eingabe.\n3. Subagenten als ruhige Karten statt Durchlauf.\n\nÄndere nichts am Server. Prüfe mit npm run typecheck.",
    }, ergebnis: null, fehler: false, fertig: false },
    { id: "ag1-t", art: "text", zeit: min(0, 14), eltern: "ag1", text: "Ich lese zuerst die Eingabe und die Tabelle der Modi.", fertig: true },
    { id: "ag1-r", art: "werkzeug", zeit: min(0, 16), eltern: "ag1", name: "Read", eingabe: { file_path: `${ORDNER}\\web\\src\\terminal\\ChatEingabe.tsx` }, ergebnis: "1\t// Eingabe unten im Chat\n2\t…", fehler: false, fertig: true },
    { id: "ag1-g", art: "werkzeug", zeit: min(0, 30), eltern: "ag1", name: "Grep", eingabe: { pattern: "MODUS\\[", path: `${ORDNER}\\web\\src` }, ergebnis: AUSGABE, fehler: false, fertig: true },
    { id: "ag1-e", art: "werkzeug", zeit: min(1), eltern: "ag1", name: "Edit", eingabe: {
      file_path: `${ORDNER}\\web\\src\\terminal\\ChatEingabe.tsx`,
      old_string: "  auto: { wort: \"Auto\", farbe: \"var(--color-glut)\" },",
      new_string: "  auto: { wort: \"Auto\", folge: \"entscheidet selbst\", farbe: \"var(--color-glut)\" },",
    }, ergebnis: "The file has been updated successfully.", fehler: false, fertig: true },
    // Verschachtelt: der Umsetzer holt sich selbst einen Prüfer
    { id: "ag4", art: "werkzeug", zeit: min(1, 20), eltern: "ag1", name: "Agent", eingabe: {
      subagent_type: "pruefer", model: "opus", description: "Tastaturbedienung der Auswahl prüfen",
      prompt: "Prüfe, ob Pfeiltasten, Enter und Esc in der Modus-Auswahl funktionieren.",
    }, ergebnis: null, fehler: false, fertig: false },
    { id: "ag4-r", art: "werkzeug", zeit: min(1, 24), eltern: "ag4", name: "Bash", eingabe: { command: "npx playwright test auswahl.spec.ts" }, ergebnis: null, fehler: false, fertig: false },
    { id: "ag1-b", art: "werkzeug", zeit: min(1, 40), eltern: "ag1", name: "Bash", eingabe: { command: "git stash && npm run typecheck && git stash pop" }, ergebnis: null, fehler: false, fertig: false },
    // Freigabe des Subagenten: steht oben im Verlauf und nennt die Rolle
    { id: "f-ag1", art: "freigabe", zeit: min(1, 41), eltern: "ag1", werkzeug: "Bash", eingabe: { command: "git stash && npm run typecheck && git stash pop" },
      titel: null, beschreibung: "Legt Änderungen kurz beiseite, um den Stand davor zu prüfen.", immerMoeglich: false, antwort: null, ...OHNE, werkzeugId: "ag1-b" },

    // Fertig, mit Ergebnis in Markdown
    { id: "ag2", art: "werkzeug", zeit: min(0, 12), name: "Agent", eingabe: {
      subagent_type: "erkunder", model: "haiku", description: "Fundstellen der Modus-Farben suchen",
      prompt: "Suche alle Stellen, an denen die Farbe eines Chat-Modus verwendet wird. Nur lesen, nichts ändern.",
    }, ergebnis: "Die Farbe kommt an **drei Stellen** vor:\n\n- `ChatEingabe.tsx`: Tabelle `MODUS`\n- `Bereich.tsx`: Marke am Tab\n- `Chat.tsx`: Ansage für Screenreader\n\nKeine weitere Fundstelle in `web/src`.", fehler: false, fertig: true },
    { id: "ag2-g", art: "werkzeug", zeit: min(0, 15), eltern: "ag2", name: "Grep", eingabe: { pattern: "farbe", path: `${ORDNER}\\web\\src\\terminal` }, ergebnis: AUSGABE, fehler: false, fertig: true },
    { id: "ag2-r", art: "werkzeug", zeit: min(0, 20), eltern: "ag2", name: "Read", eingabe: { file_path: `${ORDNER}\\web\\src\\terminal\\Bereich.tsx` }, ergebnis: "…", fehler: false, fertig: true },

    // Fehlgeschlagen
    { id: "ag3", art: "werkzeug", zeit: min(0, 40), name: "Agent", eingabe: {
      subagent_type: "gutachter", model: "opus", description: "Sicherheitsprüfung des Zwischenrufs",
      prompt: "Prüfe den Zwischenruf auf Lücken.",
    }, ergebnis: "Abbruch: Der Subagent hat sein Zeitlimit erreicht, bevor er ein Ergebnis hatte.", fehler: true, fertig: true },
    { id: "ag3-r", art: "werkzeug", zeit: min(0, 44), eltern: "ag3", name: "Read", eingabe: { file_path: `${ORDNER}\\server\\chat.ts` }, ergebnis: "File does not exist.", fehler: true, fertig: true },
  ];
}
