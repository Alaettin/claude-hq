import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { hoeheVerfolgen } from "./handy.ts";
import { App } from "./App.tsx";

hoeheVerfolgen();
createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
