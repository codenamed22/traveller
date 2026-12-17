import "server-only";
import type { ExtractionServices } from "./import";

export function extractionServices(): ExtractionServices {
  const youtube = process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GEMINI_MODEL
    ? { provider: "gemini" as const, model: process.env.GEMINI_MODEL } : null;
  const standard = process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_MODEL
    ? { provider: "openrouter" as const, model: process.env.OPENROUTER_MODEL } : youtube;
  return { standard, youtube };
}
// The trip assistant ("Quick", and caption suggestions) needs a model that supports tool calling and reads images; it
// defaults to the import model.
export function assistantService() {
  const model = process.env.OPENROUTER_ASSISTANT_MODEL || process.env.OPENROUTER_MODEL;
  return process.env.OPENROUTER_API_KEY && model ? { provider: "openrouter" as const, model } : null;
}
// A stronger, pricier model the traveller can choose for the assistant ("Thorough"); also needs tool calling and images.
// The default is GPT-6.1 Terra: close to Claude Sonnet 5.5 at tool use and planning for half the price per token, and
// its repeated prompt (instructions and trip data) is cached between the steps of an answer.
export function thoroughAssistantService() {
  const quick = assistantService();
  const model = process.env.OPENROUTER_ASSISTANT_THOROUGH_MODEL || "openai/gpt-6.1-terra";
  return quick && model !== quick.model ? { provider: "openrouter" as const, model } : null;
}
