import type { Env } from "./env.ts";

export class LlmError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** The model as people name it, for the screen and the receipt: "google/gemini-2.5-flash:free" is "Gemini 2.5 Flash". */
export function modelName(id: string): string {
  const words = (id.split("/").pop() ?? "").replace(/[:-]free$/i, "").split(/[-_]+/).filter(Boolean);
  const name = words.map((w) => (/^(gpt|glm)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ");
  return name || id;
}

/** One whole answer in one piece, for small jobs such as summing up comments. */
export async function completeText(
  env: Env,
  messages: ChatMessage[],
  signal: AbortSignal,
  maxTokens: number,
): Promise<string> {
  const response = await fetch(env.LLM_BASE_URL.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.LLM_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env.LLM_MODEL,
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      ...(env.LLM_REASONING_EFFORT ? { reasoning_effort: env.LLM_REASONING_EFFORT } : {}),
    }),
    signal,
  });
  if (!response.ok) throw new LlmError(response.status, (await response.text().catch(() => "")).slice(0, 300));
  const data = (await response.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
  const choice = data.choices?.[0];
  const text = choice?.message?.content ?? "";
  // A model that thinks first spends max_tokens on the thinking too. When that takes all of it, the answer is empty.
  if (!text && choice?.finish_reason === "length")
    throw new LlmError(502, "The model used its whole token budget before it wrote an answer.");
  return text;
}

/**
 * Streams plain text from any OpenAI-compatible chat endpoint. OpenUI Gateway, Nebius Token
 * Factory and OpenAI all speak this, so the provider is only configuration.
 */
export async function streamText(
  env: Env,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch(env.LLM_BASE_URL.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.LLM_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env.LLM_MODEL,
      messages,
      stream: true,
      temperature: 0.3,
      max_tokens: 4000,
      // Thinking models pause before the first token; a screen should start drawing quickly.
      ...(env.LLM_REASONING_EFFORT ? { reasoning_effort: env.LLM_REASONING_EFFORT } : {}),
    }),
    signal,
  });
  if (!response.ok || !response.body)
    throw new LlmError(response.status, (await response.text().catch(() => "")).slice(0, 300));

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  return response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          try {
            const delta = JSON.parse(data).choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta) controller.enqueue(encoder.encode(delta));
          } catch {
            // Providers send keep-alive comments and partial lines; only whole JSON events count.
          }
        }
      },
    }),
  );
}
