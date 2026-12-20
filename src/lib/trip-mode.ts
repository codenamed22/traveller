import { Temporal } from "@js-temporal/polyfill";
import { dayMembers, dayProgressSchema, newDayProgress, recoveryMinute, type DayProgress } from "./day-recovery";
import { routineGaps, type RoutineGap } from "./gaps";
import type { Journey } from "./journey";
import { meters } from "./nearby";
import { legEnd } from "./transport";
import { dayEnd, dayStart, planningKey, plannedStopIds, tripDate, type DayPlan, type Place, type RouteLeg, type SavedPlan, type Stop, type Trip, type Visit } from "./trip";
import { openingIntervals, visitTiming } from "./visit-slots";

// One day of an accepted itinerary as trip mode shows it. `trip` and `places` belong to the plan being shown (the accepted
// snapshot, or today's replan); `cityTrip` is the city as it is now, which keys and validates day progress like the planner.
// `started` is today or a day gone by.
export type TripModeDay = {
  key: string; cityId: string; city: string; cityTrip: Trip; day: number; date: string; label: string; isToday: boolean; started: boolean;
  trip: Trip; places: Record<string, Place>; plan: DayPlan; stopIds: string[]; stale: boolean; replanned: boolean; progress?: DayProgress;
};

export const dayLabel = (date: string) => Temporal.PlainDate.from(date).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short" });

function cityToday(trip: Trip, now: Temporal.Instant) {
  try { return now.toZonedDateTimeISO(trip.timeZone).toPlainDate().toString(); } catch { return ""; }
}

export function tripModeDays(cities: Trip[], plans: Record<string, SavedPlan>, execution: Journey["execution"], now: Temporal.Instant): TripModeDay[] {
  return cities.flatMap((city) => {
    const snapshot = plans[city.id]?.snapshot;
    if (!snapshot) return [];
    const today = cityToday(city, now);
    const planned = plannedStopIds(snapshot.schedule.days);
    const stale = planningKey(snapshot.trip, planned, snapshot.schedule.omitted) !== planningKey(city, planned, snapshot.schedule.omitted);
    return snapshot.schedule.days.map((planned) => {
      let date: string;
      try { date = tripDate(city, planned.day); } catch { date = planned.date; }
      const progress = execution?.[city.id]?.[date];
      const replan = progress?.remaining?.snapshot;
      const stopIds = plans[city.id].days.find((entry) => entry.day === planned.day)?.stopIds ?? planned.visits.map((visit) => visit.stopId);
      return {
        key: `${city.id}:${planned.day}`, cityId: city.id, city: city.city, cityTrip: city, day: planned.day, date, label: `Day ${planned.day + 1} · ${dayLabel(date)}`,
        isToday: date === today, started: Boolean(today) && date <= today, trip: replan?.trip ?? snapshot.trip, places: replan?.places ?? snapshot.places, plan: replan?.day ?? planned,
        stopIds, stale, replanned: Boolean(replan), ...(progress ? { progress } : {}),
      };
    });
  });
}

export function startingDay(days: TripModeDay[], preferred?: { cityId: string; day: number }) {
  return days.find((entry) => entry.isToday) ?? days.find((entry) => entry.cityId === preferred?.cityId && entry.day === preferred.day) ?? days[0];
}

export type VisitStatus = "done" | "skipped" | "pending";
export function visitStatus(progress: DayProgress | undefined, stopId: string): VisitStatus {
  if (!progress) return "pending";
  if (progress.completed.some((visit) => visit.stopId === stopId)) return "done";
  return progress.skipped.includes(stopId) || progress.remaining?.skipped.includes(stopId) ? "skipped" : "pending";
}

export function nextVisit(entry: TripModeDay): Visit | undefined {
  return entry.plan.visits.find((visit) => visitStatus(entry.progress, visit.stopId) === "pending");
}

export const leaveBy = (visit: Visit) => visit.start - visit.leg.minutes;

export function daySummary(plan: DayPlan) {
  const travel = plan.visits.reduce((sum, visit) => sum + visit.leg.minutes, 0) + (plan.returnLeg?.minutes ?? 0);
  const first = plan.visits[0];
  const last = plan.visits.at(-1);
  return { stops: plan.visits.length, leave: first ? leaveBy(first) : undefined, back: last && plan.returnLeg ? last.end + plan.returnLeg.minutes : last?.end, travel: Math.round(travel) };
}

// Meals the day's plan leaves out, as the planner shows them, from the city as it is now so a meal place added since
// fills its gap; a day replanned since it began has had its breakfast.
export function dayMeals(entry: TripModeDay): RoutineGap[] {
  return routineGaps(entry.cityTrip, { days: [entry.plan] }, entry.places).filter((gap) => !(entry.replanned && gap.meal === "breakfast"));
}

// Shown on the day from half an hour before the meal until it would end.
export const mealSoon = (gap: { start: number; end: number }, nowMinute: number) => nowMinute >= gap.start - 30 && nowMinute < gap.end;

// Where to look for somewhere to eat, and for when: near you while you're in the city, otherwise where the plan has you;
// from now once the meal's time has come, for as long as the meal takes, before midnight.
export function mealSearch(gap: Pick<RoutineGap, "start" | "end" | "location">, nowMinute: number, here?: { lat: number; lng: number }) {
  const location = here && (!gap.location || meters(here, gap.location) < 25_000) ? here : gap.location;
  const start = Math.max(gap.start, Math.ceil(nowMinute));
  return { location, here: Boolean(location && location === here), start, end: Math.min(start + gap.end - gap.start, 24 * 60 - 1) };
}

// Directions to a place from the phone's location.
export function placeDirections(place: { id: string; name: string }, travelmode: "walking" | "transit" = "walking") {
  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  url.searchParams.set("destination", place.name);
  url.searchParams.set("destination_place_id", place.id);
  url.searchParams.set("travelmode", travelmode);
  return url.toString();
}

// Walking directions through places in order, from the phone's location; Google Maps takes up to three stops on the way
// in a phone's browser.
export function walkDirections(stops: { placeId: string; name: string }[]) {
  const url = new URL("https://www.google.com/maps/dir/");
  const last = stops.at(-1)!, via = stops.slice(0, -1);
  url.searchParams.set("api", "1");
  url.searchParams.set("destination", last.name);
  url.searchParams.set("destination_place_id", last.placeId);
  if (via.length) {
    url.searchParams.set("waypoints", via.map((stop) => stop.name.replaceAll("|", " ")).join("|"));
    url.searchParams.set("waypoint_place_ids", via.map((stop) => stop.placeId).join("|"));
  }
  url.searchParams.set("travelmode", "walking");
  return url.toString();
}

// A place for spare time on a day: kept for it, or optional and left out of the plan; confirmed on the map, not added to
// or done on any day, planned on none, and free to go on this one. `open` is when it's open that day, in the day's minutes
// as visits keep them, or null when that isn't known.
type LatLng = { lat: number; lng: number };
export type DayExtra = { stopId: string; placeId: string; name: string; location: LatLng; duration: number; note?: string; open: [number, number][] | null };

export function dayExtras(entry: TripModeDay, plans: Record<string, SavedPlan>, execution: Journey["execution"]): DayExtra[] {
  const saved = plans[entry.cityId];
  const omitted = new Set(saved?.omitted ?? []);
  const planned = new Set([...(saved?.days.flatMap((day) => day.stopIds) ?? []), ...entry.plan.visits.map((visit) => visit.stopId)]);
  const taken = new Set(Object.values(execution?.[entry.cityId] ?? {}).flatMap((progress) => [...progress.completed.map((visit) => visit.stopId), ...(progress.added ?? [])]));
  return entry.cityTrip.stops.flatMap((stop): DayExtra[] => {
    const place = entry.places[stop.id];
    const location = place?.location ?? stop.location;
    const placeId = place?.id || stop.placeId;
    if (!(stop.spare || omitted.has(stop.id)) || stop.fixedTime || !placeId || !location || (stop.day !== null && stop.day !== entry.day) || planned.has(stop.id) || taken.has(stop.id)) return [];
    let open: [number, number][] | null = null;
    try { open = openingIntervals(entry.cityTrip, entry.day, place); } catch { open = null; }
    return [{ stopId: stop.id, placeId, name: stop.name, location, duration: stop.duration, ...(stop.note ? { note: stop.note } : {}), open }];
  });
}

// About how long getting somewhere takes: on foot up to 1.5 km, otherwise by transit, with a quarter more for streets and
// ten minutes for waiting. The replan checks the real routes.
export function travelEstimate(from: LatLng, to: LatLng) {
  return Math.max(1, Math.round(travelMinutes(from, to)));
}
function travelMinutes(from: LatLng, to: LatLng) {
  const distance = meters(from, to) * 1.25;
  return distance <= 1500 ? distance / 80 : 10 + distance / 330;
}

// Whether an extra fits from now, roughly: getting there from the phone (while it's in the city) or the last place done
// (or the hotel), open the whole visit, away in time for the next booking, and over by the end of the day. `booking` is
// the next booking's time, `until` when the place closes after the visit. The replan fits it among the other visits.
export type ExtraFit = { away: number; walk: boolean; open: boolean; booking?: number; missesBooking: boolean; late: boolean; until?: number; fits: boolean };

export function extraFit(entry: TripModeDay, extra: DayExtra, nowMinute: number, here?: LatLng): ExtraFit {
  return fitFrom(entry, nowMinute, here, extra.location, extra.location, (arrive) => {
    const leave = arrive + extra.duration;
    const interval = extra.open?.find(([start, end]) => start <= arrive && leave <= end);
    return { leave, open: !extra.open || Boolean(interval), until: interval?.[1] };
  });
}

// The same for a short plan, done in its order: every place open for its visit.
export function shortPlanFit(entry: TripModeDay, plan: ShortPlan, nowMinute: number, here?: LatLng): ExtraFit {
  return fitFrom(entry, nowMinute, here, plan.stops[0].location, plan.stops.at(-1)!.location, (arrive) => {
    const run = runFrom(plan.stops, plan.walks, arrive);
    return { leave: run.end, open: run.open };
  });
}

const locationOf = (entry: TripModeDay, id: string) => entry.places[id]?.location ?? entry.cityTrip.stops.find((stop) => stop.id === id)?.location;
const hotelOf = (entry: TripModeDay) => entry.places.hotel?.location ?? entry.cityTrip.hotelLocation;

// Where you'd set off from for a place near `near`: the phone while it's in the city, else the last place done, else the hotel.
function startFrom(entry: TripModeDay, here: LatLng | undefined, near: LatLng) {
  const done = entry.progress?.completed.reduce<{ stopId: string; end: number } | undefined>((latest, visit) => !latest || visit.end > latest.end ? visit : latest, undefined);
  return here && meters(here, near) < 25_000 ? here : (done && locationOf(entry, done.stopId)) || hotelOf(entry);
}

// Getting from where you are to `first`, then `visit` (open, and when it's over), then on from `last` to the next booking.
function fitFrom(entry: TripModeDay, nowMinute: number, here: LatLng | undefined, first: LatLng, last: LatLng, visit: (arrive: number) => { leave: number; open: boolean; until?: number }): ExtraFit {
  const from = startFrom(entry, here, first);
  const away = from ? travelEstimate(from, first) : 20;
  const { leave, open, until } = visit(Math.ceil(nowMinute) + away);
  const booked = entry.plan.visits.find((visit) => visit.start > nowMinute && visitStatus(entry.progress, visit.stopId) === "pending" && entry.trip.stops.find((stop) => stop.id === visit.stopId)?.fixedTime);
  const bookedAt = booked && locationOf(entry, booked.stopId);
  const missesBooking = Boolean(booked && leave + (bookedAt ? travelEstimate(last, bookedAt) : 20) + 10 > booked.start);
  let end = Infinity;
  try { end = dayEnd(entry.cityTrip, entry.day); } catch { /* No end to check. */ }
  const late = leave > end;
  return {
    away, walk: Boolean(from) && meters(from!, first) * 1.25 <= 1500, open, ...(booked ? { booking: booked.start } : {}), missesBooking, late,
    ...(until !== undefined ? { until } : {}), fits: open && !missesBooking && !late,
  };
}

// Short plans: a few extras a short walk apart, in the order that walks least while each is open for its visit, to do
// when there's time. Each takes at most `maxPlanMinutes` with the walks, and an extra is in one plan at most. `window`
// is from the earliest start to the latest finish within the day's hours, or null when no hours are known.
export type ShortPlan = { id: string; name: string; stops: DayExtra[]; walks: number[]; walking: number; total: number; window: [number, number] | null };
const maxPlanStops = 4, maxPlanMinutes = 180, nearMeters = 1200;

// Doing places in order from `start`: whether each is open for its whole visit, and when the last is over.
function runFrom(stops: DayExtra[], walks: number[], start: number) {
  let time = start, open = true;
  stops.forEach((stop, index) => {
    if (index) time += walks[index - 1];
    if (stop.open && !stop.open.some(([from, until]) => from <= time && time + stop.duration <= until)) open = false;
    time += stop.duration;
  });
  return { open, end: time };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

// The best order for places, or null when no order can be done today between `day`'s start and end.
function arrange(stops: DayExtra[], day: [number, number]) {
  let best: Omit<ShortPlan, "id" | "name"> & { closes: number[] } | null = null;
  for (const order of permutations(stops)) {
    const walks = order.slice(1).map((stop, index) => travelEstimate(order[index].location, stop.location));
    const walking = walks.reduce((sum, minutes) => sum + minutes, 0);
    if (best && walking > best.walking) continue;
    const total = walking + order.reduce((sum, stop) => sum + stop.duration, 0);
    let window: [number, number] | null = null;
    if (order.some((stop) => stop.open)) {
      const times = order.flatMap((stop) => stop.open ?? []).flat();
      const starts: number[] = [];
      for (let start = Math.max(day[0], Math.floor(Math.min(...times) / 5) * 5); start <= Math.max(...times) && start + total <= day[1]; start += 5) if (runFrom(order, walks, start).open) starts.push(start);
      if (!starts.length) continue;
      window = [starts[0], starts.at(-1)! + total];
    }
    // On equal walking, the place that closes first goes first.
    const closes = order.map((stop) => stop.open ? Math.max(...stop.open.map(([, until]) => until)) : Infinity);
    const earlier = best && closes.findIndex((close, index) => close !== best!.closes[index]);
    if (!best || walking < best.walking || (walking === best.walking && earlier !== null && earlier >= 0 && closes[earlier] < best.closes[earlier])) best = { stops: order, walks, walking, total, window, closes };
  }
  if (!best) return null;
  const { closes, ...arranged } = best;
  void closes;
  return arranged;
}

export function shortPlans(entry: TripModeDay, extras: DayExtra[]): ShortPlan[] {
  const open = extras.filter((extra) => !extra.open || extra.open.length);
  const priority = (extra: DayExtra) => entry.cityTrip.stops.find((stop) => stop.id === extra.stopId)?.priority ?? 1;
  const near = (left: DayExtra, right: DayExtra) => meters(left.location, right.location) * 1.25 <= nearMeters;
  const neighbours = (extra: DayExtra) => open.filter((other) => other !== extra && near(extra, other)).length;
  // Must-sees first, then the places with the most nearby.
  let day: [number, number] = [0, 48 * 60];
  try { day = [dayStart(entry.cityTrip, entry.day), dayEnd(entry.cityTrip, entry.day)]; } catch { /* The whole day. */ }
  const seeds = [...open].sort((left, right) => priority(right) - priority(left) || neighbours(right) - neighbours(left) || left.name.localeCompare(right.name));
  const used = new Set<string>();
  const plans: ShortPlan[] = [];
  for (const seed of seeds) {
    if (used.has(seed.stopId)) continue;
    let members = [seed];
    let arranged = arrange(members, day);
    while (arranged && members.length < maxPlanStops) {
      const next = open.filter((extra) => !used.has(extra.stopId) && !members.includes(extra) && members.some((member) => near(member, extra)))
        .flatMap((extra) => { const candidate = arrange([...members, extra], day); return candidate && candidate.total <= maxPlanMinutes ? [{ extra, candidate }] : []; })
        .sort((left, right) => left.candidate.walking - right.candidate.walking || left.extra.name.localeCompare(right.extra.name))[0];
      if (!next) break;
      members = [...members, next.extra]; arranged = next.candidate;
    }
    if (!arranged || members.length < 2) continue;
    for (const member of members) used.add(member.stopId);
    const main = arranged.stops.reduce((top, stop) => priority(stop) > priority(top) ? stop : top);
    plans.push({ id: arranged.stops.map((stop) => stop.stopId).join(":"), name: `Around ${main.name}`, ...arranged });
  }
  return plans;
}

// Short plans that fit from now first, then the nearest.
export function rankedShortPlans(entry: TripModeDay, plans: ShortPlan[], nowMinute: number, here?: LatLng) {
  return plans.map((plan) => ({ plan, fit: shortPlanFit(entry, plan, nowMinute, here) }))
    .sort((left, right) => Number(right.fit.fits) - Number(left.fit.fits) || left.fit.away - right.fit.away);
}

// The estimate in a few words, with `clock` writing a minute of the day.
export function extraFitLabel(fit: ExtraFit, clock: (minute: number) => string) {
  if (!fit.open) return "Closed then";
  if (fit.missesBooking) return `Not before your ${clock(fit.booking!)} booking`;
  if (fit.late) return "Not before the day ends";
  if (fit.booking !== undefined) return `Fits before your ${clock(fit.booking)} booking`;
  return fit.until !== undefined ? `Open until ${clock(fit.until)}` : "";
}

// Today's extras, those that fit first, then the nearest.
export function rankedExtras(entry: TripModeDay, extras: DayExtra[], nowMinute: number, here?: LatLng) {
  return extras.map((extra) => ({ extra, fit: extraFit(entry, extra, nowMinute, here) }))
    .sort((left, right) => Number(right.fit.fits) - Number(left.fit.fits) || left.fit.away - right.fit.away);
}

// The city's coffee places for a quick coffee: any on the list with a place on the map, but not one still to come today.
// `addable` is whether today's replan can take it as the next place (not booked, not already today's, not kept for
// another day); otherwise there are only directions.
export type CoffeePlace = DayExtra & { addable: boolean };

export function dayCoffees(entry: TripModeDay): CoffeePlace[] {
  const today = todayPlaces(entry);
  return cityCoffees(entry).filter((coffee) => !(today.has(coffee.stopId) && visitStatus(entry.progress, coffee.stopId) === "pending"));
}

// Every coffee place in the city with a place on the map, today's too, whatever has been done; the iPhone app drops
// those still to come itself, as Done is tapped there.
export function cityCoffees(entry: TripModeDay): CoffeePlace[] {
  const today = todayPlaces(entry);
  return entry.cityTrip.stops.flatMap((stop): CoffeePlace[] => {
    const place = entry.places[stop.id];
    const location = place?.location ?? stop.location;
    const placeId = place?.id || stop.placeId;
    if (!placeId || !location || visitTiming(entry.cityTrip, stop, place).kind !== "coffee") return [];
    let open: [number, number][] | null = null;
    try { open = openingIntervals(entry.cityTrip, entry.day, place); } catch { open = null; }
    const addable = !stop.fixedTime && !today.has(stop.id) && (stop.day === null || stop.day === entry.day);
    return [{ stopId: stop.id, placeId, name: stop.name, location, duration: stop.duration, ...(stop.note ? { note: stop.note } : {}), open, addable }];
  });
}

// The day's places: its plan, and any added to it.
function todayPlaces(entry: TripModeDay) {
  const today = new Set(entry.progress ? dayMembers(entry.stopIds, entry.progress) : entry.stopIds);
  for (const visit of entry.plan.visits) today.add(visit.stopId);
  return today;
}

// About how much longer going by `place` makes the way to the next visit (or back at the end of the day), in minutes.
export function coffeeDetour(entry: TripModeDay, place: Pick<DayExtra, "location">, here?: LatLng) {
  const next = nextVisit(entry);
  const to = (next && locationOf(entry, next.stopId)) || hotelOf(entry);
  const from = startFrom(entry, here, place.location);
  if (!from) return 0;
  if (!to) return travelEstimate(from, place.location);
  return Math.max(0, Math.round(travelMinutes(from, place.location) + travelMinutes(place.location, to) - travelMinutes(from, to)));
}

// Coffee places, those that fit first, then the smallest detour, then the nearest.
export function rankedCoffees(entry: TripModeDay, coffees: CoffeePlace[], nowMinute: number, here?: LatLng) {
  return coffees.map((coffee) => ({ coffee, fit: extraFit(entry, coffee, nowMinute, here), detour: coffeeDetour(entry, coffee, here) }))
    .sort((left, right) => Number(right.fit.fits) - Number(left.fit.fits) || left.detour - right.detour || left.fit.away - right.fit.away);
}

export function durationLabel(minutes: number) {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} min`;
  return rounded % 60 ? `${Math.floor(rounded / 60)} h ${rounded % 60} min` : `${rounded / 60} h`;
}

function baseProgress(entry: TripModeDay) {
  return entry.progress ?? newDayProgress(entry.cityTrip, entry.day, entry.stopIds);
}

export function minuteNow(entry: TripModeDay, now: Temporal.Instant) {
  return recoveryMinute(entry.cityTrip, entry.day, now.toString());
}

// Done from trip mode: the visit ends now and is assumed to have lasted its planned time, never overlapping the last one.
export function markDone(entry: TripModeDay, stopId: string, nowMinute: number): DayProgress {
  const progress = baseProgress(entry);
  const visit = entry.plan.visits.find((candidate) => candidate.stopId === stopId);
  const end = Math.min(1500, Math.max(0, Math.floor(nowMinute)));
  const previousEnd = progress.completed.filter((done) => done.stopId !== stopId).reduce((latest, done) => Math.max(latest, done.end), 0);
  const start = Math.min(end, Math.max(previousEnd, end - (visit ? visit.end - visit.start : 0)));
  return dayProgressSchema.parse({
    ...progress, version: progress.version + 1, originId: stopId, readyAt: Math.max(end, progress.readyAt ?? 0),
    skipped: progress.skipped.filter((id) => id !== stopId),
    completed: [...progress.completed.filter((done) => done.stopId !== stopId), { stopId, start, end }].sort((left, right) => left.start - right.start),
  });
}

// Skipping a booked visit records a missed booking, as the Today dialog does.
export function markSkipped(entry: TripModeDay, stop: Stop): DayProgress {
  const progress = baseProgress(entry);
  return dayProgressSchema.parse({
    ...progress, version: progress.version + 1,
    skipped: [...progress.skipped.filter((id) => id !== stop.id), stop.id],
    missedBookings: stop.fixedTime ? [...progress.missedBookings.filter((id) => id !== stop.id), stop.id] : progress.missedBookings,
  });
}

// Undo for one visit at any time that day: back to not done, as if Done or Skip was never tapped for it. Where the day
// carries on from goes back to the latest visit still done, or the hotel.
export function markPending(entry: TripModeDay, stopId: string): DayProgress {
  const progress = baseProgress(entry);
  const removed = progress.completed.find((done) => done.stopId === stopId);
  const completed = progress.completed.filter((done) => done.stopId !== stopId);
  const latest = completed.reduce<(typeof completed)[number] | undefined>((last, done) => !last || done.end >= last.end ? done : last, undefined);
  return dayProgressSchema.parse({
    ...progress, version: progress.version + 1, completed,
    skipped: progress.skipped.filter((id) => id !== stopId),
    missedBookings: progress.missedBookings.filter((id) => id !== stopId),
    originId: progress.originId === stopId ? latest?.stopId ?? "hotel" : progress.originId,
    readyAt: removed && progress.readyAt === removed.end ? latest?.end ?? null : progress.readyAt,
  });
}

// Google Maps directions for one leg. From here leaves out the origin, so Google Maps starts from the phone's location.
export function directionsUrl(edge: RouteLeg, places: Record<string, Place>, options: { fromHere?: boolean; toDeparture?: boolean } = {}) {
  const origin = places[edge.from];
  const destination = legEnd(edge, places, options.toDeparture);
  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  if (!options.fromHere) {
    url.searchParams.set("origin", origin?.name ?? edge.from);
    if (origin?.id) url.searchParams.set("origin_place_id", origin.id);
  }
  url.searchParams.set("destination", destination?.name ?? edge.to);
  if (destination) url.searchParams.set("destination_place_id", destination.id);
  url.searchParams.set("travelmode", { WALK: "walking", TRANSIT: "transit", DRIVE: "driving" }[edge.mode]);
  return url.toString();
}
