import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { registerServiceWorker } from "./lib/pwa";

// Offline shell + hashed-asset precache. Dev and the single-file build skip
// it; failures are swallowed inside the helper (never break the instrument).
void registerServiceWorker({
  isDev: import.meta.env.DEV,
  singleFile: import.meta.env.MODE === "single",
});

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error('Missing <div id="root">');

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
