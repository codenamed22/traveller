import { describe, expect, it } from "vitest";
import { isPkpass, isPkpassName, passText, readPassFile, readPassJson, zipEntries } from "./pkpass";
import { eurostarPass, zipFile } from "./zip-fixture";

describe("Wallet passes", () => {
  it("knows a pass by its zip listing pass.json, not by its name", () => {
    const pass = zipFile({ "pass.json": JSON.stringify(eurostarPass), "icon.png": new Uint8Array([1, 2]) });
    expect(zipEntries(pass)?.map((entry) => entry.name)).toEqual(["pass.json", "icon.png"]);
    expect(isPkpass(pass)).toBe(true);
    expect(isPkpass(zipFile({ "word/document.xml": "<w/>" }))).toBe(false);
    expect(isPkpass(new TextEncoder().encode("%PDF-1.4 pass.json"))).toBe(false);
    expect(zipEntries(new Uint8Array(10))).toBeNull();
    expect(isPkpassName("Eurostar.PKPASS ")).toBe(true);
    expect(isPkpassName("ticket.pdf")).toBe(false);
  });

  it("reads pass.json stored or compressed", async () => {
    for (const deflate of [true, false]) expect(await readPassJson(zipFile({ "manifest.json": "{}", "pass.json": `﻿${JSON.stringify(eurostarPass)}` }, { deflate }))).toEqual(eurostarPass);
  });

  it("refuses a pass.json that would unpack too large, whatever size it claims", async () => {
    const huge = "x".repeat(2_000_000);
    await expect(readPassJson(zipFile({ "pass.json": huge }))).rejects.toThrow("Couldn't read that Wallet pass.");
    await expect(readPassJson(zipFile({ "pass.json": huge }, { size: 10 }))).rejects.toThrow("That pass is too large to read.");
    await expect(readPassJson(zipFile({ "pass.json": "not json" }))).rejects.toThrow("Couldn't read that Wallet pass.");
  });

  it("says what the pass is for in text, without its barcode, serial number or passenger", () => {
    const text = passText(eurostarPass);
    expect(text.split("\n")).toEqual([
      "Apple Wallet boarding pass (train) from Eurostar",
      "Eurostar 9316 Amsterdam to Brussels",
      "Date: 2026-12-28T09:12+01:00",
      "departureStationName: Amsterdam Centraal",
      "destinationStationName: Bruxelles-Midi",
      "vehicleNumber: 9316",
      "Date: 28 Dec",
      "Amsterdam Centraal: 09:12",
      "Bruxelles-Midi: 10:52",
      "Coach: 12",
      "Terms: Conditions apply",
    ]);
    expect(text).not.toMatch(/BARCODE|SECRET|Jo|Traveller/);
    expect(passText({ eventTicket: { primaryFields: [{ key: "event", value: "Concertgebouw" }] }, relevantDates: [{ startDate: "2026-12-25T20:00+01:00" }] })).toBe("Apple Wallet event ticket\nDate: 2026-12-25T20:00+01:00\nevent: Concertgebouw");
  });

  it("reads a chosen file up to a length", async () => {
    const file = new File([zipFile({ "pass.json": JSON.stringify(eurostarPass) }) as BlobPart], "eurostar.pkpass");
    expect(await readPassFile(file, 49)).toBe("Apple Wallet boarding pass (train) from Eurostar\n");
    await expect(readPassFile(new File(["%PDF-1.4"], "fake.pkpass"), 100)).rejects.toThrow("Couldn't read that Wallet pass.");
  });
});
