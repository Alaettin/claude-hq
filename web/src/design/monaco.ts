// Monaco lokal statt vom CDN laden, mit eigenen Workern und dem HQ-Farbschema.
import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";

self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) => (label === "json" ? new JsonWorker() : new EditorWorker()),
};

monaco.editor.defineTheme("hq", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "keyword.md", foreground: "9B7BFF", fontStyle: "bold" },
    { token: "string.link.md", foreground: "5EE6FF" },
    { token: "variable.md", foreground: "C9D2EE" },
    { token: "string.key.json", foreground: "9FD8FF" },
    { token: "string.value.json", foreground: "C6F3A6" },
    { token: "number.json", foreground: "FFB547" },
  ],
  colors: {
    "editor.background": "#0C1222",
    "editor.foreground": "#DCE3FA",
    "editorLineNumber.foreground": "#3A4563",
    "editorLineNumber.activeForeground": "#8A96B8",
    "editor.lineHighlightBackground": "#141C30",
    "editor.selectionBackground": "#2A4A6680",
    "editorCursor.foreground": "#5EE6FF",
    "editorIndentGuide.background1": "#1B2440",
    "editorWidget.background": "#111829",
    "diffEditor.insertedTextBackground": "#4BE3A126",
    "diffEditor.removedTextBackground": "#FF5C7A26",
    "diffEditor.insertedLineBackground": "#4BE3A114",
    "diffEditor.removedLineBackground": "#FF5C7A14",
    "scrollbarSlider.background": "#8CA0DC22",
    "scrollbarSlider.hoverBackground": "#8CA0DC44",
  },
});

loader.config({ monaco });

export const OPTIONEN = {
  fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
  fontSize: 13.5,
  lineHeight: 22,
  minimap: { enabled: false },
  wordWrap: "on" as const,
  scrollBeyondLastLine: false,
  renderLineHighlight: "line" as const,
  padding: { top: 16, bottom: 16 },
  smoothScrolling: true,
  automaticLayout: true,
  stickyScroll: { enabled: false },
  unicodeHighlight: { ambiguousCharacters: false },
};
