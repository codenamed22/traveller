import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTravelList } from "./reel-parse";
import { cityIndex, findCity, kilometres, resolveLegs, type ReelLeg, type ReelPlace } from "./reel-places";
import { between, frameAt, legSeconds, legView, modeSummary, reelTimeline, type ReelScene } from "./reel-timeline";
import { yearOfTravel } from "./reel.fixture";

const city = (id: number, name: string, country: string, lat: number, lng: number): ReelPlace => ({ id, name, country, lat, lng });
const hyderabad = city(1, "Hyderabad", "IN", 17.38, 78.46), tokyo = city(2, "Tokyo", "JP", 35.69, 139.69), osaka = city(3, "Osaka", "JP", 34.69, 135.5);
const leg = (from: ReelPlace, to: ReelPlace, mode: ReelLeg["mode"] = "FLIGHT"): ReelLeg => ({ line: 1, from, to, mode, km: kilometres(from, to) });
const legScenes = (scenes: ReelScene[]) => scenes.filter((scene): scene is Extract<ReelScene, { kind: "leg" }> => scene.kind === "leg");

describe("the reel's timing", () => {
  it("gives a longer leg a little more time, and a return or a repeat less", () => {
    expect(legSeconds(50, false)).toBeCloseTo(1.04, 2);
    expect(legSeconds(7000, false)).toBeCloseTo(2.39, 2);
    const timeline = reelTimeline("2026 in travel", [leg(hyderabad, tokyo), leg(tokyo, osaka, "TRAIN"), leg(osaka, tokyo, "TRAIN"), leg(tokyo, hyderabad), leg(hyderabad, tokyo)]);
    const scenes = legScenes(timeline.scenes);
    expect(scenes.map((scene) => scene.quick)).toEqual([false, false, true, true, true]);
    expect(scenes[2].end - scenes[2].start).toBeCloseTo((scenes[1].end - scenes[1].start) * 0.6, 6);
    expect(timeline.scenes[0]).toEqual({ kind: "title", start: 0, end: 1.8 });
    expect(timeline.scenes.at(-1)).toMatchObject({ kind: "end", end: timeline.duration });
    expect(timeline.duration - timeline.scenes.at(-1)!.start).toBeCloseTo(3.5, 6);
  });

  it("fits a long year into about a minute", () => {
    const many = Array.from({ length: 60 }, (_, index) => index % 2 ? leg(tokyo, city(10 + index, `Stop ${index}`, "US", 40, -100 + index)) : leg(city(10 + index, `Stop ${index}`, "US", 40, -100 + index), tokyo));
    const timeline = reelTimeline("", many);
    const legsTime = legScenes(timeline.scenes).reduce((sum, scene) => sum + scene.end - scene.start, 0);
    expect(legsTime).toBeCloseTo(52, 1);
    expect(legScenes(timeline.scenes).every((scene) => scene.end - scene.start >= 0.5)).toBe(true);
  });
});

describe("the camera and what each frame shows", () => {
  const timeline = reelTimeline("2026 in travel", [leg(hyderabad, tokyo), leg(tokyo, osaka, "TRAIN")]);
  const [first, second] = legScenes(timeline.scenes);

  it("settles on each leg, and moves from one leg's view to the next", () => {
    const start = frameAt(timeline, second.start);
    expect(start.centre[0]).toBeCloseTo(legView(timeline.legs[0]).centre[0], 6);
    const settled = frameAt(timeline, second.start + (second.end - second.start) * 0.35);
    expect(settled.centre).toEqual(legView(timeline.legs[1]).centre);
    expect(settled.radius).toBeCloseTo(legView(timeline.legs[1]).radius, 6);
    // Far apart, the camera pulls back midway to keep both in sight.
    const far = between({ centre: [0, 0], radius: 5000 }, { centre: [120, 0], radius: 5000 }, 0.5);
    expect(far.radius).toBeLessThan(1000);
  });

  it("counts the distance, cities and countries as the traveller goes", () => {
    const leaving = frameAt(timeline, first.start + 0.01);
    expect(leaving).toMatchObject({ card: null, done: 0, current: { index: 0, progress: 0 }, km: 0, cities: 1, countries: 1 });
    expect(leaving.labels.map((place) => place.name)).toEqual(["Hyderabad", "Tokyo"]);
    const arrived = frameAt(timeline, first.end - 0.01);
    expect(arrived.current!.progress).toBe(1);
    expect(arrived.km).toBeCloseTo(timeline.legs[0].km, 6);
    expect(arrived).toMatchObject({ cities: 2, countries: 2 });
    const end = frameAt(timeline, timeline.duration);
    expect(end).toMatchObject({ card: "end", done: 2, current: null, cities: 3, countries: 2 });
    expect(frameAt(timeline, 0)).toMatchObject({ card: "title", cardOpacity: 1, done: 0 });
  });
});

describe("a year of travel", () => {
  it("adds up the year", () => {
    const real = cityIndex(JSON.parse(readFileSync("public/reel-cities.json", "utf8")));
    const { legs } = resolveLegs(parseTravelList(yearOfTravel).legs, (text) => findCity(real, text));
    const timeline = reelTimeline("2026 in travel", legs);
    expect(modeSummary(timeline.totals.modes)).toBe("23 flights · 8 trains · 2 bus rides · 2 car rides");
    expect(timeline.totals).toMatchObject({ cities: 19, countries: ["BE", "FR", "IN", "JP", "NL", "US", "VN"] });
    expect(timeline.duration).toBeGreaterThan(50);
    expect(timeline.duration).toBeLessThan(60);
  });
});
