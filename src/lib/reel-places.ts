import { meters } from "./nearby";
import type { ParsedLeg, ReelMode, ReelNote } from "./reel-parse";

// Finding the places a travel list names in the reel's city list (public/reel-cities.json, from GeoNames): by name or
// another name for it ("Bangalore"), by the start of a big city's name ("Hyd"), then by a near spelling ("Brusells").
// Each step picks the city with the most people; "Hyderabad, Pakistan" or "Hyderabad, PK" narrows it to a country.
// Words a list uses between places ("back", "home") are never places, though towns start with them (Backnang).
export type CityRow = [name: string, alternates: string, country: string, lat: number, lng: number, population: number];
export type ReelPlace = { id: number; name: string; country: string; lat: number; lng: number };
export type ReelLeg = { line: number; from: ReelPlace; to: ReelPlace; mode: ReelMode; km: number; guessed?: true };

type Key = { key: string; label: string };
export type CityIndex = { rows: CityRow[]; keys: Key[][]; exact: Map<string, { row: number; label: string }[]>; countries: Map<string, string> };

export const plain = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const notPlaces = new Set(["back", "home", "return", "returned", "and", "then", "to", "from", "via", "by"]);
// Only a city this big is found from the start of its name; a smaller one needs its name, or a near spelling of it.
const prefixPopulation = 100_000;

const countryAliases: Record<string, string> = { usa: "US", "u s a": "US", "u s": "US", america: "US", uk: "GB", "u k": "GB", britain: "GB", "great britain": "GB", england: "GB", scotland: "GB", wales: "GB", holland: "NL", uae: "AE" };

// Rows should come most people first, as the build script writes them.
export function cityIndex(rows: CityRow[]): CityIndex {
  const exact = new Map<string, { row: number; label: string }[]>();
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = new Map<string, string>(Object.entries(countryAliases));
  const keys = rows.map(([name, alternates, country], row) => {
    if (!countries.has(country.toLowerCase())) {
      countries.set(country.toLowerCase(), country);
      try { const english = names.of(country); if (english) countries.set(plain(english), country); } catch { /* not a region code */ }
    }
    const own = [{ key: plain(name), label: name }, ...alternates.split("|").filter(Boolean).map((label) => ({ key: plain(label), label }))];
    for (const entry of own) {
      const list = exact.get(entry.key) ?? [];
      if (!list.some((item) => item.row === row)) list.push({ row, label: entry.label });
      exact.set(entry.key, list);
    }
    return own;
  });
  return { rows, keys, exact, countries };
}

// Edits between two words, counting two swapped letters as one; gives up past the limit.
function distance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before = new Array<number>(b.length + 1).fill(0);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, before[j - 2] + 1);
      current.push(value);
      best = Math.min(best, value);
    }
    if (best > limit) return limit + 1;
    before = previous; previous = current;
  }
  return previous[b.length];
}

function place(index: CityIndex, row: number, label?: string): ReelPlace {
  const [name, , country, lat, lng] = index.rows[row];
  return { id: row, name: label ?? name, country, lat, lng };
}

export function findCity(index: CityIndex, text: string): ReelPlace | null {
  const [namePart, ...rest] = text.split(",");
  const query = plain(namePart);
  const countryText = plain(rest.join(" "));
  const country = countryText ? index.countries.get(countryText) : undefined;
  if (!query || notPlaces.has(query) || (countryText && !country)) return null;
  const allowed = (row: number) => !country || index.rows[row][2] === country;
  const found = index.exact.get(query)?.find((entry) => allowed(entry.row));
  if (found) return place(index, found.row, found.label);
  if (query.length >= 3) {
    for (let row = 0; row < index.rows.length; row += 1) {
      if (index.rows[row][5] < prefixPopulation) break;
      if (allowed(row) && index.keys[row].some((entry) => entry.key.startsWith(query))) return place(index, row);
    }
  }
  const limit = query.length >= 7 ? 2 : query.length >= 4 ? 1 : 0;
  if (!limit) return null;
  let best: { row: number; edits: number } | null = null;
  for (let row = 0; row < index.rows.length; row += 1) {
    if (!allowed(row)) continue;
    for (const entry of index.keys[row]) {
      const edits = distance(query, entry.key, best ? Math.min(limit, best.edits - 1) : limit);
      if (edits <= limit && (!best || edits < best.edits)) best = { row, edits };
    }
  }
  return best ? place(index, best.row) : null;
}

export const kilometres = (from: ReelPlace, to: ReelPlace) => meters(from, to) / 1000;

// The legs with their places found. A leg whose place isn't found is left out, with a note; a leg with no way of travel
// is shown as a flight past 600 km, otherwise as a train.
export function resolveLegs(parsed: ParsedLeg[], find: (text: string) => ReelPlace | null): { legs: ReelLeg[]; notes: ReelNote[] } {
  const legs: ReelLeg[] = [];
  const notes: ReelNote[] = [];
  const seen = new Set<string>();
  const note = (line: number, text: string) => { if (!seen.has(`${line}:${text}`)) { seen.add(`${line}:${text}`); notes.push({ line, text }); } };
  const cache = new Map<string, ReelPlace | null>();
  const lookup = (text: string) => {
    if (!cache.has(text)) cache.set(text, find(text));
    return cache.get(text)!;
  };
  for (const leg of parsed) {
    const from = lookup(leg.from), to = lookup(leg.to);
    for (const [text, found] of [[leg.from, from], [leg.to, to]] as const) {
      if (!found) note(leg.line, `Line ${leg.line}: "${text}" not found. Add the country, or use a nearby city.`);
    }
    if (!from || !to || from.id === to.id) continue;
    const km = kilometres(from, to);
    if (leg.mode) { legs.push({ line: leg.line, from, to, mode: leg.mode, km }); continue; }
    const mode = km > 600 ? "FLIGHT" : "TRAIN";
    legs.push({ line: leg.line, from, to, mode, km, guessed: true });
    note(leg.line, `Line ${leg.line}: no way of travel given, so it's shown as ${mode === "FLIGHT" ? "a flight" : "a train"}.`);
  }
  return { legs, notes };
}
