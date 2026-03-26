/**
 * Example: Compare multiple models on the same reasoning task
 *
 * Runs the same puzzle across different models and shows a
 * side-by-side comparison table.
 *
 * Usage:
 *   node examples/compare-models.js
 *   node examples/compare-models.js --models "llama3.2,qwen2.5,gemma2"
 *   node examples/compare-models.js --task "A farmer has 17 sheep. All but 9 die. How many are left?"
 */

import { compareModels } from "../src/workflow/reasoning.js";
import { OllamaAdapter } from "../src/adapter/ollama.js";
import { tracer } from "../src/utils/tracer.js";

// ─── Parse CLI args ──────────────────────────────────────────

const args = process.argv.slice(2);

function getArg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const modelsStr = getArg("models", "");
const task =
  getArg("task", null) ||
  "Sally has 3 brothers. Each of her brothers has 2 sisters. How many sisters does Sally have?";

// ─── Discover available models ───────────────────────────────

const adapter = new OllamaAdapter();
const alive = await adapter.ping();

if (!alive) {
  tracer.error("Cannot connect to Ollama at localhost:11434");
  process.exit(1);
}

let models;

if (modelsStr) {
  models = modelsStr.split(",").map((m) => m.trim());
} else {
  // Auto-discover: use all available models
  const available = await adapter.listModels();
  models = available.map((m) => m.name);

  if (models.length === 0) {
    tracer.error("No models found. Pull at least one: ollama pull llama3.2");
    process.exit(1);
  }

  if (models.length > 5) {
    tracer.warn(`Found ${models.length} models, using first 5 to save time.`);
    models = models.slice(0, 5);
  }

  tracer.info("Auto-discovered models", models.join(", "));
}

// ─── Run comparison ──────────────────────────────────────────

const results = await compareModels({ task, models });

// ─── Detailed results ────────────────────────────────────────

console.log("\n📊 DETAILED RESULTS:\n");
for (const r of results) {
  console.log(`── ${r.model} ${"─".repeat(Math.max(0, 40 - r.model.length))}`);
  if (r.error) {
    console.log(`   ❌ Error: ${r.error}`);
  } else {
    console.log(`   Answer:      ${r.answer}`);
    console.log(`   Confidence:  ${r.confidence ?? "N/A"}%`);
    console.log(`   Explanation: ${r.explanation || "—"}`);
    console.log(`   Duration:    ${(r.duration / 1000).toFixed(1)}s`);
  }
  console.log();
}

// Check if all agree
const answers = results.filter((r) => r.answer).map((r) => String(r.answer).trim().toLowerCase());
const uniqueAnswers = [...new Set(answers)];

if (uniqueAnswers.length === 1) {
  console.log(`✅ All models agree: "${uniqueAnswers[0]}"\n`);
} else {
  console.log(`⚠️  Models disagree! Unique answers: ${uniqueAnswers.map((a) => `"${a}"`).join(", ")}\n`);
}
