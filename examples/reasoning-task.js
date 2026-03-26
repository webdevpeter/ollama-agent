/**
 * Example: Reasoning Task with tool-use agent
 *
 * Runs a logic puzzle through the reasoning workflow.
 * The agent breaks down the problem, uses tools to verify steps,
 * and submits a final answer.
 *
 * Usage:
 *   node examples/reasoning-task.js
 *   node examples/reasoning-task.js --model qwen2.5
 *   node examples/reasoning-task.js --model gemma2 --mode fallback
 *   node examples/reasoning-task.js --task "If you have 6 apples and give away half, how many do you have?"
 */

import { runReasoningTask } from "../src/workflow/reasoning.js";
import { OllamaAdapter } from "../src/adapter/ollama.js";
import { tracer } from "../src/utils/tracer.js";

// ─── Parse CLI args ──────────────────────────────────────────

const args = process.argv.slice(2);

function getArg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const model = getArg("model", "llama3.2");
const mode = getArg("mode", "auto");
const task =
  getArg("task", null) ||
  "Sally has 3 brothers. Each of her brothers has 2 sisters. How many sisters does Sally have?";

// ─── Preflight ───────────────────────────────────────────────

const adapter = new OllamaAdapter({ model });
const alive = await adapter.ping();

if (!alive) {
  tracer.error("Cannot connect to Ollama at localhost:11434");
  tracer.info("Start Ollama with: ollama serve");
  process.exit(1);
}

const hasModel = await adapter.hasModel(model);
if (!hasModel) {
  tracer.warn(`Model "${model}" not found locally.`);
  tracer.info(`Pull it with: ollama pull ${model}`);

  const models = await adapter.listModels();
  if (models.length) {
    tracer.info(
      "Available models",
      models.map((m) => m.name).join(", ")
    );
  }
  process.exit(1);
}

// ─── Run ─────────────────────────────────────────────────────

const result = await runReasoningTask({ task, model, mode });

console.log("\n═══════════════════════════════════════════════════");
console.log("  FINAL RESULT");
console.log("═══════════════════════════════════════════════════");
console.log(`  Model:       ${result.model}`);
console.log(`  Mode:        ${result.mode}`);
console.log(`  Answer:      ${result.answer}`);
console.log(`  Confidence:  ${result.confidence ?? "N/A"}%`);
console.log(`  Explanation: ${result.explanation || "—"}`);
console.log(`  Duration:    ${(result.duration / 1000).toFixed(1)}s`);
console.log(`  Messages:    ${result.messageCount}`);
console.log("═══════════════════════════════════════════════════\n");
