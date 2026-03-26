/**
 * Reasoning Tools — tools useful for step-by-step task analysis.
 *
 * Tools:
 *  - calculator:       evaluate math expressions
 *  - verify_statement: check if a logical statement is consistent
 *  - count_entities:   count items described in text
 *  - final_answer:     submit and lock the final answer
 */

import { ToolRegistry } from "./registry.js";

export function createReasoningTools() {
  const registry = new ToolRegistry();

  // ─── Calculator ─────────────────────────────────────────────

  registry.register({
    name: "calculator",
    description:
      "Evaluate a mathematical expression. Supports basic arithmetic: +, -, *, /, parentheses, and modulo (%).",
    parameters: {
      type: "object",
      required: ["expression"],
      properties: {
        expression: {
          type: "string",
          description: 'The math expression to evaluate, e.g. "3 + 2 * 4"',
        },
      },
    },
    handler: async ({ expression }) => {
      // Safe math eval — only allow digits, operators, parentheses, spaces
      const sanitized = expression.replace(/[^0-9+\-*/().%\s]/g, "");
      if (sanitized !== expression.trim()) {
        return { error: "Expression contains invalid characters", expression };
      }
      try {
        // Using Function for safe-ish eval (no access to globals)
        const result = new Function(`"use strict"; return (${sanitized})`)();
        return { expression, result: Number(result) };
      } catch (err) {
        return { error: `Failed to evaluate: ${err.message}`, expression };
      }
    },
  });

  // ─── Verify Statement ─────────────────────────────────────────

  registry.register({
    name: "verify_statement",
    description:
      "Record a logical verification step. Use this to break down your reasoning and verify each deduction. Returns the statement as confirmed for the reasoning chain.",
    parameters: {
      type: "object",
      required: ["statement", "reasoning"],
      properties: {
        statement: {
          type: "string",
          description: "The statement to verify, e.g. 'Sally has 2 sisters'",
        },
        reasoning: {
          type: "string",
          description: "Your reasoning for why this statement is true or false",
        },
        is_valid: {
          type: "boolean",
          description: "Whether you conclude the statement is valid",
        },
      },
    },
    handler: async ({ statement, reasoning, is_valid }) => {
      return {
        statement,
        reasoning,
        verified: is_valid ?? true,
        timestamp: new Date().toISOString(),
      };
    },
  });

  // ─── Count Entities ────────────────────────────────────────────

  registry.register({
    name: "count_entities",
    description:
      "Count and list distinct entities (people, objects, etc.) based on your current understanding. Helps organize facts before answering.",
    parameters: {
      type: "object",
      required: ["category", "entities"],
      properties: {
        category: {
          type: "string",
          description: 'The category of entities, e.g. "sisters", "brothers", "people"',
        },
        entities: {
          type: "string",
          description: 'Comma-separated list of entity names, e.g. "Sally, Mary, Jane"',
        },
      },
    },
    handler: async ({ category, entities }) => {
      const list = entities
        .split(",")
        .map((e) => e.trim())
        .filter(Boolean);
      return {
        category,
        entities: list,
        count: list.length,
      };
    },
  });

  // ─── Final Answer ──────────────────────────────────────────────

  registry.register({
    name: "final_answer",
    description:
      "Submit the final answer to the reasoning task. Use this ONLY when you are confident in your answer after verifying your reasoning steps.",
    parameters: {
      type: "object",
      required: ["answer", "confidence"],
      properties: {
        answer: {
          type: "string",
          description: "The final answer to the task",
        },
        confidence: {
          type: "number",
          description: "Your confidence level from 0 to 100",
        },
        explanation: {
          type: "string",
          description: "Brief explanation of how you arrived at this answer",
        },
      },
    },
    handler: async ({ answer, confidence, explanation }) => {
      return {
        answer,
        confidence: confidence ?? 0,
        explanation: explanation || "",
        submitted: true,
      };
    },
  });

  return registry;
}
