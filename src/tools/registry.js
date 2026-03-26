/**
 * Tool Registry — manages available tools for the agent.
 *
 * Each tool has:
 *  - definition: Ollama-format tool schema (for native calling)
 *  - handler:    async function that executes the tool
 */

import { tracer } from "../utils/tracer.js";

export class ToolRegistry {
  #tools = new Map();

  /**
   * Register a tool.
   *
   * @param {object} tool
   * @param {string} tool.name
   * @param {string} tool.description
   * @param {object} tool.parameters   - JSON Schema for function params
   * @param {function} tool.handler    - async (args) => result
   */
  register(tool) {
    if (!tool.name || !tool.handler) {
      throw new Error("Tool must have a name and handler");
    }

    this.#tools.set(tool.name, {
      definition: {
        type: "function",
        function: {
          name: tool.name,
          description: tool.description || "",
          parameters: tool.parameters || { type: "object", properties: {} },
        },
      },
      handler: tool.handler,
    });

    tracer.info(`Registered tool: ${tool.name}`);
  }

  /** Get all tool definitions (for Ollama API tools param) */
  getDefinitions() {
    return Array.from(this.#tools.values()).map((t) => t.definition);
  }

  /** Get all handlers as { name: handler } map */
  getHandlers() {
    const handlers = {};
    for (const [name, tool] of this.#tools) {
      handlers[name] = tool.handler;
    }
    return handlers;
  }

  /** Get a single tool */
  get(name) {
    return this.#tools.get(name);
  }

  /** Check if tool exists */
  has(name) {
    return this.#tools.has(name);
  }

  /** List all registered tool names */
  list() {
    return Array.from(this.#tools.keys());
  }
}
