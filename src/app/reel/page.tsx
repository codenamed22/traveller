import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth, authConfigured, canEdit } from "@/auth";
import { database } from "@/db";
import { reels } from "@/db/schema";
import { ReelMaker } from "@/components/ReelMaker";
import { SignInPrompt } from "@/components/SignInPrompt";
import type { SavedReel } from "@/lib/reel-store";

export const dynamic = "force-dynamic";

export const metadata = { title: "Travel reel | Traveller" };

// The travel reel: a year's trips as an animated globe, saved with the account. Without sign-in set up (on a computer
// running it locally) it works but keeps nothing.
export default async function ReelPage() {
  const configured = authConfigured();
  const email = configured ? (await auth())?.user?.email : null;
  if (configured && !email) return <SignInPrompt configured redirectTo="/reel" title="Sign in to make a travel reel" text="Your list of trips is kept with your account." />;
  if (email && !canEdit(email)) redirect("/shared");
  const canSave = Boolean(email && process.env.DATABASE_URL);
  let saved: SavedReel | null = null;
  if (canSave) {
    try {
      const [row] = await database().select({ title: reels.title, text: reels.text, revision: reels.revision }).from(reels).where(eq(reels.owner, email!.toLowerCase())).limit(1);
      saved = row ?? null;
    } catch { saved = null; }
  }
  return <ReelMaker saved={saved} canSave={canSave} />;
}
