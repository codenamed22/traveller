import { boolean, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { SavedPlan } from "@/lib/trip";
import type { StoredTrip } from "@/lib/journey";

export const trips = pgTable("trips", {
  id: uuid("id").primaryKey(),
  owner: text("owner").notNull(),
  data: jsonb("data").$type<StoredTrip>().notNull(),
  plan: jsonb("plan").$type<SavedPlan>(),
  revision: integer("revision").notNull().default(1),
  // Shared for viewing: any signed-in account can open the trip read-only.
  shared: boolean("shared").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// A ticket or booking document kept with a trip: for a visit, or for arriving in or leaving a city.
export const tickets = pgTable("tickets", {
  id: uuid("id").primaryKey(),
  owner: text("owner").notNull(),
  tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
  cityId: uuid("city_id").notNull(),
  target: text("target", { enum: ["stop", "arrival", "departure"] }).notNull(),
  stopId: uuid("stop_id"),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  data: bytea("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("tickets_owner_trip").on(table.owner, table.tripId)]);

export const usage = pgTable("usage", {
  owner: text("owner").notNull(),
  day: text("day").notNull(),
  units: integer("units").notNull().default(0),
}, (table) => [primaryKey({ columns: [table.owner, table.day] })]);

export const operations = pgTable("operations", {
  id: uuid("id").notNull(),
  owner: text("owner").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.owner, table.id] })]);
// The trip assistant's notes from earlier chats, kept short: the traveller's general tastes (scope "tastes") and, for
// each trip, what was decided there (scope is the trip's id). A trip only open in the browser has notes too.
export const assistantMemory = pgTable("assistant_memory", {
  owner: text("owner").notNull(),
  scope: text("scope").notNull(),
  notes: text("notes").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.owner, table.scope] })]);

// The travel reel: its title and the traveller's list of the year's trips, one per line, as they wrote it.
export const reels = pgTable("reels", {
  owner: text("owner").primaryKey(),
  title: text("title").notNull(),
  text: text("text").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
