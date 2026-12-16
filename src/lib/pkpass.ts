// Apple Wallet passes (.pkpass): a zip holding pass.json, which describes the pass, plus its images and signature.
// Tickets keep the file as it is, so it can still be added to Wallet; the agent reads pass.json as text. Only that one
// entry is ever unpacked, using the platform's own inflate, with a cap on how much it may expand to.
export const pkpassType = "application/vnd.apple.pkpass";
const maxPassJson = 1_000_000;

type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number };

export const isPkpassName = (name: string) => /\.pkpass$/i.test(name.trim());

// The zip's table of contents, from its end-of-directory record; null when the bytes aren't a zip.
export function zipEntries(bytes: Uint8Array): ZipEntry[] | null {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (view.getUint32(at, true) !== 0x06054b50) continue;
    const count = view.getUint16(at + 10, true);
    let pointer = view.getUint32(at + 16, true);
    const entries: ZipEntry[] = [];
    for (let index = 0; index < count; index++) {
      if (pointer + 46 > bytes.length || view.getUint32(pointer, true) !== 0x02014b50) return null;
      const nameLength = view.getUint16(pointer + 28, true);
      if (pointer + 46 + nameLength > bytes.length) return null;
      entries.push({
        name: decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength)), method: view.getUint16(pointer + 10, true),
        compressedSize: view.getUint32(pointer + 20, true), size: view.getUint32(pointer + 24, true), offset: view.getUint32(pointer + 42, true),
      });
      pointer += 46 + nameLength + view.getUint16(pointer + 30, true) + view.getUint16(pointer + 32, true);
    }
    return entries;
  }
  return null;
}

// A zip that starts like one and lists pass.json.
export function isPkpass(bytes: Uint8Array) {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04 && Boolean(zipEntries(bytes)?.some((entry) => entry.name === "pass.json"));
}

async function capped(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("That pass is too large to read."); }
    chunks.push(value);
  }
  const joined = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { joined.set(chunk, at); at += chunk.byteLength; }
  return joined;
}

export async function readPassJson(bytes: Uint8Array): Promise<Record<string, unknown>> {
  const entry = zipEntries(bytes)?.find((candidate) => candidate.name === "pass.json");
  if (!entry || entry.size > maxPassJson || entry.compressedSize > maxPassJson) throw new Error("Couldn't read that Wallet pass.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw new Error("Couldn't read that Wallet pass.");
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.slice(start, start + entry.compressedSize);
  let raw: Uint8Array;
  if (entry.method === 0) raw = data;
  else if (entry.method === 8) raw = await capped(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")), maxPassJson);
  else throw new Error("Couldn't read that Wallet pass.");
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw).replace(/^﻿/, ""));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* said below */ }
  throw new Error("Couldn't read that Wallet pass.");
}

const styles = { boardingPass: "boarding pass", eventTicket: "event ticket", coupon: "coupon", storeCard: "store card", generic: "pass" } as const;
const transit: Record<string, string> = { PKTransitTypeAir: "flight", PKTransitTypeTrain: "train", PKTransitTypeBus: "bus", PKTransitTypeBoat: "boat" };
// Structured details newer passes carry, by name; passenger names, seats and the barcode are left out.
const semanticKeys = ["eventName", "eventStartDate", "eventEndDate", "venueName", "venueRoom", "airlineCode", "flightCode", "flightNumber", "departureAirportCode", "departureAirportName", "departureTerminal", "departureGate", "destinationAirportCode", "destinationAirportName", "destinationTerminal", "departureStationName", "destinationStationName", "departurePlatform", "transitProvider", "vehicleName", "vehicleNumber", "vehicleType", "originalDepartureDate", "currentDepartureDate", "originalArrivalDate", "currentArrivalDate", "originalBoardingDate", "currentBoardingDate"];
const clean = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : "";

// What the pass says, in lines of text: its kind and issuer, when it's for, and each labelled field front and back.
export function passText(pass: Record<string, unknown>) {
  const style = (Object.keys(styles) as (keyof typeof styles)[]).find((key) => pass[key] && typeof pass[key] === "object");
  const body = (style ? pass[style] : {}) as Record<string, unknown>;
  const by = transit[String(body.transitType)];
  const lines = [`Apple Wallet ${style ? styles[style] : "pass"}${by ? ` (${by})` : ""}${clean(pass.organizationName) ? ` from ${clean(pass.organizationName)}` : ""}`];
  if (clean(pass.description)) lines.push(clean(pass.description));
  if (clean(pass.relevantDate)) lines.push(`Date: ${clean(pass.relevantDate)}`);
  if (Array.isArray(pass.relevantDates)) for (const entry of pass.relevantDates.slice(0, 4)) {
    const when = entry && typeof entry === "object" ? clean((entry as Record<string, unknown>).startDate ?? (entry as Record<string, unknown>).date) : "";
    if (when) lines.push(`Date: ${when}`);
  }
  const semantics = pass.semantics && typeof pass.semantics === "object" ? pass.semantics as Record<string, unknown> : {};
  for (const key of semanticKeys) if (clean(semantics[key])) lines.push(`${key}: ${clean(semantics[key])}`);
  for (const group of ["headerFields", "primaryFields", "secondaryFields", "auxiliaryFields", "backFields"]) {
    const fields = Array.isArray(body[group]) ? body[group] as unknown[] : [];
    for (const field of fields.slice(0, 20)) {
      if (!field || typeof field !== "object") continue;
      const { key, label, value } = field as Record<string, unknown>;
      if (clean(value)) lines.push(`${clean(label) || clean(key)}: ${clean(value)}`);
    }
  }
  return lines.join("\n");
}

// A pass chosen in the browser, as text for the agent.
export async function readPassFile(file: File, limit: number) {
  if (file.size > 10_000_000) throw new Error("Choose a file smaller than 10 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPkpass(bytes)) throw new Error("Couldn't read that Wallet pass.");
  return passText(await readPassJson(bytes)).slice(0, limit);
}
