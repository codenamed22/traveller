import { z } from "zod";

// What the travel reel keeps for the traveller: a title and the year's trips, one per line.
export const reelInputSchema = z.object({
  title: z.string().trim().max(80),
  text: z.string().max(20_000),
});
export type ReelInput = z.infer<typeof reelInputSchema>;
export type SavedReel = ReelInput & { revision: number };

export const defaultReelTitle = (year = new Date().getFullYear()) => `${year} in travel`;
