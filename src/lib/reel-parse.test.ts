import { describe, expect, it } from "vitest";
import { parseTravelList } from "./reel-parse";
import { yearOfTravel } from "./reel.fixture";

const count = (modes: (string | null)[]) => modes.reduce<Record<string, number>>((all, mode) => ({ ...all, [mode ?? "none"]: (all[mode ?? "none"] ?? 0) + 1 }), {});

describe("reading a year of travel", () => {
  it("reads every line of the list, returns and round trips included", () => {
    const { legs, notes } = parseTravelList(yearOfTravel);
    expect(legs).toHaveLength(35);
    expect(count(legs.map((leg) => leg.mode))).toEqual({ FLIGHT: 22, TRAIN: 8, BUS: 2, CAR: 2, none: 1 });
    expect(notes).toEqual([]);
    expect(legs[0]).toEqual({ line: 1, from: "Hyd", to: "Tokyo", mode: "FLIGHT" });
  });

  it("goes back the way it came, and on through places named after the first", () => {
    const { legs } = parseTravelList(yearOfTravel);
    const on = (line: number) => legs.filter((leg) => leg.line === line).map((leg) => `${leg.from} > ${leg.to} ${leg.mode}`);
    expect(on(3)).toEqual(["Osaka > Kyoto BUS", "Kyoto > Osaka BUS"]);
    expect(on(4)).toEqual(["Osaka > Hyderabad null"]);
    expect(on(7)).toEqual(["Pushkar > Jaipur CAR", "Jaipur > Hyderabad FLIGHT"]);
    expect(on(8)).toEqual(["Hyderabad > Patna FLIGHT", "Patna > Hyderabad FLIGHT"]);
    expect(on(19)).toEqual(["Hyderabad > Kolkata FLIGHT", "Kolkata > Hyderabad FLIGHT"]);
    expect(on(22)).toEqual(["Brusells > Ghent TRAIN", "Ghent > Bruges TRAIN", "Bruges > Brusells TRAIN"]);
  });

  it("takes other ways of writing it", () => {
    const { legs, notes } = parseTravelList("From Lisbon to Porto by train\nPorto -> Madrid → Barcelona flew\nthen to Rome by ferry\nback\n\nsomething else");
    expect(legs.map((leg) => `${leg.from} > ${leg.to} ${leg.mode}`)).toEqual([
      "Lisbon > Porto TRAIN", "Porto > Madrid FLIGHT", "Madrid > Barcelona FLIGHT", "Barcelona > Rome BOAT", "Rome > Barcelona BOAT",
    ]);
    expect(notes).toEqual([{ line: 6, text: "Line 6: couldn't read this line." }]);
  });

  it("ignores the invisible characters a list copied from a chat carries", () => {
    const { legs, notes } = parseTravelList(" 6.\u2060 \u2060\u2060Jaipur to Pushkar car\n 7.\u2060 \u2060\u2060back to Jaipur by car then Jaipur to Hyderabad flight\n8.\u00a0Hyderabad to Patna flight and back home");
    expect(legs.map((leg) => `${leg.from} > ${leg.to} ${leg.mode}`)).toEqual([
      "Jaipur > Pushkar CAR", "Pushkar > Jaipur CAR", "Jaipur > Hyderabad FLIGHT", "Hyderabad > Patna FLIGHT", "Patna > Hyderabad FLIGHT",
    ]);
    expect(notes).toEqual([]);
  });

  it("can't go back or on from nowhere", () => {
    expect(parseTravelList("back\nand Rome").notes.map((note) => note.text)).toEqual(["Line 1: couldn't read this line.", "Line 2: couldn't read this line."]);
  });
});
