// Kleiner JSON-Positionsleser: findet im Text die Spannen, die man gezielt ersetzen will, ohne die Datei neu zu serialisieren.
// Setzt gültiges JSON voraus (der Aufrufer hat den Text vorher mit JSON.parse geprüft).

export class SpannenFehler extends Error {}

export interface Eintrag { schluessel: string; schluesselStart: number; wertStart: number; wertEnde: number }
export interface ObjektSpanne { start: number; ende: number; eintraege: Eintrag[] }

const leer = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r";
function ohneLeer(t: string, i: number) {
  while (i < t.length && leer(t[i])) i++;
  return i;
}
// Index hinter der Zeichenkette, die bei i mit " beginnt
function stringEnde(t: string, i: number) {
  for (i++; i < t.length; i++) {
    if (t[i] === "\\") i++;
    else if (t[i] === '"') return i + 1;
  }
  throw new SpannenFehler("Zeichenkette ohne Ende");
}
// Index hinter dem Wert, der bei i beginnt
function wertEnde(t: string, i: number): number {
  const c = t[i];
  if (c === '"') return stringEnde(t, i);
  if (c === "{" || c === "[") {
    let tiefe = 0;
    for (; i < t.length; i++) {
      const z = t[i];
      if (z === '"') { i = stringEnde(t, i) - 1; continue; }
      if (z === "{" || z === "[") tiefe++;
      else if (z === "}" || z === "]") { tiefe--; if (tiefe === 0) return i + 1; }
    }
    throw new SpannenFehler("Klammer ohne Ende");
  }
  while (i < t.length && !leer(t[i]) && t[i] !== "," && t[i] !== "}" && t[i] !== "]") i++;
  return i;
}

export function leseObjekt(t: string, start: number): ObjektSpanne {
  if (t[start] !== "{") throw new SpannenFehler("Objekt erwartet");
  const eintraege: Eintrag[] = [];
  let i = ohneLeer(t, start + 1);
  while (t[i] !== "}") {
    if (t[i] !== '"') throw new SpannenFehler("Schlüssel erwartet");
    const ke = stringEnde(t, i);
    const schluessel = JSON.parse(t.slice(i, ke)) as string;
    let v = ohneLeer(t, ke);
    if (t[v] !== ":") throw new SpannenFehler("Doppelpunkt erwartet");
    v = ohneLeer(t, v + 1);
    const ve = wertEnde(t, v);
    eintraege.push({ schluessel, schluesselStart: i, wertStart: v, wertEnde: ve });
    i = ohneLeer(t, ve);
    if (t[i] === ",") i = ohneLeer(t, i + 1);
    else if (t[i] !== "}") throw new SpannenFehler("Komma oder Klammer erwartet");
  }
  return { start, ende: i + 1, eintraege };
}

export interface Ersatz { start: number; ende: number; text: string }

function einzigerEintrag(o: ObjektSpanne, name: string): Eintrag | null {
  const t = o.eintraege.filter((e) => e.schluessel === name);
  if (t.length > 1) throw new SpannenFehler(`Der Schlüssel "${name}" kommt doppelt vor`);
  return t[0] ?? null;
}

// Für alle Projektschlüssel, die `passt` bejaht: Spanne des Felds `feld` (Wert ersetzen) oder Einfügestelle (Feld fehlt).
export function planeFeldSetzen(
  text: string, passt: (schluessel: string) => boolean, feld: string, neueListe: (alt: unknown[]) => unknown[] | null,
): Ersatz[] {
  const basis = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const wurzel = leseObjekt(text, ohneLeer(text, basis));
  const pe = einzigerEintrag(wurzel, "projects");
  if (!pe || text[pe.wertStart] !== "{") return [];
  const projekte = leseObjekt(text, pe.wertStart);
  const gesehen = new Set<string>();
  const ersatz: Ersatz[] = [];
  for (const e of projekte.eintraege) {
    if (!passt(e.schluessel)) continue;
    if (gesehen.has(e.schluessel)) throw new SpannenFehler("Ein Projektschlüssel kommt doppelt vor");
    gesehen.add(e.schluessel);
    if (text[e.wertStart] !== "{") continue;
    const obj = leseObjekt(text, e.wertStart);
    const f = einzigerEintrag(obj, feld);
    let alt: unknown[] = [];
    if (f) {
      const wert: unknown = JSON.parse(text.slice(f.wertStart, f.wertEnde));
      if (Array.isArray(wert)) alt = wert;
    }
    const neu = neueListe(alt);
    if (neu === null) continue;
    const json = JSON.stringify(neu);
    if (f) { ersatz.push({ start: f.wertStart, ende: f.wertEnde, text: json }); continue; }
    const kopf = `${JSON.stringify(feld)}: ${json}`;
    if (obj.eintraege.length) {
      const lead = text.slice(obj.start + 1, obj.eintraege[0].schluesselStart);
      ersatz.push({ start: obj.start + 1, ende: obj.start + 1, text: `${lead}${kopf},` });
    } else {
      ersatz.push({ start: obj.start + 1, ende: obj.start + 1, text: kopf });
    }
  }
  return ersatz;
}

// Wendet die Ersetzungen von hinten nach vorn an und prüft, dass außerhalb der Spannen kein Zeichen abweicht.
export function wendeAn(text: string, ersatz: Ersatz[]): string {
  const auf = [...ersatz].sort((a, b) => a.start - b.start);
  for (let i = 1; i < auf.length; i++) if (auf[i].start < auf[i - 1].ende) throw new SpannenFehler("Spannen überlappen");
  let neu = text;
  for (const e of [...auf].reverse()) neu = neu.slice(0, e.start) + e.text + neu.slice(e.ende);
  let alt = 0, n = 0;
  for (const e of auf) {
    const stueck = text.slice(alt, e.start);
    if (!neu.startsWith(stueck, n)) throw new SpannenFehler("Text außerhalb der Änderung wäre verändert");
    n += stueck.length + e.text.length;
    alt = e.ende;
  }
  if (neu.slice(n) !== text.slice(alt)) throw new SpannenFehler("Text außerhalb der Änderung wäre verändert");
  return neu;
}

// Wert an einem Pfad im Wurzelobjekt setzen (`wert` gegeben) oder den Eintrag entfernen (`wert` undefined).
// Fehlende Zwischenobjekte werden mit angelegt, neue Einträge kommen ans Ende des Objekts, Einzug wie beim ersten Eintrag.
// Liefert [], wenn nichts zu tun ist (Wert gleich oder zu entfernender Eintrag fehlt).
export function planePfadSetzen(text: string, pfad: string[], wert: unknown): Ersatz[] {
  if (!pfad.length) throw new SpannenFehler("Pfad fehlt");
  const basis = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let obj = leseObjekt(text, ohneLeer(text, basis));
  for (let i = 0; i < pfad.length; i++) {
    const e = einzigerEintrag(obj, pfad[i]);
    const letzter = i === pfad.length - 1;
    if (!e) {
      if (wert === undefined) return [];
      let neu: unknown = wert;
      for (let j = pfad.length - 1; j > i; j--) neu = { [pfad[j]]: neu };
      return [einfuegen(text, obj, pfad[i], neu)];
    }
    if (letzter) {
      if (wert === undefined) return [entfernen(obj, obj.eintraege.indexOf(e))];
      const json = JSON.stringify(wert);
      if (json === undefined) throw new SpannenFehler("Wert lässt sich nicht als JSON schreiben");
      if (text.slice(e.wertStart, e.wertEnde) === json) return [];
      return [{ start: e.wertStart, ende: e.wertEnde, text: json }];
    }
    if (text[e.wertStart] !== "{") throw new SpannenFehler(`"${pfad[i]}" ist kein Objekt`);
    obj = leseObjekt(text, e.wertStart);
  }
  return [];
}

function einfuegen(text: string, obj: ObjektSpanne, schluessel: string, wert: unknown): Ersatz {
  const kopf = `${JSON.stringify(schluessel)}: ${JSON.stringify(wert)}`;
  if (!obj.eintraege.length) return { start: obj.start + 1, ende: obj.start + 1, text: kopf };
  const lead = text.slice(obj.start + 1, obj.eintraege[0].schluesselStart);
  const ende = obj.eintraege[obj.eintraege.length - 1].wertEnde;
  return { start: ende, ende, text: `,${lead}${kopf}` };
}

function entfernen(obj: ObjektSpanne, i: number): Ersatz {
  const e = obj.eintraege;
  // Einziger Eintrag: das Objekt wird leer
  if (e.length === 1) return { start: obj.start + 1, ende: obj.ende - 1, text: "" };
  // Nicht der letzte: bis zum Anfang des nächsten Schlüssels; der letzte: ab dem Ende des vorigen Werts
  if (i < e.length - 1) return { start: e[i].schluesselStart, ende: e[i + 1].schluesselStart, text: "" };
  return { start: e[i - 1].wertEnde, ende: e[i].wertEnde, text: "" };
}
