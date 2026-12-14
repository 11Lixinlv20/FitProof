import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ResumePreview from "./pages/ResumePreview";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element not found");
}

createRoot(root).render(
  <StrictMode>
    <ResumePreview />
  </StrictMode>,
);
