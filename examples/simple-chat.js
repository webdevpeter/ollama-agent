/**
 * Example: Simple chat with Ollama
 *
 * Usage:
 *   node examples/simple-chat.js
 *   node examples/simple-chat.js --model gemma2
 *   node examples/simple-chat.js --model qwen2.5 --stream
 */

import { OllamaAdapter } from "../src/adapter/ollama.js";
import { tracer } from "../src/utils/tracer.js";

const args = process.argv.slice(2);
const model = args.find((a, i) => args[i - 1] === "--model") || "llama3.2";
const useStream = args.includes("--stream");

const adapter = new OllamaAdapter({ model });

tracer.separator("SIMPLE CHAT");

// Check connection
const alive = await adapter.ping();
if (!alive) {
  tracer.error("Cannot connect to Ollama. Is it running? (ollama serve)");
  process.exit(1);
}

tracer.info(`Connected to Ollama, model: ${model}`);

const prompt = "Explain what prompt engineering is in 2-3 sentences.";

if (useStream) {
  tracer.info("Streaming mode");
  process.stdout.write("\n> ");
  for await (const chunk of adapter.chatStream(prompt, { model })) {
    if (chunk.message?.content) {
      process.stdout.write(chunk.message.content);
    }
  }
  console.log("\n");
} else {
  const response = await adapter.chat(prompt, { model });
  tracer.info("Response", response);
}
