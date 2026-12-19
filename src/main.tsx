import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./web/App.js";
import "./web/styles.css";

const rootElement = document.getElementById("root");
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
