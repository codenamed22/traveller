// Reads a year of travel written as plain lines ("Hyd to Tokyo Flight", "Osaka to Kyoto Bus and back", "back to Jaipur
// and Jaipur to Hyderabad flight") into legs from one place to the next. Place names stay as written; finding them is
// reel-places' job. A leg with no way of travel keeps a null mode, for the reel to guess from the distance.
export const reelModes = ["FLIGHT", "TRAIN", "BUS", "CAR", "BOAT"] as const;
export type ReelMode = (typeof reelModes)[number];
export type ParsedLeg = { line: number; from: string; to: string; mode: ReelMode | null };
export type ReelNote = { line: number; text: string };

const modeWords: [RegExp, ReelMode][] = [
  [/\b(?:flights?|fly|flew|flown|plane|airplane|aeroplane)\b/gi, "FLIGHT"],
  [/\b(?:trains?|rail|railway|shinkansen)\b/gi, "TRAIN"],
  [/\b(?:bus|buses|coach)\b/gi, "BUS"],
  [/\b(?:car|cars|drive|drove|driving|taxi|cab|road trip)\b/gi, "CAR"],
  [/\b(?:ferry|boat|ship|cruise)\b/gi, "BOAT"],
];
const filler = /^(?:(?:by|via|from|on|took|a|an)\s+)+|(?:\s+(?:by|via|on|took|a|an|in))+$/gi;

// The way of travel a clause names, and the clause without it.
function takeMode(clause: string): { mode: ReelMode | null; rest: string } {
  let mode: ReelMode | null = null;
  let rest = clause;
  for (const [pattern, name] of modeWords) {
    if (rest.search(pattern) >= 0) { mode ??= name; rest = rest.replace(pattern, " "); }
  }
  return { mode, rest: rest.replace(/\s+/g, " ").trim().replace(filler, "").trim() };
}

// Lists copied from a chat or notes app carry invisible characters (word joiners, zero-width spaces) around the
// numbers; they go first, so "7.\u2060 back to Jaipur" still starts with "back".
const invisible = /[\u00ad\u180e\u200b-\u200d\u2060-\u2064\ufeff]/g;

function tidy(line: string) {
  return line
    .replace(invisible, "")
    .replace(/^\s*\d+\s*(?:[.)\-:]\s*|\s+)/, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s*(?:→|->|–>|—>|⇒)\s*/g, " to ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:and|then|&)\s+/i, "")
    .replace(/[.!]+$/, "");
}

export function parseTravelList(text: string): { legs: ParsedLeg[]; notes: ReelNote[] } {
  const legs: ParsedLeg[] = [];
  const notes: ReelNote[] = [];
  // Where the traveller is after the last leg, and where the last line began, for "back" on a line of its own.
  let here: string | null = null;
  let lastStart: string | null = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const content = tidy(raw);
    if (!content) return;
    const clauses = content.split(/\s+(?:and|then|&)\s+|\s*;\s*/i).map(takeMode);
    // A clause without a way of travel, other than a return, takes the line's first one: "Brussels to Ghent and Bruges train".
    const lineMode = clauses.find((clause) => !/^(?:back|return)/i.test(clause.rest) && clause.mode)?.mode ?? null;
    let start: string | null = null;
    const before = legs.length;
    let unread = false;
    const add = (from: string, to: string, mode: ReelMode | null) => {
      if (from.toLowerCase() !== to.toLowerCase()) legs.push({ line, from, to, mode });
      here = to;
    };
    for (const [position, { mode, rest }] of clauses.entries()) {
      if (!rest) continue;
      const back = /^(?:back|return(?:ed)?)(?:\s+home)?(?:\s+to\s+(.+))?$/i.exec(rest);
      if (back) {
        const target = back[1]?.trim() || start || lastStart;
        if (!here || !target) { unread = true; continue; }
        // A return goes the way it came unless it says otherwise: "back to Jaipur" after a car ride is by car.
        start ??= here;
        add(here, target, mode ?? legs.at(-1)?.mode ?? lineMode);
        continue;
      }
      const stops = rest.split(/\s+to\s+/i).map((stop) => stop.trim()).filter(Boolean);
      if (/^to\s+/i.test(rest) || stops.length === 1) {
        // Only a place: on from where the line got to ("and Bruges"), or from the last stop ("to Tokyo"). A line that is
        // only a place name says nothing about getting there.
        const place = rest.replace(/^to\s+/i, "").trim();
        if (!here || (position === 0 && !/^to\s+/i.test(rest))) { unread = true; continue; }
        start ??= here;
        add(here, place, mode ?? lineMode);
        continue;
      }
      start ??= stops[0];
      for (let stop = 1; stop < stops.length; stop += 1) add(stops[stop - 1], stops[stop], mode ?? lineMode);
    }
    if (start) lastStart = start;
    if (unread || legs.length === before) notes.push({ line, text: `Line ${line}: couldn't read this line.` });
  });
  return { legs, notes };
}
