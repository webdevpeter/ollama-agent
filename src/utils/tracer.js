/**
 * Tracer — console-based flow logging
 *
 * Logs every step of the agent workflow with timestamps,
 * indentation for nested calls, and color coding.
 */

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
  gray: "\x1b[90m",
};

class Tracer {
  #depth = 0;
  #stepCounter = 0;
  #startTime = Date.now();
  #spans = [];

  get elapsed() {
    return `${((Date.now() - this.#startTime) / 1000).toFixed(2)}s`;
  }

  #indent() {
    return "  ".repeat(this.#depth);
  }

  #formatPrefix(emoji, label, color = COLORS.white) {
    const step = String(++this.#stepCounter).padStart(3, "0");
    const time = COLORS.gray + `[${this.elapsed}]` + COLORS.reset;
    return `${time} ${this.#indent()}${emoji} ${color}${label}${COLORS.reset}`;
  }

  /** Start a named span (e.g. "adapter.chat", "tool.calculator") */
  span(name) {
    const spanStart = Date.now();
    console.log(this.#formatPrefix("┌─", name, COLORS.cyan));
    this.#depth++;
    this.#spans.push({ name, start: spanStart });

    return {
      end: (summary) => {
        this.#depth = Math.max(0, this.#depth - 1);
        const dur = ((Date.now() - spanStart) / 1000).toFixed(2);
        const suffix = summary ? ` ${COLORS.dim}(${summary})${COLORS.reset}` : "";
        console.log(
          this.#formatPrefix("└─", `${name} ${COLORS.green}✓ ${dur}s${COLORS.reset}${suffix}`, COLORS.cyan)
        );
        this.#spans.pop();
      },
      error: (err) => {
        this.#depth = Math.max(0, this.#depth - 1);
        const dur = ((Date.now() - spanStart) / 1000).toFixed(2);
        console.log(
          this.#formatPrefix("└─", `${name} ${COLORS.red}✗ ${dur}s — ${err}${COLORS.reset}`, COLORS.cyan)
        );
        this.#spans.pop();
      },
    };
  }

  /** Log an info message */
  info(message, data) {
    console.log(this.#formatPrefix("│ ", message, COLORS.white));
    if (data !== undefined) {
      const serialized = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      const lines = serialized.split("\n");
      for (const line of lines) {
        console.log(`${COLORS.gray}     ${this.#indent()}  ${line}${COLORS.reset}`);
      }
    }
  }

  /** Log a tool call */
  toolCall(toolName, args) {
    console.log(this.#formatPrefix("🔧", `tool:${toolName}`, COLORS.yellow));
    if (args !== undefined) {
      const serialized = JSON.stringify(args);
      console.log(`${COLORS.gray}     ${this.#indent()}  args: ${serialized}${COLORS.reset}`);
    }
  }

  /** Log a tool result */
  toolResult(toolName, result) {
    console.log(this.#formatPrefix("📎", `result:${toolName}`, COLORS.green));
    if (result !== undefined) {
      const serialized = typeof result === "string" ? result : JSON.stringify(result);
      const truncated = serialized.length > 200 ? serialized.slice(0, 200) + "…" : serialized;
      console.log(`${COLORS.gray}     ${this.#indent()}  ${truncated}${COLORS.reset}`);
    }
  }

  /** Log model request */
  modelRequest(model, messagesCount) {
    console.log(
      this.#formatPrefix("🤖", `→ ${model}`, COLORS.magenta) +
        ` ${COLORS.dim}(${messagesCount} messages)${COLORS.reset}`
    );
  }

  /** Log model response */
  modelResponse(model, response) {
    const content = response?.message?.content || "";
    const toolCalls = response?.message?.tool_calls || [];
    const truncated = content.length > 150 ? content.slice(0, 150) + "…" : content;

    console.log(
      this.#formatPrefix("🤖", `← ${model}`, COLORS.magenta) +
        (toolCalls.length ? ` ${COLORS.yellow}[${toolCalls.length} tool calls]${COLORS.reset}` : "")
    );
    if (truncated) {
      console.log(`${COLORS.gray}     ${this.#indent()}  "${truncated}"${COLORS.reset}`);
    }
  }

  /** Log a warning */
  warn(message) {
    console.log(this.#formatPrefix("⚠️", message, COLORS.yellow));
  }

  /** Log an error */
  error(message, err) {
    console.log(this.#formatPrefix("❌", message, COLORS.red));
    if (err) {
      console.log(`${COLORS.red}     ${this.#indent()}  ${err}${COLORS.reset}`);
    }
  }

  /** Separator line */
  separator(label = "") {
    const line = "─".repeat(50);
    console.log(`\n${COLORS.dim}${line} ${label} ${line}${COLORS.reset}\n`);
  }

  /** Reset timer (useful for new workflow run) */
  reset() {
    this.#depth = 0;
    this.#stepCounter = 0;
    this.#startTime = Date.now();
    this.#spans = [];
  }
}

// Singleton for convenience, but you can create new instances
export const tracer = new Tracer();
export { Tracer };
