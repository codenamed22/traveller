import "server-only";
import type { ExtractionServices } from "./import";

export function extractionServices(): ExtractionServices {
  const youtube = process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GEMINI_MODEL
    ? { provider: "gemini" as const, model: process.env.GEMINI_MODEL } : null;
  const standard = process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_MODEL
    ? { provider: "openrouter" as const, model: process.env.OPENROUTER_MODEL } : youtube;
  return { standard, youtube };
}
// The trip assistant ("Quick", and caption suggestions) needs a model that supports tool calling and reads images.
// The default is an alias for the newest Gemini Hydrogen.
export function assistantService() {
  const model = process.env.OPENROUTER_ASSISTANT_MODEL || "~google/gemini-hydrogen-latest";
  return process.env.OPENROUTER_API_KEY && model ? { provider: "openrouter" as const, model } : null;
}
// A stronger, pricier model the traveller can choose for the assistant ("Thorough"); also needs tool calling. The
// default is an alias for the newest Gemini Neon.
export function thoroughAssistantService() {
  const quick = assistantService();
  const model = process.env.OPENROUTER_ASSISTANT_THOROUGH_MODEL || "~google/gemini-neon-latest";
  return quick && model !== quick.model ? { provider: "openrouter" as const, model } : null;
}
