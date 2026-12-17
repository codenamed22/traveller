import { z } from "zod";
import { planningKey, savedPlanSchema, type SavedPlan, type Trip } from "./trip";

// A plan Replan made that the traveller hasn't accepted yet, one per city. The accepted plan stays in use meanwhile,
// and the draft can be copied or printed to look over first. `base` fingerprints the city as it was when the draft was
// made, so a draft made before later edits is never accepted over them; notes and spare-time places don't count, as
// they don't for the accepted plan either.
export const planDraftSchema = z.object({
  createdAt: z.iso.datetime(),
  base: z.string().min(1).max(40),
  plan: savedPlanSchema.refine((plan) => Boolean(plan.snapshot), "A draft plan needs its itinerary."),
}).strict();
export type PlanDraft = z.infer<typeof planDraftSchema>;
export type DraftDays = { day: number; stopIds: string[] }[];

// A short, stable fingerprint of text (cyrb53); not for security, only to tell whether the city changed.
function fingerprint(text: string) {
  let first = 0xdeadbeef, second = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36);
}

export const draftBase = (trip: Trip) => fingerprint(planningKey(trip));
export const draftCurrent = (draft: PlanDraft, trip: Trip) => draft.base === draftBase(trip);

export function newDraft(base: Trip, plan: SavedPlan, now: Date = new Date()): PlanDraft {
  return planDraftSchema.parse({ createdAt: now.toISOString(), base: draftBase(base), plan });
}

// The city to keep when a draft is accepted: the draft's planning (its preferences, visit lengths and days), with the
// notes written since and the spare-time places as they are now, which a draft never changes.
export function acceptedDraftTrip(current: Trip, planned: Trip): Trip {
  const now = new Map(current.stops.map((stop) => [stop.id, stop]));
  const stops = planned.stops.flatMap((stop) => {
    const latest = now.get(stop.id);
    if (!latest) return stop.spare ? [] : [stop];
    const { note: _note, about: _about, ...rest } = stop;
    void _note; void _about;
    return [{ ...rest, ...(latest.note !== undefined ? { note: latest.note } : {}), ...(latest.about ? { about: latest.about } : {}) }];
  });
  const kept = new Set(stops.map((stop) => stop.id));
  return { ...planned, stops: [...stops, ...current.stops.filter((stop) => stop.spare && !kept.has(stop.id))] };
}

// What a draft changes from the accepted plan: places moved to another day, added or left out, visit lengths and the
// day's hours. Empty when it keeps every place on the same day.
export function planChanges(current: SavedPlan | null | undefined, next: { trip: Trip; days: DraftDays }): string[] {
  if (!current) return [];
  const before = current.snapshot?.trip;
  const name = (id: string) => next.trip.stops.find((stop) => stop.id === id)?.name ?? before?.stops.find((stop) => stop.id === id)?.name ?? "A place";
  const dayOf = (days: DraftDays) => new Map(days.flatMap((day) => day.stopIds.map((id) => [id, day.day] as const)));
  const [was, will] = [dayOf(current.days), dayOf([...next.days].sort((left, right) => left.day - right.day))];
  const lines: string[] = [];
  if (before && (before.dailyStart !== next.trip.dailyStart || before.dailyEnd !== next.trip.dailyEnd)) lines.push(`Days ${before.dailyStart}–${before.dailyEnd} → ${next.trip.dailyStart}–${next.trip.dailyEnd}`);
  for (const [id, day] of will) {
    const earlier = was.get(id);
    if (earlier === undefined) { lines.push(`+ ${name(id)} · Day ${day + 1}`); continue; }
    if (earlier !== day) lines.push(`${name(id)}: Day ${earlier + 1} → Day ${day + 1}`);
    const [from, to] = [before?.stops.find((stop) => stop.id === id)?.duration, next.trip.stops.find((stop) => stop.id === id)?.duration];
    if (from !== undefined && to !== undefined && from !== to) lines.push(`${name(id)}: ${from} → ${to} min`);
  }
  for (const id of was.keys()) if (!will.has(id)) lines.push(`${name(id)} left out`);
  return lines;
}
