import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { PUT } from "./route";
import { HttpError } from "@/lib/server";

const mocks = vi.hoisted(() => ({ owner: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(), where: vi.fn(), conflict: vi.fn(), returning: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: vi.fn(), allowedEmail: vi.fn(), authConfigured: vi.fn() }));
vi.mock("@/db", () => ({ database: () => ({ insert: mocks.insert, update: mocks.update }) }));
vi.mock("@/lib/server", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/server")>(), requireOwner: mocks.owner }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.owner.mockResolvedValue("owner@example.com");
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.values.mockReturnValue({ onConflictDoNothing: mocks.conflict });
  mocks.conflict.mockReturnValue({ returning: mocks.returning });
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.set.mockReturnValue({ where: mocks.where });
  mocks.where.mockReturnValue({ returning: mocks.returning });
  mocks.returning.mockResolvedValue([{ revision: 1 }]);
});

const save = (payload: unknown) => PUT(new Request("http://localhost/api/reel", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }));

describe("saving the travel reel", () => {
  it("creates the owner's reel at revision 0", async () => {
    const response = await save({ title: "2026 in travel", text: "Hyd to Tokyo flight", revision: 0 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revision: 1 });
    expect(mocks.values).toHaveBeenCalledWith({ owner: "owner@example.com", title: "2026 in travel", text: "Hyd to Tokyo flight" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("updates it only from the revision it was read at", async () => {
    mocks.returning.mockResolvedValue([{ revision: 4 }]);
    expect(await (await save({ title: "Year", text: "", revision: 3 })).json()).toEqual({ revision: 4 });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ title: "Year", text: "", revision: 4 }));
    expect(new PgDialect().sqlToQuery(mocks.where.mock.calls[0][0]).params).toEqual(["owner@example.com", 3]);
    mocks.returning.mockResolvedValue([]);
    const stale = await save({ title: "Year", text: "", revision: 2 });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe("Your reel changed on another device. Reload it before saving.");
  });

  it("refuses a list that's too long, extra fields, or someone who can't edit", async () => {
    expect((await save({ title: "Year", text: "x".repeat(20_001), revision: 0 })).status).toBe(400);
    expect((await save({ title: "Year", text: "", revision: 0, owner: "someone@example.com" })).status).toBe(400);
    mocks.owner.mockRejectedValue(new HttpError(403, "Request origin is not allowed."));
    expect((await save({ title: "Year", text: "", revision: 0 })).status).toBe(403);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
