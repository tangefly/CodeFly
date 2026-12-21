import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "streamdown/styles.css";
import "katex/dist/katex.min.css";
import "./styles.css";
import App from "./App.js";
import { initTheme } from "./lib/theme.js";
import { initFontSizes } from "./lib/font-size.js";
import { initDing } from "./lib/ding.js";

initTheme();
initFontSizes();
initDing();

const container = document.getElementById("root");
if (!container) throw new Error("missing #root element");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
