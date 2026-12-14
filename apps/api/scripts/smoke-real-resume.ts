import { readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { parseResume } from "../src/profile.js";

try {
  loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  console.warn("No .env found; mock provider will be used.");
}

const file = process.argv[2];
if (!file) {
  console.error("Usage: tsx scripts/smoke-real-resume.ts <resume.txt>");
  process.exit(1);
}

const text = readFileSync(file, "utf8").trim();
if (!text) {
  console.error("Resume text is empty.");
  process.exit(1);
}

const timer = setTimeout(() => {
  console.error("HARD_TIMEOUT_320S");
  process.exit(2);
}, 320_000);

const startedAt = Date.now();
const result = await parseResume("real-resume", [
  { block_id: "real-resume", page: 1, text },
]);
clearTimeout(timer);

const categories: Record<string, number> = {};
for (const candidate of result.candidates) {
  categories[candidate.category] = (categories[candidate.category] ?? 0) + 1;
}

console.log(
  JSON.stringify(
    {
      input_chars: text.length,
      elapsed_ms: Date.now() - startedAt,
      degraded: result.degraded,
      warnings: result.warnings,
      candidate_count: result.candidates.length,
      categories,
      labels: result.candidates.map((candidate) => candidate.label),
    },
    null,
    2,
  ),
);
process.exit(0);
