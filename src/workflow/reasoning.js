/**
 * Reasoning Workflow — multi-step analysis of logic/math puzzles.
 *
 * The workflow:
 *  1. Takes a puzzle/question
 *  2. Sends it to the model with reasoning tools
 *  3. Model can verify steps, count entities, use calculator
 *  4. Model submits final_answer when confident
 *  5. All steps logged via tracer
 *
 * Supports both native tool calling and prompt-based fallback.
 */

import { OllamaAdapter } from "../adapter/ollama.js";
import { createReasoningTools } from "../tools/reasoning-tools.js";
import { tracer } from "../utils/tracer.js";

const REASONING_SYSTEM_PROMPT = `You are a careful logical reasoning assistant. Your job is to solve puzzles and word problems step by step.

IMPORTANT RULES:
1. ALWAYS break the problem down into individual facts first.
2. Use the verify_statement tool to check each deduction you make.
3. Use count_entities to organize and count items when the problem involves counting.
4. Use calculator for any arithmetic.
5. Only use final_answer when you've verified your reasoning.
6. Think carefully about trick questions — they often test whether you confuse different perspectives.

Show your work. Be methodical.`;

/**
 * Run a reasoning task against a single model.
 *
 * @param {object} opts
 * @param {string} opts.task            - The puzzle/question text
 * @param {string} [opts.model]         - Model name
 * @param {string} [opts.mode]          - "native" | "fallback" | "auto"
 * @param {string} [opts.baseUrl]       - Ollama server URL
 * @param {object} [opts.options]       - Generation options
 * @returns {object} { model, task, answer, confidence, explanation, messages, duration }
 */
export async function runReasoningTask(opts) {
  const {
    task,
    model = "llama3.2",
    mode = "auto",
    baseUrl,
    options = { temperature: 0.2 },
  } = opts;

  tracer.separator(`REASONING TASK — ${model}`);
  tracer.info("Task", task);

  const adapter = new OllamaAdapter({ model, baseUrl, options });
  const tools = createReasoningTools();

  const messages = [
    { role: "system", content: REASONING_SYSTEM_PROMPT },
    { role: "user", content: task },
  ];

  const span = tracer.span(`reasoning [${model}]`);
  const startTime = Date.now();

  let result;

  // Decide mode
  let useNative = mode === "native";
  if (mode === "auto") {
    // Models known to support native tools
    const nativeModels = [
      "llama3.1", "llama3.2", "llama3.3",
      "qwen2.5", "qwen2", "qwen3",
      "mistral", "mixtral",
      "command-r",  "granite3",
      "nemotron",
    ];
    useNative = nativeModels.some((m) => model.includes(m));
    tracer.info(`Mode: ${useNative ? "native tools" : "prompt fallback"} (auto-detected for ${model})`);
  }

  try {
    if (useNative) {
      result = await adapter.chatWithTools(
        messages,
        tools.getDefinitions(),
        tools.getHandlers(),
        { model, maxIterations: 15 }
      );
    } else {
      result = await adapter.chatWithToolsFallback(
        messages,
        tools.getDefinitions(),
        tools.getHandlers(),
        { model, maxIterations: 15 }
      );
    }
  } catch (err) {
    span.error(err.message);
    return {
      model,
      task,
      answer: null,
      error: err.message,
      duration: Date.now() - startTime,
    };
  }

  const duration = Date.now() - startTime;

  // Extract final_answer if it was called via tool
  const finalAnswerCall = extractFinalAnswer(result.messages);

  const output = {
    model,
    task,
    mode: useNative ? "native" : "fallback",
    answer: finalAnswerCall?.answer || result.finalResponse,
    confidence: finalAnswerCall?.confidence ?? null,
    explanation: finalAnswerCall?.explanation || null,
    finalResponse: result.finalResponse,
    messageCount: result.messages.length,
    duration,
  };

  span.end(`answer: "${output.answer}" (${(duration / 1000).toFixed(1)}s)`);

  tracer.separator("RESULT");
  tracer.info("Answer", output.answer);
  tracer.info("Confidence", output.confidence);
  tracer.info("Duration", `${(duration / 1000).toFixed(1)}s`);

  return output;
}

/**
 * Compare multiple models on the same task.
 *
 * @param {object} opts
 * @param {string}   opts.task      - The puzzle/question
 * @param {string[]} opts.models    - Model names to compare
 * @param {string}   [opts.mode]    - "native" | "fallback" | "auto"
 * @param {string}   [opts.baseUrl]
 * @returns {object[]} Array of results per model
 */
export async function compareModels(opts) {
  const { task, models, mode = "auto", baseUrl } = opts;

  tracer.separator("MODEL COMPARISON");
  tracer.info("Task", task);
  tracer.info("Models", models.join(", "));

  const results = [];

  for (const model of models) {
    tracer.reset();
    const result = await runReasoningTask({ task, model, mode, baseUrl });
    results.push(result);
  }

  // Summary table
  tracer.separator("COMPARISON SUMMARY");
  console.log("\n┌─────────────────────────┬────────────────────┬────────┬──────────┐");
  console.log("│ Model                   │ Answer             │ Conf.  │ Time     │");
  console.log("├─────────────────────────┼────────────────────┼────────┼──────────┤");

  for (const r of results) {
    const model = (r.model || "?").padEnd(23).slice(0, 23);
    const answer = (String(r.answer || r.error || "?")).padEnd(18).slice(0, 18);
    const conf = r.confidence !== null ? `${r.confidence}%`.padStart(5) : "  N/A";
    const time = `${(r.duration / 1000).toFixed(1)}s`.padStart(7);
    console.log(`│ ${model} │ ${answer} │ ${conf} │ ${time} │`);
  }

  console.log("└─────────────────────────┴────────────────────┴────────┴──────────┘\n");

  return results;
}

/**
 * Look through messages for a final_answer tool call result.
 */
function extractFinalAnswer(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];

    // Native tool result
    if (msg.role === "tool") {
      try {
        const parsed = JSON.parse(msg.content);
        if (parsed.submitted === true) return parsed;
      } catch {}
    }

    // Fallback: tool result embedded in user message
    if (msg.role === "user" && msg.content?.includes('"submitted":true')) {
      try {
        const match = msg.content.match(/\{[^}]*"submitted"\s*:\s*true[^}]*\}/);
        if (match) return JSON.parse(match[0]);
      } catch {}
    }
  }

  return null;
}
