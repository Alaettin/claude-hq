// Stand eines Chat-Tabs und das Anwenden der Server-Nachrichten.
// Geänderte Einträge bekommen ein neues Objekt, alle anderen behalten ihres: So rendert React.memo nur, was sich bewegt hat.
import type { ChatEintrag, ChatVomServer, ChatZustand, WerkzeugEintrag } from "./chat-typen.ts";

export interface ChatStand {
  eintraege: ChatEintrag[];
  /** id → Position in eintraege */
  index: Map<string, number>;
  zustand: ChatZustand;
}

export type ChatOp = Extract<ChatVomServer, { typ: "chat" }>;

export const LEER: ChatStand = { eintraege: [], index: new Map(), zustand: { arbeitet: false, modell: "fable", modus: "default" } };

export function ausVerlauf(eintraege: ChatEintrag[], zustand: ChatZustand): ChatStand {
  return { eintraege: [...eintraege], index: new Map(eintraege.map((e, i) => [e.id, i])), zustand };
}

/** Wendet mehrere Operationen in einem Zug an: eine Kopie der Liste je Bündel, nicht je Stück */
export function anwenden(stand: ChatStand, ops: ChatOp[]): ChatStand {
  if (ops.length === 0) return stand;
  let eintraege = stand.eintraege;
  let index = stand.index;
  let zustand = stand.zustand;
  let kopiert = false;
  const kopie = () => { if (!kopiert) { eintraege = [...eintraege]; index = new Map(index); kopiert = true; } };

  for (const op of ops) {
    if (op.op === "zustand") { zustand = op.zustand; continue; }
    if (op.op === "neu") {
      kopie();
      const da = index.get(op.eintrag.id);
      if (da !== undefined) eintraege[da] = op.eintrag;
      else { index.set(op.eintrag.id, eintraege.length); eintraege.push(op.eintrag); }
      continue;
    }
    const i = index.get(op.id);
    if (i === undefined) continue;
    kopie();
    const alt = eintraege[i]!;
    if (op.op === "delta") {
      if (alt.art === "text" || alt.art === "denken") eintraege[i] = { ...alt, text: alt.text + op.text };
    } else {
      // art und id bleiben stehen, auch wenn der Server sie mitschickt
      eintraege[i] = { ...alt, ...op.felder, art: alt.art, id: alt.id } as ChatEintrag;
    }
  }
  return { eintraege, index, zustand };
}

/** Letzte Freigabe, auf die Claude noch wartet: nur sie nehmen Enter und Esc */
export function offeneFreigabe(eintraege: ChatEintrag[]) {
  for (let i = eintraege.length - 1; i >= 0; i--) {
    const e = eintraege[i]!;
    if (e.art === "freigabe" && e.antwort === null) return e;
  }
  return null;
}

export const SCHONFRIST_MS = 800;

/**
 * Darf Enter bei leerem Feld die offene Freigabe erlauben? Nur bewusst: kein gehaltenes Enter, nicht bei ohneKuerzel,
 * nicht für Fragen. Die Schonfrist zählt ab dem Moment, in dem diese Freigabe zum Ziel wurde (zielSeit), und ab dem
 * letzten wirksamen Enter (Nachricht abgeschickt oder Freigabe erlaubt), damit ein Doppeltipp nichts Weiteres freigibt.
 */
export function darfEnterFreigeben(p: {
  jetzt: number; zielSeit: number | undefined; letztesEnter: number | null; repeat: boolean; ohneKuerzel: boolean; werkzeug: string;
}): boolean {
  if (p.repeat || p.ohneKuerzel || p.werkzeug === "AskUserQuestion" || p.zielSeit === undefined) return false;
  if (p.jetzt - p.zielSeit < SCHONFRIST_MS) return false;
  return p.letztesEnter === null || p.jetzt - p.letztesEnter >= SCHONFRIST_MS;
}

/** tool_use-IDs, deren Freigabe noch offen ist: Die Werkzeugzeile zeigt den Inhalt dann nicht doppelt */
export function wartendeWerkzeuge(eintraege: ChatEintrag[]) {
  const ids = new Set<string>();
  for (const e of eintraege) if (e.art === "freigabe" && e.antwort === null && e.werkzeugId) ids.add(e.werkzeugId);
  return ids;
}

// Subagenten: Einträge mit `eltern` (tool_use-ID des Agent-Aufrufs) laufen nicht einzeln durch den Verlauf,
// sondern hängen unter der Karte ihres Aufrufs.

/** Ein Eintrag mit allem, was darunter hängt */
export interface Knoten {
  e: ChatEintrag;
  /** Schritte eines Subagenten, in der Reihenfolge des Verlaufs (nur bei Agent-Aufrufen gefüllt) */
  kinder: Knoten[];
  /** Offene Freigaben aus diesem Subagenten und allen darunter: Sie stehen oben im Verlauf, die Karte zeigt nur, dass sie wartet */
  fragt: number;
  /** Nur bei Freigaben aus einem Subagenten: welche Rolle fragt */
  von: string | null;
}

/** Letzter Schritt eines Subagenten, in dem er seinen Bericht abgibt (Claude Code: SubagentHandback, eingabe.message) */
export const istHandback = (e: ChatEintrag): e is WerkzeugEintrag =>
  e.art === "werkzeug" && e.name === "SubagentHandback" && typeof e.eingabe?.message === "string" && e.eingabe.message.trim() !== "";

/** Der echte Bericht eines Subagenten aus seinen Schritten, sonst null (dann gilt das tool_result des Agent-Aufrufs) */
export function agentBericht(kinder: Knoten[]): string | null {
  for (let i = kinder.length - 1; i >= 0; i--) {
    const e = kinder[i]!.e;
    if (istHandback(e)) return String(e.eingabe!.message).trim();
  }
  return null;
}

export const istAgentAufruf = (e: ChatEintrag): e is WerkzeugEintrag => e.art === "werkzeug" && (e.name === "Agent" || e.name === "Task");

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Rolle, Modell, Titel und Auftrag aus der Eingabe des Agent-Aufrufs; fehlt etwas, bleibt es leer statt erfunden */
export function agentInfo(e: WerkzeugEintrag) {
  const ein = e.eingabe ?? {};
  return {
    rolle: text(ein.subagent_type) || "Subagent",
    modell: text(ein.model) || null,
    titel: text(ein.description),
    auftrag: text(ein.prompt),
  };
}

/**
 * Ordnet die flache Liste zu einem Baum: Subagenten-Schritte wandern unter ihren Agent-Aufruf.
 * Nichts verschwindet: Freigaben bleiben immer oben, Einträge ohne auffindbaren Eltern-Eintrag
 * (aus dem Puffer gefallen) und Einträge in einem Kreis ebenso.
 */
export function gruppiere(eintraege: ChatEintrag[]): Knoten[] {
  const da = new Map<string, ChatEintrag>();
  for (const e of eintraege) da.set(e.id, e);
  const elternVon = (e: ChatEintrag): string | null => {
    const p = e.eltern;
    return p && p !== e.id && da.has(p) ? p : null;
  };
  const imKreis = (e: ChatEintrag) => {
    const gesehen = new Set([e.id]);
    for (let p = elternVon(e); p; p = elternVon(da.get(p)!)) {
      if (gesehen.has(p)) return true;
      gesehen.add(p);
    }
    return false;
  };

  const knoten = new Map<string, Knoten>();
  for (const e of eintraege) knoten.set(e.id, { e, kinder: [], fragt: 0, von: null });
  const oben: Knoten[] = [];
  for (const e of eintraege) {
    const k = knoten.get(e.id)!;
    const p = e.art === "freigabe" ? null : imKreis(e) ? null : elternVon(e);
    if (p) knoten.get(p)!.kinder.push(k); else oben.push(k);
    if (e.art !== "freigabe" || !e.eltern) continue;
    const agent = da.get(e.eltern);
    k.von = agent && istAgentAufruf(agent) ? agentInfo(agent).rolle : "Subagent";
    if (e.antwort !== null) continue;
    const gesehen = new Set<string>([e.id]);
    for (let a = elternVon(e); a && !gesehen.has(a); a = elternVon(da.get(a)!)) { gesehen.add(a); knoten.get(a)!.fragt++; }
  }
  return oben;
}

/** Werkzeug-Aufrufe in einem Zweig, auch die verschachtelter Subagenten */
export function zaehleSchritte(kinder: Knoten[]): number {
  let n = 0;
  for (const k of kinder) n += (k.e.art === "werkzeug" && !istHandback(k.e) ? 1 : 0) + zaehleSchritte(k.kinder);
  return n;
}

/** Der Schritt, der gerade läuft: der tiefste noch unfertige, zuletzt begonnene */
export function laufenderSchritt(kinder: Knoten[]): ChatEintrag | null {
  for (let i = kinder.length - 1; i >= 0; i--) {
    const k = kinder[i]!;
    const tiefer = laufenderSchritt(k.kinder);
    if (tiefer) return tiefer;
    if ((k.e.art === "werkzeug" || k.e.art === "text" || k.e.art === "denken") && !k.e.fertig && !istHandback(k.e)) return k.e;
  }
  return null;
}

/** Gleicher Inhalt: Die Karte rendert nur neu, wenn in ihrem Zweig etwas gewachsen ist */
export function gleicheKnoten(a: Knoten[], b: Knoten[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    return x.e === y.e && x.fragt === y.fragt && x.von === y.von && gleicheKnoten(x.kinder, y.kinder);
  });
}

/** IDs der Agent-Aufrufe über einem Eintrag, innerster zuerst (zum Aufklappen auf dem Weg zu einer verschachtelten Karte) */
export function vorfahren(eintraege: ChatEintrag[], id: string): string[] {
  const da = new Map(eintraege.map((e) => [e.id, e]));
  const weg: string[] = [];
  for (let e = da.get(id); e?.eltern && da.has(e.eltern) && !weg.includes(e.eltern) && e.eltern !== id; e = da.get(e.eltern)) weg.push(e.eltern);
  return weg;
}

/**
 * Welche Karte gehört zu einem Lauf der Team-Leiste? Mit tool_use-ID eindeutig. Ohne (ältere Läufe):
 * Rolle plus Beschreibung, der nr-te von `von` gleichartigen Läufen, vom Ende her gezählt, weil ältere aus dem Puffer gefallen sein können.
 */
export function findeKarte(eintraege: ChatEintrag[], ziel: { toolUseId?: string | null; rolle: string; beschreibung: string | null; nr: number; von: number }): string | null {
  if (ziel.toolUseId) {
    const da = eintraege.find((e) => e.id === ziel.toolUseId);
    if (da && istAgentAufruf(da)) return da.id;
  }
  const passend = eintraege.filter(istAgentAufruf).filter((e) => {
    const i = agentInfo(e);
    return (i.rolle === ziel.rolle || (i.rolle === "Subagent" && ziel.rolle === "general-purpose")) && i.titel === (ziel.beschreibung ?? "").trim();
  });
  const i = ziel.nr - (ziel.von - passend.length);
  return passend[i]?.id ?? null;
}
