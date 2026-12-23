import { geoDistance, geoInterpolate } from "d3-geo";
import type { ReelMode } from "./reel-parse";
import type { ReelLeg, ReelPlace } from "./reel-places";

// When each part of the reel plays and where the camera is at any moment. Everything here depends only on the legs and
// the time, so the preview and the saved video show the same frame for the same moment.
export const reelSize = { width: 1080, height: 1920 } as const;
const titleSeconds = 1.8;
const endSeconds = 3.5;
const legsCap = 52;
const earthKm = 6371;

export type ReelScene =
  | { kind: "title"; start: number; end: number }
  | { kind: "leg"; start: number; end: number; index: number; quick: boolean }
  | { kind: "end"; start: number; end: number };
export type ReelTotals = { modes: Record<ReelMode, number>; cities: number; countries: string[]; km: number };
export type ReelTimeline = { title: string; legs: ReelLeg[]; scenes: ReelScene[]; duration: number; totals: ReelTotals };
export type ReelView = { centre: [number, number]; radius: number };
export type ReelFrame = ReelView & {
  card: "title" | "end" | null;
  cardOpacity: number;
  done: number;
  current: { index: number; progress: number } | null;
  km: number;
  cities: number;
  countries: number;
  places: ReelPlace[];
  labels: ReelPlace[];
};

const modeNames: Record<ReelMode, [string, string]> = {
  FLIGHT: ["flight", "flights"], TRAIN: ["train", "trains"], BUS: ["bus ride", "bus rides"], CAR: ["car ride", "car rides"], BOAT: ["boat trip", "boat trips"],
};
export const modeLabel: Record<ReelMode, string> = { FLIGHT: "Flight", TRAIN: "Train", BUS: "Bus", CAR: "Car", BOAT: "Boat" };
export const formatKm = (km: number) => `${Math.round(km).toLocaleString("en-GB")} km`;

const point = (place: ReelPlace): [number, number] => [place.lng, place.lat];
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = (value: number) => value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;

// A leg is quick when it goes straight back the way it came, or along a route already travelled.
function quickLegs(legs: ReelLeg[]) {
  const seen = new Set<string>();
  return legs.map((leg, index) => {
    const route = `${leg.mode}:${[leg.from.id, leg.to.id].sort((a, b) => a - b).join("-")}`;
    const previous = legs[index - 1];
    const returning = Boolean(previous && previous.mode === leg.mode && previous.from.id === leg.to.id && previous.to.id === leg.from.id);
    const quick = returning || seen.has(route);
    seen.add(route);
    return quick;
  });
}

export function legSeconds(km: number, quick: boolean) {
  return (0.9 + 0.35 * Math.log(1 + km / 100)) * (quick ? 0.6 : 1);
}

export function reelTotals(legs: ReelLeg[]): ReelTotals {
  const modes: Record<ReelMode, number> = { FLIGHT: 0, TRAIN: 0, BUS: 0, CAR: 0, BOAT: 0 };
  const cities = new Set<number>();
  const countries = new Set<string>();
  let km = 0;
  for (const leg of legs) {
    modes[leg.mode] += 1; km += leg.km;
    for (const place of [leg.from, leg.to]) { cities.add(place.id); countries.add(place.country); }
  }
  return { modes, cities: cities.size, countries: [...countries].sort(), km };
}

// "23 flights · 8 trains · 2 bus rides".
export function modeSummary(modes: Record<ReelMode, number>) {
  return (Object.keys(modeNames) as ReelMode[]).filter((mode) => modes[mode]).map((mode) => `${modes[mode]} ${modeNames[mode][modes[mode] === 1 ? 0 : 1]}`).join(" · ");
}

export function reelTimeline(title: string, legs: ReelLeg[]): ReelTimeline {
  const quick = quickLegs(legs);
  const seconds = legs.map((leg, index) => legSeconds(leg.km, quick[index]));
  const total = seconds.reduce((sum, value) => sum + value, 0);
  const factor = total > legsCap ? legsCap / total : 1;
  const scenes: ReelScene[] = [{ kind: "title", start: 0, end: titleSeconds }];
  let clock = titleSeconds;
  legs.forEach((_, index) => {
    const length = Math.max(0.5, seconds[index] * factor);
    scenes.push({ kind: "leg", start: clock, end: clock + length, index, quick: quick[index] });
    clock += length;
  });
  scenes.push({ kind: "end", start: clock, end: clock + endSeconds });
  return { title, legs, scenes, duration: clock + endSeconds, totals: reelTotals(legs) };
}

// The camera for a leg: centred between its ends, close enough that the leg fills about two thirds of the width.
const fullGlobe = reelSize.width * 0.42;
const closest = reelSize.width * 20;
function fit(angle: number) {
  return clamp(reelSize.width * 0.32 / Math.max(Math.sin(angle / 2), 1e-6), fullGlobe, closest);
}
export function legView(leg: ReelLeg): ReelView {
  const centre = geoInterpolate(point(leg.from), point(leg.to))(0.5) as [number, number];
  return { centre, radius: fit(leg.km / earthKm) };
}

// The city the traveller set out from most often: where the title and end cards look.
function home(legs: ReelLeg[]): ReelPlace | null {
  const counts = new Map<number, { place: ReelPlace; count: number }>();
  for (const leg of legs) {
    const entry = counts.get(leg.from.id) ?? { place: leg.from, count: 0 };
    entry.count += 1; counts.set(leg.from.id, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.place ?? null;
}

function cardView(timeline: ReelTimeline, turn: number): ReelView {
  const place = home(timeline.legs);
  return { centre: [(place?.lng ?? 0) + turn, place?.lat ?? 20], radius: fullGlobe };
}

// Between two views the camera turns along the great circle and pulls back far enough to see both centres midway.
export function between(from: ReelView, to: ReelView, amount: number): ReelView {
  const e = ease(clamp(amount));
  const centre = geoInterpolate(from.centre, to.centre)(e) as [number, number];
  const span = fit(geoDistance(from.centre, to.centre));
  const pull = Math.max(0, Math.log(Math.min(from.radius, to.radius) / span));
  const radius = Math.exp(Math.log(from.radius) + (Math.log(to.radius) - Math.log(from.radius)) * e - pull * Math.sin(Math.PI * e));
  return { centre, radius };
}

export function sceneAt(timeline: ReelTimeline, t: number) {
  return timeline.scenes.find((scene) => t < scene.end) ?? timeline.scenes.at(-1)!;
}

export function frameAt(timeline: ReelTimeline, t: number): ReelFrame {
  const { legs } = timeline;
  const scene = sceneAt(timeline, clamp(t, 0, timeline.duration));
  const time = clamp(t, 0, timeline.duration);
  const visited = (count: number, extra?: ReelPlace) => {
    const places = new Map<number, ReelPlace>();
    for (const leg of legs.slice(0, count)) { places.set(leg.from.id, leg.from); places.set(leg.to.id, leg.to); }
    if (extra) places.set(extra.id, extra);
    return [...places.values()];
  };
  const travelled = (count: number) => legs.slice(0, count).reduce((sum, leg) => sum + leg.km, 0);
  const base = { places: [] as ReelPlace[], labels: [] as ReelPlace[], current: null, km: 0, cities: 0, countries: 0 };
  if (scene.kind === "title") {
    const u = (time - scene.start) / (scene.end - scene.start);
    const first = legs[0];
    return { ...cardView(timeline, -25 * (1 - ease(u))), ...base, card: "title", cardOpacity: 1 - clamp((u - 0.7) / 0.3), done: 0, places: first ? [first.from] : [] };
  }
  if (scene.kind === "end") {
    const u = (time - scene.start) / (scene.end - scene.start);
    const last = legs.at(-1);
    const from = last ? legView(last) : cardView(timeline, 0);
    const view = between(from, cardView(timeline, 30 * u), clamp(u / 0.4));
    const places = visited(legs.length);
    return { ...view, ...base, card: "end", cardOpacity: clamp((u - 0.15) / 0.3), done: legs.length, places, km: timeline.totals.km, cities: timeline.totals.cities, countries: timeline.totals.countries.length };
  }
  const leg = legs[scene.index];
  const u = (time - scene.start) / (scene.end - scene.start);
  // The camera settles on the leg in its first quarter; the traveller sets off a little after and arrives before the end.
  const previous = scene.index > 0 ? legView(legs[scene.index - 1]) : cardView(timeline, 0);
  const view = between(previous, legView(leg), u / 0.3);
  const progress = ease(clamp((u - 0.12) / 0.78));
  const places = visited(scene.index, leg.from);
  if (progress >= 1 && !places.some((place) => place.id === leg.to.id)) places.push(leg.to);
  const countries = new Set(places.map((place) => place.country));
  return {
    ...view, card: null, cardOpacity: 0, done: scene.index, current: { index: scene.index, progress },
    km: travelled(scene.index) + leg.km * progress, cities: places.length, countries: countries.size,
    places, labels: [leg.from, leg.to],
  };
}
