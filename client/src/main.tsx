import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.js";
import "./styles/global.css";

// Prevent stale ServiceWorkers from other projects (e.g. on localhost) from corrupting dev/production assets
if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  // Unregister any foreign / stale service workers
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister().catch(() => {});
    }
  }).catch(() => {});
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
