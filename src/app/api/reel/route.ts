import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { database } from "@/db";
import { reels } from "@/db/schema";
import { apiError, HttpError, readJson, requireOwner } from "@/lib/server";
import { reelInputSchema } from "@/lib/reel-store";

const saveSchema = reelInputSchema.extend({ revision: z.number().int().min(0) }).strict();

// Saves the travel reel's title and list. A revision of 0 creates it; any other must match the saved one.
export async function PUT(request: Request) {
  try {
    const owner = await requireOwner(request);
    const { title, text, revision } = saveSchema.parse(await readJson(request, 100_000));
    const db = database();
    const rows = revision === 0
      ? await db.insert(reels).values({ owner, title, text }).onConflictDoNothing().returning({ revision: reels.revision })
      : await db.update(reels).set({ title, text, revision: revision + 1, updatedAt: new Date() }).where(and(eq(reels.owner, owner), eq(reels.revision, revision))).returning({ revision: reels.revision });
    if (!rows.length) throw new HttpError(409, "Your reel changed on another device. Reload it before saving.");
    return Response.json(rows[0]);
  } catch (error) { return apiError(error); }
}
