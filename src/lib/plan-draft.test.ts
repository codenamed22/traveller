import { describe, expect, it } from "vitest";
import { acceptedDraftTrip, draftBase, draftCurrent, newDraft, planChanges, planDraftSchema } from "./plan-draft";
import { journeySchema } from "./journey";
import { newStop, newTrip, persistedPlan, type Schedule, type Trip } from "./trip";

const louvre = { ...newStop("Louvre Museum"), placeId: "g-louvre", duration: 120 };
const gardens = { ...newStop("Luxembourg Gardens"), placeId: "g-gardens", duration: 45, note: "Bring a picnic" };
const orsay = { ...newStop("Musée d'Orsay"), placeId: "g-orsay", duration: 90 };
const trip: Trip = { ...newTrip(), city: "Paris", hotel: "Hotel", hotelPlaceId: "g-hotel", startDate: "2026-10-12", timeZone: "Europe/Paris", days: 2, stops: [louvre, gardens, orsay] };

// A plan with the given places on each day, one after another from 10:00.
function planOf(city: Trip, days: string[][], omitted: string[] = []) {
  const schedule: Schedule = { generatedAt: "2026-10-12T08:00:00Z", warnings: [], omitted, days: days.map((ids, day) => {
    let cursor = 600;
    return { day, date: `2026-10-1${2 + day}`, visits: ids.map((id, index) => {
      const start = cursor + 10;
      cursor = start + city.stops.find((stop) => stop.id === id)!.duration;
      return { stopId: id, start, end: cursor, leg: { day, from: index ? ids[index - 1] : "hotel", to: id, mode: "WALK" as const, minutes: 10, meters: 700 } };
    }) };
  }) };
  return persistedPlan(schedule, city, {});
}

describe("draft plans", () => {
  it("stays current through notes and spare-time places, and not through planning changes", () => {
    const draft = newDraft(trip, planOf(trip, [[louvre.id, gardens.id], [orsay.id]]), new Date("2026-10-01T09:00:00Z"));
    expect(draft).toMatchObject({ createdAt: "2026-10-01T09:00:00.000Z", base: draftBase(trip) });
    expect(draftCurrent(draft, { ...trip, stops: trip.stops.map((stop) => stop.id === gardens.id ? { ...stop, note: "Closed Mondays" } : stop) })).toBe(true);
    expect(draftCurrent(draft, { ...trip, stops: [...trip.stops, { ...newStop("Shakespeare and Company"), spare: true, optional: true }] })).toBe(true);
    expect(draftCurrent(draft, { ...trip, stops: trip.stops.map((stop) => stop.id === orsay.id ? { ...stop, duration: 60 } : stop) })).toBe(false);
    expect(draftCurrent(draft, { ...trip, dailyStart: "08:00" })).toBe(false);
  });

  it("must carry its itinerary, and belong to a city in the trip", () => {
    const plan = planOf(trip, [[louvre.id], [orsay.id]]);
    expect(planDraftSchema.safeParse({ createdAt: "2026-10-01T09:00:00Z", base: "abc", plan: { days: plan.days, omitted: plan.omitted } }).success).toBe(false);
    const draft = newDraft(trip, plan);
    const journey = { id: crypto.randomUUID(), title: "Paris", cities: [trip], plans: {} };
    expect(journeySchema.safeParse({ ...journey, drafts: { [trip.id]: draft } }).success).toBe(true);
    expect(journeySchema.safeParse({ ...journey, drafts: { [crypto.randomUUID()]: draft } }).error?.issues[0].message).toBe("A draft plan belongs to an unknown city.");
  });

  it("keeps the draft's planning with the notes and spare-time places as they are now", () => {
    const planned: Trip = { ...trip, dailyStart: "08:30", stops: trip.stops.map((stop) => stop.id === gardens.id ? { ...stop, duration: 60 } : stop) };
    const spare = { ...newStop("Shakespeare and Company"), spare: true as const, optional: true };
    const current: Trip = { ...trip, stops: [...trip.stops.map((stop) => stop.id === gardens.id ? { ...stop, note: "Closed Mondays" } : stop.id === louvre.id ? { ...stop, about: { what: "Art", expect: "Queues", todo: "" } } : stop), spare] };
    const accepted = acceptedDraftTrip(current, planned);
    expect(accepted.dailyStart).toBe("08:30");
    expect(accepted.stops.map((stop) => stop.name)).toEqual(["Louvre Museum", "Luxembourg Gardens", "Musée d'Orsay", "Shakespeare and Company"]);
    expect(accepted.stops[1]).toMatchObject({ duration: 60, note: "Closed Mondays" });
    expect(accepted.stops[0].about).toEqual({ what: "Art", expect: "Queues", todo: "" });
    // A note deleted since is gone; a spare-time place removed since stays removed.
    const removed = acceptedDraftTrip({ ...trip, stops: trip.stops.map((stop) => stop.id === gardens.id ? { ...stop, note: undefined } : stop) }, { ...planned, stops: [...planned.stops, spare] });
    expect(removed.stops[1].note).toBeUndefined();
    expect(removed.stops.some((stop) => stop.id === spare.id)).toBe(false);
  });

  it("says what a draft changes from the accepted plan", () => {
    const accepted = planOf(trip, [[louvre.id, gardens.id], [orsay.id]]);
    const planned: Trip = { ...trip, dailyStart: "08:30", stops: trip.stops.map((stop) => stop.id === louvre.id ? { ...stop, duration: 90 } : stop) };
    const draft = planOf(planned, [[louvre.id], [orsay.id]], [gardens.id]);
    expect(planChanges(accepted, { trip: planned, days: draft.days })).toEqual(["Days 09:00–18:00 → 08:30–18:00", "Louvre Museum: 120 → 90 min", "Luxembourg Gardens left out"]);
    const moved = planOf(trip, [[louvre.id, orsay.id], [gardens.id]]);
    expect(planChanges(planOf(trip, [[louvre.id], [orsay.id]], [gardens.id]), { trip, days: moved.days })).toEqual(["Musée d'Orsay: Day 2 → Day 1", "+ Luxembourg Gardens · Day 2"]);
    expect(planChanges(accepted, { trip, days: accepted.days })).toEqual([]);
    expect(planChanges(null, { trip, days: accepted.days })).toEqual([]);
  });
});
