/**
 * OllamaAdapter — reusable client for Ollama API
 *
 * Features:
 *  - chat (single turn & multi-turn)
 *  - streaming
 *  - native function calling (tools param) for supported models
 *  - prompt-based function calling fallback for any model
 *  - automatic tool execution loop
 */

import { tracer } from "../utils/tracer.js";

const DEFAULT_BASE_URL = "http://localhost:11434";

export class OllamaAdapter {
  #baseUrl;
  #defaultModel;
  #defaultOptions;

  /**
   * @param {object} config
   * @param {string} [config.baseUrl]       - Ollama server URL
   * @param {string} [config.model]         - Default model name
   * @param {object} [config.options]       - Default generation options (temperature, etc.)
   */
  constructor(config = {}) {
    this.#baseUrl = config.baseUrl || DEFAULT_BASE_URL;
    this.#defaultModel = config.model || "llama3.2";
    this.#defaultOptions = config.options || {};
  }

  // ─── Low-level API calls ──────────────────────────────────────

  /**
   * Raw /api/chat call.
   * Returns the full response object.
   */
  async chatRaw({ model, messages, tools, format, stream = false, options }) {
    const body = {
      model: model || this.#defaultModel,
      messages,
      stream,
      ...(tools?.length ? { tools } : {}),
      ...(format ? { format } : {}),
      ...(options || this.#defaultOptions ? { options: { ...this.#defaultOptions, ...options } } : {}),
    };

    const span = tracer.span(`ollama.chat [${body.model}]`);
    tracer.modelRequest(body.model, messages.length);

    try {
      const res = await fetch(`${this.#baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Ollama API error ${res.status}: ${errText}`);
      }

      if (stream) {
        span.end("streaming");
        return res.body; // ReadableStream
      }

      const data = await res.json();
      tracer.modelResponse(body.model, data);
      span.end(`${data.eval_count || "?"} tokens`);
      return data;
    } catch (err) {
      span.error(err.message);
      throw err;
    }
  }

  // ─── High-level: simple chat ──────────────────────────────────

  /**
   * Single-turn chat: send a prompt, get text back.
   */
  async chat(prompt, { model, system, options } = {}) {
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    messages.push({ role: "user", content: prompt });

    const res = await this.chatRaw({ model, messages, options });
    return res.message?.content || "";
  }

  /**
   * Multi-turn chat: pass full message history.
   */
  async chatMessages(messages, { model, options, format } = {}) {
    const res = await this.chatRaw({ model, messages, options, format });
    return res;
  }

  // ─── Streaming ────────────────────────────────────────────────

  /**
   * Stream chat tokens. Yields { content, done, ...chunk } objects.
   */
  async *chatStream(prompt, { model, system, options } = {}) {
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    messages.push({ role: "user", content: prompt });

    const stream = await this.chatRaw({ model, messages, stream: true, options });
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line);
            yield chunk;
            if (chunk.done) return;
          } catch {
            // incomplete JSON, will be completed in next chunk
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  // ─── Native Function Calling ──────────────────────────────────

  /**
   * Chat with native Ollama tools support.
   * Automatically executes tool calls and feeds results back.
   *
   * @param {object[]} messages       - Conversation messages
   * @param {object[]} tools          - Tool definitions (Ollama format)
   * @param {object}   toolHandlers   - { toolName: async (args) => result }
   * @param {object}   opts
   * @param {number}   [opts.maxIterations=10]
   * @returns {object} { messages, finalResponse }
   */
  async chatWithTools(messages, tools, toolHandlers, opts = {}) {
    const { model, maxIterations = 10, options } = opts;
    const modelName = model || this.#defaultModel;
    let conversation = [...messages];

    const span = tracer.span(`agent.toolLoop [${modelName}]`);

    for (let i = 0; i < maxIterations; i++) {
      tracer.info(`iteration ${i + 1}/${maxIterations}`);

      const response = await this.chatRaw({
        model: modelName,
        messages: conversation,
        tools,
        options,
      });

      const msg = response.message;
      conversation.push(msg);

      // If no tool calls, we're done
      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        span.end(`${i + 1} iterations, final answer`);
        return { messages: conversation, finalResponse: msg.content };
      }

      // Execute each tool call
      for (const toolCall of msg.tool_calls) {
        const { name, arguments: args } = toolCall.function;
        tracer.toolCall(name, args);

        const handler = toolHandlers[name];
        if (!handler) {
          tracer.warn(`No handler for tool: ${name}`);
          conversation.push({
            role: "tool",
            content: JSON.stringify({ error: `Unknown tool: ${name}` }),
          });
          continue;
        }

        try {
          const result = await handler(args);
          tracer.toolResult(name, result);
          conversation.push({
            role: "tool",
            content: typeof result === "string" ? result : JSON.stringify(result),
          });
        } catch (err) {
          tracer.error(`Tool ${name} failed`, err.message);
          conversation.push({
            role: "tool",
            content: JSON.stringify({ error: err.message }),
          });
        }
      }
    }

    span.end(`max iterations reached`);
    tracer.warn("Max iterations reached without final answer");
    return {
      messages: conversation,
      finalResponse: conversation[conversation.length - 1]?.content || null,
    };
  }

  // ─── Prompt-based Function Calling (fallback) ─────────────────

  /**
   * For models that don't support native tools.
   * Injects tool descriptions into the system prompt and parses
   * JSON tool_call blocks from the model's text output.
   *
   * @param {object[]} messages
   * @param {object[]} tools          - Same tool definitions
   * @param {object}   toolHandlers   - { toolName: async (args) => result }
   * @param {object}   opts
   * @returns {object} { messages, finalResponse }
   */
  async chatWithToolsFallback(messages, tools, toolHandlers, opts = {}) {
    const { model, maxIterations = 10, options } = opts;
    const modelName = model || this.#defaultModel;

    const span = tracer.span(`agent.toolLoop.fallback [${modelName}]`);
    tracer.info("Using prompt-based function calling (fallback mode)");

    const toolDescriptions = tools
      .map((t) => {
        const fn = t.function;
        const params = fn.parameters?.properties
          ? Object.entries(fn.parameters.properties)
              .map(([k, v]) => `    - ${k} (${v.type}): ${v.description || ""}`)
              .join("\n")
          : "    (no parameters)";
        return `- ${fn.name}: ${fn.description}\n  Parameters:\n${params}`;
      })
      .join("\n\n");

    const toolSystemPrompt = `You have access to the following tools:

${toolDescriptions}

When you need to use a tool, respond with a JSON block wrapped in <tool_call> tags:
<tool_call>
{"name": "tool_name", "arguments": {"param1": "value1"}}
</tool_call>

You can make multiple tool calls. After receiving tool results, continue reasoning.
When you have the final answer, respond normally without tool_call tags.
IMPORTANT: Always show your reasoning step by step before calling tools or giving the final answer.`;

    // Prepend tool system prompt
    let conversation = [...messages];
    const firstMsg = conversation[0];
    if (firstMsg?.role === "system") {
      conversation[0] = {
        role: "system",
        content: firstMsg.content + "\n\n" + toolSystemPrompt,
      };
    } else {
      conversation.unshift({ role: "system", content: toolSystemPrompt });
    }

    for (let i = 0; i < maxIterations; i++) {
      tracer.info(`iteration ${i + 1}/${maxIterations}`);

      const response = await this.chatRaw({
        model: modelName,
        messages: conversation,
        options,
      });

      const content = response.message?.content || "";
      conversation.push({ role: "assistant", content });

      // Parse tool calls from response
      const toolCalls = this.#parseToolCalls(content);

      if (toolCalls.length === 0) {
        span.end(`${i + 1} iterations, final answer`);
        return { messages: conversation, finalResponse: content };
      }

      // Execute tool calls
      const results = [];
      for (const call of toolCalls) {
        tracer.toolCall(call.name, call.arguments);

        const handler = toolHandlers[call.name];
        if (!handler) {
          tracer.warn(`No handler for tool: ${call.name}`);
          results.push(`Tool "${call.name}" not found.`);
          continue;
        }

        try {
          const result = await handler(call.arguments);
          tracer.toolResult(call.name, result);
          results.push(
            `Tool "${call.name}" result: ${typeof result === "string" ? result : JSON.stringify(result)}`
          );
        } catch (err) {
          tracer.error(`Tool ${call.name} failed`, err.message);
          results.push(`Tool "${call.name}" error: ${err.message}`);
        }
      }

      // Feed results back as user message (since 'tool' role may not be supported)
      conversation.push({
        role: "user",
        content: `Tool results:\n${results.join("\n")}\n\nContinue your reasoning with these results.`,
      });
    }

    span.end("max iterations reached");
    return {
      messages: conversation,
      finalResponse: conversation[conversation.length - 1]?.content || null,
    };
  }

  /**
   * Parse <tool_call>...</tool_call> blocks from text
   */
  #parseToolCalls(text) {
    const calls = [];
    const regex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
    let match;

    while ((match = regex.exec(text)) !== null) {
      try {
        const parsed = JSON.parse(match[1]);
        if (parsed.name) {
          calls.push({
            name: parsed.name,
            arguments: parsed.arguments || {},
          });
        }
      } catch {
        tracer.warn(`Failed to parse tool_call JSON: ${match[1].slice(0, 100)}`);
      }
    }

    return calls;
  }

  // ─── Utilities ────────────────────────────────────────────────

  /** List available models */
  async listModels() {
    const res = await fetch(`${this.#baseUrl}/api/tags`);
    if (!res.ok) throw new Error(`Failed to list models: ${res.status}`);
    const data = await res.json();
    return data.models || [];
  }

  /** Check if a model is available */
  async hasModel(name) {
    const models = await this.listModels();
    return models.some((m) => m.name === name || m.name.startsWith(name + ":"));
  }

  /** Health check */
  async ping() {
    try {
      const res = await fetch(`${this.#baseUrl}/api/tags`);
      return res.ok;
    } catch {
      return false;
    }
  }

  get defaultModel() {
    return this.#defaultModel;
  }

  set defaultModel(model) {
    this.#defaultModel = model;
  }
}
