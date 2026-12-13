import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import { ensureMobileXinyingBridge } from "./mobile-bridge";
import { App } from "./App";
import { installQuitDrafts, registerQuitDraft } from "./quit-drafts";
import { flushVolatileAiTextDrafts } from "./ai-text-edit-draft";
import { ManagedBackupProgress } from "./ManagedBackupSettings";
import { installLiquidInputTracking } from "./liquid-presentation";
import "./liqui/registry.css";
import "./styles.css";
import "./theme-light.css";
import "./ios27-shell.css";
import "./conversations.css";
import "./studio-layout.css";
import "./harness-glass-theme.css";
import "./liquid-foundation.css";
import "./liquid-studio.css";
import "./liquid-director.css";
import "./liquid-secondary-pages.css";
import "./suite-shell.css";
import "./suite-home.css";
import "./suite-director.css";
import "./suite-workbench.css";
import "./suite-results.css";
import "./liqui/product.css";
import "./mobile-iphone.css";
import "./floating-foundation.css";
import "./floating-shell.css";
import "./floating-navigation.css";
import "./floating-home.css";
import "./floating-director.css";
import "./floating-workbench.css";
import "./floating-results.css";
import "./floating-secondary.css";
import "./floating-manual-workbench.css";

ensureMobileXinyingBridge();
const savedTheme = localStorage.getItem("xinying:theme");
document.documentElement.dataset.theme = savedTheme === "dark" ? "dark" : "light";
document.documentElement.dataset.ui = "liquid";
document.documentElement.dataset.shell = "suite";
document.documentElement.dataset.design = "floating";
installLiquidInputTracking();
installQuitDrafts(window.xinying.lifecycle, document.getElementById("root")!);
registerQuitDraft(() => flushVolatileAiTextDrafts(localStorage));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user" transition={{ type: "spring", bounce: 0, duration: .28 }}><App /></MotionConfig>
    <ManagedBackupProgress />
  </React.StrictMode>,
);
