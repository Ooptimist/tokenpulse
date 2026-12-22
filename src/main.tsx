import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { FloatingWidget } from "./components/FloatingWidget";
import { FloatingQuotaCard } from "./components/FloatingQuotaCard";
import "./index.css";

const params = new URLSearchParams(window.location.search);
const winType = params.get("window");
const isFloatingSurface =
  winType === "floating" || winType === "floating-card";

if (isFloatingSurface) {
  document.documentElement.classList.add("floating-window-root");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {winType === "floating" ? (
      <FloatingWidget />
    ) : winType === "floating-card" ? (
      <FloatingQuotaCard />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
