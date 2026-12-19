import { describe, expect, it } from "vitest";
import { assignDays } from "./days";
import { newStop, newTrip, planningPreferences } from "./trip";

describe("large itinerary day assignment", () => {
  it.each([26, 60])("assigns %i stops within daily capacity without changing bookings", async (count) => {
    const trip = { ...newTrip(), days: 7, stops: Array.from({ length: count }, (_, index) => ({ ...newStop(`Place ${index}`), duration: 30 })) };
    trip.stops[0] = { ...trip.stops[0], day: 2, fixedTime: "10:00" };
    const input = { ...trip, planning: { ...planningPreferences(trip), maxStopsPerDay: 10 } };
    const locations = Object.fromEntries(["hotel", ...trip.stops.map((stop) => stop.id)].map((id, index) => [id, { lat: 48.8, lng: 2.3 + index * 0.001 }]));
    const grouped = await assignDays(input, locations);
    expect(grouped.stops).toHaveLength(count);
    expect(grouped.stops[0]).toEqual(trip.stops[0]);
    for (let day = 0; day < trip.days; day++) expect(grouped.stops.filter((stop) => stop.day === day).length).toBeLessThanOrEqual(10);
    expect(trip.stops[1].day).toBeNull();
  });
  it("respects booking gaps and omits optional visits that cannot fit", async () => {
    const trip = { ...newTrip(), days: 2, dailyEnd: "12:00", stops: [
      { ...newStop("Booking"), day: 0, fixedTime: "10:00", duration: 30, buffer: 0 },
      { ...newStop("Long visit"), duration: 100 },
      { ...newStop("Optional"), duration: 200, optional: true },
    ] };
    const locations = Object.fromEntries(["hotel", ...trip.stops.map((stop) => stop.id)].map((id) => [id, { lat: 48.8, lng: 2.3 }]));
    const grouped = await assignDays(trip, locations);
    expect(grouped.stops).toHaveLength(2);
    expect(grouped.stops[1].day).toBe(1);
    await expect(assignDays({ ...trip, stops: trip.stops.map((stop) => ({ ...stop, optional: false })) }, locations)).rejects.toThrow("daily limits");
  });
  it("gives a coffee place kept for spare time to a day short of coffees, but not one far away", async () => {
    const cafe = (name: string, day: number | null, spare = false) => ({ ...newStop(name), kind: "coffee" as const, duration: 30, day, ...(spare ? { optional: true, spare: true as const } : {}) });
    const [toki, fuku] = [cafe("Toki", 0), cafe("Fuku", 0)];
    const museum = { ...newStop("Museum"), kind: "sight" as const, duration: 120, day: 1 };
    const [near, far] = [cafe("Near café", null, true), cafe("Far café", null, true)];
    const trip = { ...newTrip(), days: 2, stops: [toki, fuku, museum, near, far] };
    // Day 1 is in the east; the near café is beside day 2's museum, the far one 40 km out.
    const at: Record<string, { lat: number; lng: number }> = { hotel: { lat: 48.85, lng: 2.35 }, [toki.id]: { lat: 48.85, lng: 2.40 }, [fuku.id]: { lat: 48.85, lng: 2.40 }, [museum.id]: { lat: 48.85, lng: 2.30 }, [near.id]: { lat: 48.851, lng: 2.301 }, [far.id]: { lat: 49.2, lng: 2.30 } };
    const grouped = await assignDays(trip, at);
    expect(grouped.stops.find((stop) => stop.id === near.id)?.day).toBe(1);
    expect(grouped.stops.some((stop) => stop.id === far.id)).toBe(false);
  });
});