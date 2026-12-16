import { deflateRawSync } from "node:zlib";

// Builds a small zip, such as a Wallet pass, for tests. `size` overrides the unpacked size the zip claims.
export function zipFile(files: Record<string, string | Uint8Array>, options: { deflate?: boolean; size?: number } = {}): Uint8Array {
  const deflate = options.deflate ?? true;
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === "string" ? encoder.encode(content) : content;
    const data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const label = encoder.encode(name);
    const local = new Uint8Array(30 + label.length + data.length);
    const head = new DataView(local.buffer);
    head.setUint32(0, 0x04034b50, true); head.setUint16(8, deflate ? 8 : 0, true); head.setUint32(18, data.length, true); head.setUint32(22, options.size ?? raw.length, true); head.setUint16(26, label.length, true);
    local.set(label, 30); local.set(data, 30 + label.length);
    const entry = new Uint8Array(46 + label.length);
    const listing = new DataView(entry.buffer);
    listing.setUint32(0, 0x02014b50, true); listing.setUint16(10, deflate ? 8 : 0, true); listing.setUint32(20, data.length, true); listing.setUint32(24, options.size ?? raw.length, true); listing.setUint16(28, label.length, true); listing.setUint32(42, offset, true);
    entry.set(label, 46);
    parts.push(local); directory.push(entry); offset += local.length;
  }
  const end = new Uint8Array(22);
  const tail = new DataView(end.buffer);
  tail.setUint32(0, 0x06054b50, true); tail.setUint16(8, directory.length, true); tail.setUint16(10, directory.length, true);
  tail.setUint32(12, directory.reduce((total, entry) => total + entry.length, 0), true); tail.setUint32(16, offset, true);
  const all = [...parts, ...directory, end];
  const joined = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of all) { joined.set(part, at); at += part.length; }
  return joined;
}

// A Eurostar boarding pass as Wallet would get it, with a barcode and a passenger the agent shouldn't see.
export const eurostarPass = {
  formatVersion: 1, passTypeIdentifier: "pass.com.example.rail", serialNumber: "SECRET-SERIAL", teamIdentifier: "ABCDE12345",
  organizationName: "Eurostar", description: "Eurostar 9316 Amsterdam to Brussels", relevantDate: "2026-12-28T09:12+01:00",
  barcodes: [{ format: "PKBarcodeFormatAztec", message: "BARCODE-PNR-ABC123", messageEncoding: "iso-8859-1" }],
  semantics: { vehicleNumber: "9316", departureStationName: "Amsterdam Centraal", destinationStationName: "Bruxelles-Midi", passengerName: { givenName: "Jo", familyName: "Traveller" } },
  boardingPass: {
    transitType: "PKTransitTypeTrain",
    headerFields: [{ key: "date", label: "Date", value: "28 Dec" }],
    primaryFields: [{ key: "from", label: "Amsterdam Centraal", value: "09:12" }, { key: "to", label: "Bruxelles-Midi", value: "10:52" }],
    auxiliaryFields: [{ key: "coach", label: "Coach", value: 12 }],
    backFields: [{ key: "terms", label: "Terms", value: "<a href='https://example.com'>Conditions</a> apply" }, { key: "empty", label: "Nothing", value: "" }],
  },
};
