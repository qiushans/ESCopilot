import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { CopilotOverlay } from "./Copilot";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {window.location.hash === "#overlay" ? <CopilotOverlay /> : <App />}
  </React.StrictMode>,
);
