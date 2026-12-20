import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { newDayProgress } from "./day-recovery";
import { formatMinute, minuteAt, newStop, newTrip, persistedPlan, type DayPlan, type Place, type Schedule, type TravelEdge, type Trip } from "./trip";
import { cityCoffees, coffeeDetour, dayCoffees, dayExtras, dayMeals, daySummary, directionsUrl, durationLabel, extraFit, extraFitLabel, leaveBy, markDone, markPending, markSkipped, mealSearch, mealSoon, minuteNow, nextVisit, placeDirections, rankedCoffees, rankedExtras, rankedShortPlans, shortPlanFit, shortPlans, startingDay, tripModeDays, visitStatus, walkDirections, type DayExtra } from "./trip-mode";

const place = (id: string, name: string): Place => ({ id, name, address: `${name} street`, location: { lat: 52.37, lng: 4.89 } });
const leg = (from: string, to: string, minutes: number, mode: TravelEdge["mode"] = "WALK"): TravelEdge => ({ day: 0, from, to, mode, minutes, meters: 900 });

function fixture() {
  const coffee = { ...newStop("Sango Coffee"), placeId: "g-sango", duration: 45 };
  const museum = { ...newStop("Rijksmuseum"), placeId: "g-rijks", day: 0, fixedTime: "11:00", duration: 120 };
  const dinner = { ...newStop("FUKU"), placeId: "g-fuku", duration: 60 };
  const amsterdam: Trip = { ...newTrip(), city: "Amsterdam", hotel: "Motel One", startDate: "2026-12-24", days: 2, timeZone: "Europe/Amsterdam", dailyStart: "09:00", dailyEnd: "21:00", stops: [coffee, museum, dinner] };
  const at = (day: number, time: string) => minuteAt(amsterdam, day, time);
  const days: DayPlan[] = [
    { day: 0, date: "2026-12-24", visits: [
      { stopId: coffee.id, start: at(0, "09:30"), end: at(0, "10:15"), leg: leg("hotel", coffee.id, 15) },
      { stopId: museum.id, start: at(0, "11:00"), end: at(0, "13:00"), leg: leg(coffee.id, museum.id, 20, "TRANSIT") },
    ], returnLeg: leg(museum.id, "hotel", 25) },
    { day: 1, date: "2026-12-25", visits: [{ stopId: dinner.id, start: at(1, "18:00"), end: at(1, "19:00"), leg: leg("hotel", dinner.id, 10) }], returnLeg: leg(dinner.id, "hotel", 10) },
  ];
  const schedule: Schedule = { generatedAt: "2026-10-14T06:00:00Z", warnings: [], omitted: [], days };
  const places = { hotel: place("g-hotel", "Motel One"), [coffee.id]: place("g-sango", "Sango Coffee"), [museum.id]: place("g-rijks", "Rijksmuseum"), [dinner.id]: place("g-fuku", "FUKU") };
  const brussels: Trip = { ...newTrip(), city: "Brussels", startDate: "2026-12-26", days: 1, timeZone: "Europe/Brussels", stops: [newStop("Grand Place")] };
  return { amsterdam, brussels, coffee, museum, dinner, places, plans: { [amsterdam.id]: persistedPlan(schedule, amsterdam, places) } };
}
// 10:00 in Amsterdam on 24 December is 09:00 UTC.
const christmasEve = Temporal.Instant.from("2026-12-24T09:00:00Z");

describe("trip mode days", () => {
  it("lists planned days across cities and knows which one is today in the city's time zone", () => {
    const { amsterdam, brussels, coffee, plans } = fixture();
    const days = tripModeDays([amsterdam, brussels], plans, undefined, christmasEve);
    expect(days.map((entry) => [entry.label, entry.city, entry.isToday, entry.stale])).toEqual([["Day 1 · Thu 24 Dec", "Amsterdam", true, false], ["Day 2 · Fri 25 Dec", "Amsterdam", false, false]]);
    // 23:30 UTC on the 24th is already the 25th in Amsterdam.
    expect(tripModeDays([amsterdam], plans, undefined, Temporal.Instant.from("2026-12-24T23:30:00Z")).map((entry) => entry.isToday)).toEqual([false, true]);
    expect(startingDay(days)?.day).toBe(0);
    expect(startingDay(tripModeDays([amsterdam], plans, undefined, Temporal.Instant.from("2026-11-01T09:00:00Z")), { cityId: amsterdam.id, day: 1 })?.day).toBe(1);
    expect(tripModeDays([{ ...amsterdam, dailyEnd: "20:00" }], plans, undefined, christmasEve)[0].stale).toBe(true);
    // A must-see set on a planned place leaves the plan as it is.
    const coffeeMustSee = { ...amsterdam, stops: amsterdam.stops.map((stop) => stop.id === coffee.id ? { ...stop, priority: 5 } : stop) };
    expect(tripModeDays([coffeeMustSee], plans, undefined, christmasEve)[0].stale).toBe(false);
  });

  it("shows today's replan instead of the accepted day once there is one", () => {
    const { amsterdam, museum, places, plans } = fixture();
    const replanned: DayPlan = { day: 0, date: "2026-12-24", visits: [{ stopId: museum.id, start: minuteAt(amsterdam, 0, "11:00"), end: minuteAt(amsterdam, 0, "12:30"), leg: leg("hotel", museum.id, 20) }] };
    const progress = { ...newDayProgress(amsterdam, 0, plans[amsterdam.id].days[0].stopIds), remaining: { stopIds: [museum.id], durations: { [museum.id]: 90 }, skipped: [], snapshot: { trip: amsterdam, day: replanned, checkedAt: "2026-12-24T09:00:00Z", departureAt: "2026-12-24T09:00:00Z", origin: { id: "hotel" as const }, places } } };
    const [today] = tripModeDays([amsterdam], plans, { [amsterdam.id]: { "2026-12-24": progress } }, christmasEve);
    expect(today.replanned).toBe(true);
    expect(today.plan.visits.map((visit) => visit.end - visit.start)).toEqual([90]);
    // Setting off at 10:40 leaves room for breakfast, but a day replanned since it began has had it.
    expect(dayMeals(today).map((gap) => gap.meal)).toEqual(["lunch", "dinner"]);
  });

  it("finds the next visit, when to leave and a summary of the day", () => {
    const { amsterdam, coffee, museum, plans } = fixture();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    expect(nextVisit(today)?.stopId).toBe(coffee.id);
    expect(leaveBy(today.plan.visits[1])).toBe(minuteAt(amsterdam, 0, "10:40"));
    expect(daySummary(today.plan)).toEqual({ stops: 2, leave: minuteAt(amsterdam, 0, "09:15"), back: minuteAt(amsterdam, 0, "13:25"), travel: 60 });
    expect(durationLabel(60)).toBe("1 h");
    expect(durationLabel(85)).toBe("1 h 25 min");
    const done = { ...today, progress: markDone(today, coffee.id, minuteNow(today, christmasEve)) };
    expect(visitStatus(done.progress, coffee.id)).toBe("done");
    expect(nextVisit(done)?.stopId).toBe(museum.id);
    const skipped = { ...done, progress: markSkipped(done, museum) };
    expect(nextVisit(skipped)).toBeUndefined();
  });

  it("records Done as a visit ending now that never overlaps the previous one, and Skip of a booking as missed", () => {
    const { amsterdam, coffee, museum, plans } = fixture();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const now = minuteNow(today, christmasEve);
    expect(now).toBe(minuteAt(amsterdam, 0, "10:00"));
    const first = markDone(today, coffee.id, now);
    expect(first.completed).toEqual([{ stopId: coffee.id, start: minuteAt(amsterdam, 0, "09:15"), end: now }]);
    expect(first).toMatchObject({ version: 1, originId: coffee.id, readyAt: now, date: "2026-12-24" });
    // Marked done 30 minutes later: the two-hour museum visit cannot start before the coffee ended.
    const second = markDone({ ...today, progress: first }, museum.id, now + 30);
    expect(second.completed.at(-1)).toEqual({ stopId: museum.id, start: now, end: now + 30 });
    const missed = markSkipped(today, museum);
    expect(missed).toMatchObject({ skipped: [museum.id], missedBookings: [museum.id], version: 1 });
    expect(markSkipped(today, coffee).missedBookings).toEqual([]);
  });

  it("undoes one visit any time that day, keeping the others", () => {
    const { amsterdam, coffee, museum, plans } = fixture();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const now = minuteNow(today, christmasEve);
    const first = markDone(today, coffee.id, now);
    const second = markDone({ ...today, progress: first }, museum.id, now + 30);
    // The coffee was tapped by mistake; the museum visit stays done and the day still carries on from it.
    const undone = markPending({ ...today, progress: second }, coffee.id);
    expect(undone).toMatchObject({ version: 3, completed: [{ stopId: museum.id }], originId: museum.id, readyAt: now + 30 });
    expect(visitStatus(undone, coffee.id)).toBe("pending");
    // The last one undone too: back to the hotel, free from no particular time.
    expect(markPending({ ...today, progress: undone }, museum.id)).toMatchObject({ completed: [], originId: "hotel", readyAt: null });
    // A skipped booking is no longer missed.
    const missed = markSkipped(today, museum);
    expect(markPending({ ...today, progress: missed }, museum.id)).toMatchObject({ skipped: [], missedBookings: [], version: 2 });
  });

  it("shows a meal the day leaves out as it comes up, and looks near you for somewhere to eat from now", () => {
    const { amsterdam, plans } = fixture();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const lunch = dayMeals(today).find((gap) => gap.meal === "lunch")!;
    expect(lunch).toMatchObject({ start: minuteAt(amsterdam, 0, "12:25"), end: minuteAt(amsterdam, 0, "13:25"), nearName: "Rijksmuseum" });
    // From half an hour before until it would end.
    expect(["11:50", "11:55", "13:24", "13:25"].map((time) => mealSoon(lunch, minuteAt(amsterdam, 0, time)))).toEqual([false, true, true, false]);
    // Near you in the city, from now for an hour; from a phone in another country, near the museum.
    expect(mealSearch(lunch, minuteAt(amsterdam, 0, "12:00"), { lat: 52.36, lng: 4.88 })).toEqual({ location: { lat: 52.36, lng: 4.88 }, here: true, start: minuteAt(amsterdam, 0, "12:25"), end: minuteAt(amsterdam, 0, "13:25") });
    expect(mealSearch(lunch, minuteAt(amsterdam, 0, "12:50") + 0.4, { lat: 51.5, lng: -0.12 })).toEqual({ location: lunch.location, here: false, start: minuteAt(amsterdam, 0, "12:51"), end: minuteAt(amsterdam, 0, "13:51") });
    expect(mealSearch({ start: 23 * 60, end: 24 * 60 + 15, location: lunch.location }, 23 * 60 + 10)).toMatchObject({ start: 23 * 60 + 10, end: 24 * 60 - 1 });
    // A meal place pinned to the day since fills it.
    const withLunch: Trip = { ...amsterdam, stops: [...amsterdam.stops, { ...newStop("Foodhallen"), day: 0, kind: "meal", slot: "lunch" }] };
    expect(dayMeals(tripModeDays([withLunch], plans, undefined, christmasEve)[0]).map((gap) => gap.meal)).toEqual(["dinner"]);
    const walk = new URL(placeDirections({ id: "g-foodhallen", name: "Foodhallen" }));
    expect([walk.searchParams.has("origin"), walk.searchParams.get("destination_place_id"), walk.searchParams.get("travelmode")]).toEqual([false, "g-foodhallen", "walking"]);
  });

  it("links directions from the previous stop, or from wherever the phone is", () => {
    const { places, coffee, museum } = fixture();
    const edge = leg(coffee.id, museum.id, 20, "TRANSIT");
    const planned = new URL(directionsUrl(edge, places));
    expect(planned.searchParams.get("origin_place_id")).toBe("g-sango");
    expect(planned.searchParams.get("destination_place_id")).toBe("g-rijks");
    expect(planned.searchParams.get("travelmode")).toBe("transit");
    const here = new URL(directionsUrl(edge, places, { fromHere: true }));
    expect(here.searchParams.has("origin")).toBe(false);
    expect(here.searchParams.get("destination")).toBe("Rijksmuseum");
    const station = new URL(directionsUrl(leg(museum.id, "hotel", 10), { ...places, departure: place("g-centraal", "Amsterdam Centraal") }, { toDeparture: true }));
    expect(station.searchParams.get("destination_place_id")).toBe("g-centraal");
  });
});

describe("extra places", () => {
  // About 1 km north of the hotel, and 4 km east.
  const near = { lat: 52.379, lng: 4.89 }, east = { lat: 52.37, lng: 4.95 };
  function extras(hours?: Place["hours"]) {
    const base = fixture();
    const park = { ...newStop("Vondelpark"), placeId: "g-vondel", location: near, optional: true, spare: true as const, duration: 30 };
    const hall = { ...newStop("Foodhallen"), placeId: "g-hall", location: east, optional: true, duration: 45, note: "Bitterballen" };
    const nemo = { ...newStop("NEMO"), placeId: "g-nemo", location: near, optional: true, spare: true as const, day: 1 };
    const unmapped = { ...newStop("Somewhere"), optional: true, spare: true as const };
    const amsterdam: Trip = { ...base.amsterdam, stops: [...base.amsterdam.stops, park, hall, nemo, unmapped] };
    const places = { ...base.places, ...(hours ? { [park.id]: { ...place("g-vondel", "Vondelpark"), location: near, hours } } : {}) };
    const schedule = { ...base.plans[base.amsterdam.id].snapshot!.schedule, omitted: [hall.id] };
    const plans = { [amsterdam.id]: persistedPlan(schedule, amsterdam, places) };
    return { ...base, amsterdam, plans, park, hall, nemo };
  }
  // Thursday 24 December.
  const thursday = (from: string, to: string): Place["hours"] => {
    const [openHour, openMinute] = from.split(":").map(Number), [closeHour, closeMinute] = to.split(":").map(Number);
    return [{ open: { day: 4, hour: openHour, minute: openMinute }, close: { day: 4, hour: closeHour, minute: closeMinute } }];
  };

  it("offers places kept for spare time and optional ones the plan left out, on the days they can go", () => {
    const { amsterdam, plans, park, hall } = extras();
    const [today, tomorrow] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    expect(dayExtras(today, plans, undefined).map((extra) => [extra.name, extra.duration, extra.note, extra.open])).toEqual([["Vondelpark", 30, undefined, null], ["Foodhallen", 45, "Bitterballen", null]]);
    expect(dayExtras(tomorrow, plans, undefined).map((extra) => extra.name)).toEqual(["Vondelpark", "Foodhallen", "NEMO"]);
    // Done on another day, or added to one, it's no longer an extra.
    const execution = { [amsterdam.id]: { "2026-12-25": { ...newDayProgress(amsterdam, 1, plans[amsterdam.id].days[1].stopIds), completed: [{ stopId: park.id, start: 600, end: 630 }], added: [hall.id] } } };
    expect(dayExtras(today, plans, execution)).toEqual([]);
  });

  it("estimates how one fits from now: the walk, its hours, the next booking and the end of the day", () => {
    const { amsterdam, plans } = extras();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const clock = (minute: number) => formatMinute(amsterdam, 0, minute);
    const [vondelpark] = dayExtras(today, plans, undefined);
    // A 16-minute walk from the hotel and half an hour there runs into the 11:00 booking; a quarter of an hour doesn't.
    const ten = minuteNow(today, christmasEve);
    const tight = extraFit(today, vondelpark, ten);
    expect(tight).toMatchObject({ away: 16, walk: true, open: true, booking: minuteAt(amsterdam, 0, "11:00"), missesBooking: true, fits: false });
    expect(extraFitLabel(tight, clock)).toBe("Not before your 11:00 booking");
    expect(extraFitLabel(extraFit(today, { ...vondelpark, duration: 15 }, ten), clock)).toBe("Fits before your 11:00 booking");
    // From the phone while it's in the city.
    expect(extraFit(today, vondelpark, ten, near).away).toBe(1);
    expect(extraFit(today, vondelpark, ten, { lat: 51.5, lng: -0.12 }).away).toBe(16);
    // Late in the evening it would end after the day does.
    expect(extraFitLabel(extraFit(today, vondelpark, minuteAt(amsterdam, 0, "20:50")), clock)).toBe("Not before the day ends");
    // Closing at 10:20, it's closed by the time the visit would end; open until 18:00, it says so in the afternoon.
    const closing = extras(thursday("08:00", "10:20"));
    const [closingToday] = tripModeDays([closing.amsterdam], closing.plans, undefined, christmasEve);
    const [early] = dayExtras(closingToday, closing.plans, undefined);
    expect(early.open).toEqual([[480, 620]]);
    expect(extraFitLabel(extraFit(closingToday, early, ten), clock)).toBe("Closed then");
    const evening = extras(thursday("08:00", "18:00"));
    const [eveningToday] = tripModeDays([evening.amsterdam], evening.plans, undefined, christmasEve);
    expect(extraFitLabel(extraFit(eveningToday, dayExtras(eveningToday, evening.plans, undefined)[0], minuteAt(amsterdam, 0, "14:00")), clock)).toBe("Open until 18:00");
    // Those that fit come first, then the nearest: the 25-minute trip to Foodhallen before the closed park.
    expect(rankedExtras(closingToday, dayExtras(closingToday, closing.plans, undefined), minuteAt(amsterdam, 0, "14:00")).map(({ extra, fit }) => [extra.name, fit.away, fit.walk, fit.fits])).toEqual([["Foodhallen", 25, false, true], ["Vondelpark", 16, true, false]]);
  });
});

describe("short plans", () => {
  // Metres north and east of central Amsterdam.
  const at = (north: number, east = 0) => ({ lat: 52.37 + north / 111_320, lng: 4.89 + east / (111_320 * Math.cos(52.37 * Math.PI / 180)) });
  const extra = (name: string, location: { lat: number; lng: number }, duration = 30, open: [number, number][] | null = null): DayExtra => ({ stopId: crypto.randomUUID(), placeId: `g-${name}`, name, location, duration, open });
  const today = () => { const { amsterdam, plans } = fixture(); return tripModeDays([amsterdam], plans, undefined, christmasEve)[0]; };
  const names = (plans: { stops: DayExtra[] }[]) => plans.map((plan) => plan.stops.map((stop) => stop.name));

  it("groups extras a short walk apart, in the order that walks least, and leaves a far one out", () => {
    const cafe = extra("Café Papeneiland", at(0)), market = extra("Noordermarkt", at(400)), church = extra("Westerkerk", at(800)), nemo = extra("NEMO", at(3000));
    const [plan, ...rest] = shortPlans(today(), [church, nemo, market, cafe]);
    expect(rest).toEqual([]);
    expect(plan).toMatchObject({ name: "Around Café Papeneiland", walks: [6, 6], walking: 12, total: 102, window: null });
    expect(names([plan])).toEqual([["Café Papeneiland", "Noordermarkt", "Westerkerk"]]);
    // A must-see names the plan and leads it.
    const entry = today();
    const mustSee = { ...church, stopId: crypto.randomUUID() };
    const withMustSee = { ...entry, cityTrip: { ...entry.cityTrip, stops: [...entry.cityTrip.stops, { ...newStop("Westerkerk"), id: mustSee.stopId, priority: 4 }] } };
    expect(shortPlans(withMustSee, [cafe, market, mustSee]).map((found) => [found.name, found.stops[0].name])).toEqual([["Around Westerkerk", "Westerkerk"]]);
  });

  it("keeps each plan to four places and three hours, with each place in one plan", () => {
    const six = ["A", "B", "C", "D", "E", "F"].map((name, index) => extra(name, at(index * 200)));
    const plans = shortPlans(today(), six);
    expect(plans.map((plan) => plan.stops.length)).toEqual([4, 2]);
    expect(new Set(plans.flatMap((plan) => plan.stops.map((stop) => stop.stopId))).size).toBe(6);
    // Three hour-long visits and the walks between them run past three hours, so only two go together.
    const long = shortPlans(today(), ["A", "B", "C"].map((name, index) => extra(name, at(index * 200), 60)));
    expect(long.map((plan) => [plan.stops.length, plan.total <= 180])).toEqual([[2, true]]);
  });

  it("orders places by their hours and says when the plan can be done, leaving out one closed today", () => {
    // 09:00–12:00 and 10:00–18:00: the one closing first goes first; starting from 09:10, after 11:15 it's too late.
    const gallery = extra("Gallery", at(400), 45, [[540, 720]]), shop = extra("Shop", at(0), 45, [[600, 1080]]);
    const [plan] = shortPlans(today(), [shop, gallery]);
    expect(names([plan])).toEqual([["Gallery", "Shop"]]);
    expect(plan).toMatchObject({ total: 96, window: [550, 771] });
    // Open only 09:00–10:00, the gallery can't come after the shop.
    const early = { ...gallery, open: [[540, 600]] as [number, number][] };
    expect(names(shortPlans(today(), [shop, early]))).toEqual([["Gallery", "Shop"]]);
    expect(shortPlans(today(), [shop, { ...gallery, open: [[540, 580]] }])).toEqual([]);
    // Open late, it's still done by the end of the day at 21:00.
    expect(shortPlans(today(), [extra("Bar", at(0), 45, [[1080, 1560]]), extra("Club", at(400), 45, [[1080, 1560]])])[0].window).toEqual([1080, 1256]);
    const closed = extra("Closed", at(200), 30, []);
    expect(names(shortPlans(today(), [shop, gallery, closed]))).toEqual([["Gallery", "Shop"]]);
  });

  it("says whether a plan fits from now, and gives walking directions through it", () => {
    const entry = today();
    const clock = (minute: number) => formatMinute(entry.cityTrip, 0, minute);
    const near = { lat: 52.379, lng: 4.89 };
    const plans = shortPlans(entry, [extra("Park", near), extra("Bakery", { lat: 52.3795, lng: 4.891 })]);
    // 16 minutes from the hotel, and an hour there with the walk, it runs into the 11:00 booking.
    const ten = minuteNow(entry, christmasEve);
    expect(extraFitLabel(shortPlanFit(entry, plans[0], ten), clock)).toBe("Not before your 11:00 booking");
    expect(rankedShortPlans(entry, plans, minuteAt(entry.cityTrip, 0, "14:00"))[0].fit.fits).toBe(true);
    const url = new URL(walkDirections(plans[0].stops));
    expect(Object.fromEntries(url.searchParams)).toEqual({ api: "1", destination: plans[0].stops[1].name, destination_place_id: plans[0].stops[1].placeId, waypoints: plans[0].stops[0].name, waypoint_place_ids: plans[0].stops[0].placeId, travelmode: "walking" });
    expect(new URL(walkDirections([{ placeId: "g-a", name: "A|B" }, { placeId: "g-b", name: "B" }, { placeId: "g-c", name: "C" }])).searchParams.get("waypoints")).toBe("A B|B");
  });
});

describe("grab a coffee", () => {
  // The hotel, the next visit about 1 km east, a café halfway along, and one 1 km north of the hotel.
  const hotel = { lat: 52.37, lng: 4.89 }, nextAt = { lat: 52.37, lng: 4.905 }, halfway = { lat: 52.37, lng: 4.8975 }, north = { lat: 52.379, lng: 4.89 };
  function coffees(hours?: Place["hours"]) {
    const base = fixture();
    const bocca = { ...newStop("Bocca"), placeId: "g-bocca", location: halfway, kind: "coffee" as const, optional: true, spare: true as const, duration: 20 };
    const lot = { ...newStop("Lot Sixty One"), placeId: "g-lot", location: north, kind: "coffee" as const, day: 1, duration: 20 };
    const black = { ...newStop("Back to Black"), placeId: "g-black", location: north, source: "Pour-over at Back to Black", duration: 20 };
    const unmapped = { ...newStop("Somewhere Coffee"), optional: true, spare: true as const };
    const park = { ...newStop("Vondelpark"), placeId: "g-vondel", location: halfway, optional: true, spare: true as const };
    const amsterdam: Trip = { ...base.amsterdam, stops: [...base.amsterdam.stops, bocca, lot, black, unmapped, park] };
    const places = { ...base.places, hotel: { ...base.places.hotel, location: hotel }, [base.coffee.id]: { ...base.places[base.coffee.id], location: nextAt }, ...(hours ? { [bocca.id]: { ...place("g-bocca", "Bocca"), location: halfway, hours } } : {}) };
    const plans = { [amsterdam.id]: persistedPlan(base.plans[base.amsterdam.id].snapshot!.schedule, amsterdam, places) };
    return { ...base, amsterdam, plans, bocca, lot, black };
  }

  it("offers the city's coffee places except one still to come today, and which today can take next", () => {
    const { amsterdam, plans, coffee, lot } = coffees();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    // Sango Coffee is still to come today; the park isn't coffee, and one café has no place on the map.
    expect(dayCoffees(today).map((place) => [place.name, place.addable])).toEqual([["Bocca", true], ["Lot Sixty One", false], ["Back to Black", true]]);
    // The iPhone app gets it anyway, and leaves it out while it's still to come.
    expect(cityCoffees(today).map((place) => [place.name, place.addable])).toEqual([["Sango Coffee", false], ["Bocca", true], ["Lot Sixty One", false], ["Back to Black", true]]);
    // Done today, it can be had again, but only with directions.
    const progress = markDone(today, coffee.id, minuteNow(today, christmasEve));
    const [after] = tripModeDays([amsterdam], plans, { [amsterdam.id]: { [today.date]: progress } }, christmasEve);
    expect(dayCoffees(after).map((place) => [place.name, place.addable])).toEqual([["Sango Coffee", false], ["Bocca", true], ["Lot Sixty One", false], ["Back to Black", true]]);
    // Free to go any day, it can be added; booked, it can't.
    const free = { ...today, cityTrip: { ...today.cityTrip, stops: today.cityTrip.stops.map((stop) => stop.id === lot.id ? { ...stop, day: null } : stop) } };
    expect(dayCoffees(free).find((place) => place.name === "Lot Sixty One")?.addable).toBe(true);
    const booked = { ...today, cityTrip: { ...today.cityTrip, stops: today.cityTrip.stops.map((stop) => stop.id === lot.id ? { ...stop, day: 0, fixedTime: "15:00" } : stop) } };
    expect(dayCoffees(booked).find((place) => place.name === "Lot Sixty One")?.addable).toBe(false);
  });

  it("measures the detour on the way to the next visit, or back at the end of the day", () => {
    const { amsterdam, plans, coffee, museum } = coffees();
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const [bocca, lot] = dayCoffees(today);
    // Halfway along the walk to the next visit, it's on the way; north of the hotel, it isn't.
    expect(coffeeDetour(today, bocca)).toBe(0);
    expect(coffeeDetour(today, lot)).toBe(15);
    // From the phone, standing at the café.
    expect(coffeeDetour(today, lot, north)).toBe(0);
    // With everything done, it's the way back to the hotel from the phone.
    let progress = markDone(today, coffee.id, minuteAt(amsterdam, 0, "10:15"));
    progress = markDone({ ...today, progress }, museum.id, minuteAt(amsterdam, 0, "13:00"));
    const [done] = tripModeDays([amsterdam], plans, { [amsterdam.id]: { [today.date]: progress } }, Temporal.Instant.from("2026-12-24T12:30:00Z"));
    expect(nextVisit(done)).toBeUndefined();
    expect(coffeeDetour(done, bocca, hotel)).toBe(16);
  });

  it("puts those that fit first, then the smallest detour", () => {
    const { amsterdam, plans } = coffees(thursdayHours("08:00", "09:00"));
    const [today] = tripModeDays([amsterdam], plans, undefined, christmasEve);
    const ranked = rankedCoffees(today, dayCoffees(today), minuteAt(amsterdam, 0, "14:00"));
    // Bocca is on the way but closed; of the two north, both 15 minutes out of the way, the nearer comes first.
    expect(ranked.map(({ coffee, detour, fit }) => [coffee.name, detour, fit.fits])).toEqual([["Lot Sixty One", 15, true], ["Back to Black", 15, true], ["Bocca", 0, false]]);
  });
});

function thursdayHours(from: string, to: string): Place["hours"] {
  const [openHour, openMinute] = from.split(":").map(Number), [closeHour, closeMinute] = to.split(":").map(Number);
  return [{ open: { day: 4, hour: openHour, minute: openMinute }, close: { day: 4, hour: closeHour, minute: closeMinute } }];
}
