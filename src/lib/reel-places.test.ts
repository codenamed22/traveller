import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cityIndex, findCity, resolveLegs, type CityRow } from "./reel-places";
import { parseTravelList } from "./reel-parse";
import { yearOfTravel } from "./reel.fixture";

const rows: CityRow[] = [
  ["Bengaluru", "Bangalore|Bangalore City", "IN", 12.97, 77.59, 8_495_492],
  ["Hyderabad", "Haiderabad", "IN", 17.38, 78.46, 6_993_262],
  ["Hyderabad", "Haidarabad", "PK", 25.39, 68.37, 1_386_330],
  ["Da Nang", "Danang|Tourane", "VN", 16.07, 108.22, 1_276_000],
  ["Brussels", "Bruxelles|Brussel", "BE", 50.85, 4.35, 1_019_022],
  ["Gent", "Gand|Ghent", "BE", 51.05, 3.72, 265_086],
  ["Brugge", "Bruges", "BE", 51.21, 3.22, 118_509],
  ["Paris", "", "US", 33.66, -95.56, 24_782],
  ["Pushkar", "", "IN", 26.49, 74.55, 21_626],
  ["Backnang", "", "DE", 48.95, 9.43, 37_253],
];
const index = cityIndex([...rows].sort((a, b) => b[5] - a[5]));
const find = (text: string) => { const found = findCity(index, text); return found && `${found.name} ${found.country}`; };

describe("finding a place", () => {
  it("knows other names for a city, and keeps the one written", () => {
    expect(find("Bangalore")).toBe("Bangalore IN");
    expect(find("ghent")).toBe("Ghent BE");
    expect(find("Brugge")).toBe("Brugge BE");
    expect(find("Da nang")).toBe("Da Nang VN");
    expect(find("Pushkar")).toBe("Pushkar IN");
  });

  it("takes the biggest city by that name, unless a country is given", () => {
    expect(find("Hyderabad")).toBe("Hyderabad IN");
    expect(find("Hyderabad, Pakistan")).toBe("Hyderabad PK");
    expect(find("Hyderabad, PK")).toBe("Hyderabad PK");
    expect(find("Paris, USA")).toBe("Paris US");
    expect(find("Hyderabad, Narnia")).toBeNull();
  });

  it("finds a city from the start of its name, or a near spelling", () => {
    expect(find("Hyd")).toBe("Hyderabad IN");
    expect(find("Brusells")).toBe("Brussels BE");
    expect(find("Pushkr")).toBe("Pushkar IN");
    expect(find("Atlantis")).toBeNull();
    expect(find("Xy")).toBeNull();
  });

  it("finds a small town only by its name, and never takes a word like 'back' for a place", () => {
    expect(find("Backn")).toBeNull();
    expect(find("Backnang")).toBe("Backnang DE");
    expect(find("back")).toBeNull();
    expect(find("Back")).toBeNull();
    expect(find("home")).toBeNull();
  });

  it("leaves out a leg it can't place, and guesses the way of travel by distance", () => {
    const parsed = parseTravelList("Hyd to Atlantis flight\nHyderabad to Pushkar\nPushkar to Hyd\nBrussels to Gent").legs;
    const { legs, notes } = resolveLegs(parsed, (text) => findCity(index, text));
    expect(legs.map((leg) => `${leg.from.name} > ${leg.to.name} ${leg.mode}${leg.guessed ? " guessed" : ""} ${Math.round(leg.km)}`)).toEqual([
      "Hyderabad > Pushkar FLIGHT guessed 1090", "Pushkar > Hyderabad FLIGHT guessed 1090", "Brussels > Gent TRAIN guessed 49",
    ]);
    expect(notes.map((note) => note.text)).toEqual([
      'Line 1: "Atlantis" not found. Add the country, or use a nearby city.',
      "Line 2: no way of travel given, so it's shown as a flight.",
      "Line 3: no way of travel given, so it's shown as a flight.",
      "Line 4: no way of travel given, so it's shown as a train.",
    ]);
  });
});

describe("the real city list", () => {
  it("finds every place in a year of travel", () => {
    const real = cityIndex(JSON.parse(readFileSync("public/reel-cities.json", "utf8")));
    const { legs, notes } = resolveLegs(parseTravelList(yearOfTravel).legs, (text) => findCity(real, text));
    expect(legs).toHaveLength(35);
    expect(notes.map((note) => note.text)).toEqual(["Line 4: no way of travel given, so it's shown as a flight."]);
    const cities = new Map(legs.flatMap((leg) => [leg.from, leg.to]).map((place) => [place.id, place]));
    expect([...new Set([...cities.values()].map((place) => place.country))].sort()).toEqual(["BE", "FR", "IN", "JP", "NL", "US", "VN"]);
    expect(cities.size).toBe(19);
    expect(legs[0].from.name).toBe("Hyderabad");
    expect(legs.find((leg) => leg.line === 22)!.from.name).toBe("Brussels");
    expect(legs.filter((leg) => leg.line === 22).map((leg) => leg.to.name)).toEqual(["Ghent", "Bruges", "Brussels"]);
    expect(legs.find((leg) => leg.line === 13)!.to.name).toBe("Bangalore");
  });
});
