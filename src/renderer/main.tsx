import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { installQuitDrafts, registerQuitDraft } from "./quit-drafts";
import { flushVolatileAiTextDrafts } from "./ai-text-edit-draft";
import { ManagedBackupProgress } from "./ManagedBackupSettings";
import "./styles.css";
import "./theme-light.css";
import "./ios27-shell.css";
import "./conversations.css";
import "./studio-layout.css";

const savedTheme = localStorage.getItem("xinying:theme");
document.documentElement.dataset.theme = savedTheme === "dark" ? "dark" : "light";
installQuitDrafts(window.xinying.lifecycle, document.getElementById("root")!);
registerQuitDraft(() => flushVolatileAiTextDrafts(localStorage));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
    <ManagedBackupProgress />
  </React.StrictMode>,
);
