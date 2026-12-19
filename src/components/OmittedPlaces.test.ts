import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import { newStop, newTrip, type Schedule, type Trip } from "@/lib/trip";
import { OmittedPlaces } from "./OmittedPlaces";

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  const { document, window } = parseHTML("<html><body><div id='root'></div></body></html>");
  container = document.getElementById("root") as unknown as HTMLElement;
  for (const [key, value] of Object.entries({ window, document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(key, value);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("places kept for spare time", () => {
  it("lists those the plan didn't take, not a coffee place it took to make up a day's coffees", async () => {
    const museum = { ...newStop("Museum"), placeId: "g-museum" };
    const barkBoy = { ...newStop("BarkBoy"), placeId: "g-barkboy", kind: "coffee" as const, optional: true, spare: true as const };
    const park = { ...newStop("Park"), placeId: "g-park", optional: true, spare: true as const };
    const trip: Trip = { ...newTrip(), city: "Brussels", startDate: "2026-12-28", timeZone: "Europe/Brussels", days: 1, stops: [museum, barkBoy, park] };
    const leg = (from: string, to: string) => ({ day: 0, from, to, mode: "WALK" as const, minutes: 10, meters: 700 });
    const schedule: Schedule = { generatedAt: "", warnings: [], omitted: [], days: [{ day: 0, date: "2026-12-28", visits: [
      { stopId: barkBoy.id, start: 540, end: 570, leg: leg("hotel", barkBoy.id) },
      { stopId: museum.id, start: 580, end: 625, leg: leg(barkBoy.id, museum.id) },
    ] }] };
    await act(async () => root.render(createElement(OmittedPlaces, { trip, schedule })));
    expect([...container.querySelectorAll(".omitted-places li")].map((item) => item.textContent)).toEqual(["Park"]);
  });
});
