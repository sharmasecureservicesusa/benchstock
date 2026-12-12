import { pgTable, uuid, text, integer, timestamp, boolean, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const parts = pgTable("parts", {
  id: uuid("id").primaryKey().defaultRandom(),
  sku: text("sku").notNull().unique(),
  name: text("name").notNull(),
  category: text("category").notNull().default("General"),
  manufacturer: text("manufacturer"),
  mpn: text("mpn"),
  package: text("package"),
  value: text("value"),
  notes: text("notes"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const bins = pgTable("bins", {
  id: uuid("id").primaryKey().defaultRandom(),
  locationCode: text("location_code").notNull().unique(),
  description: text("description"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const stockBalances = pgTable("stock_balances", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").references(() => parts.id).notNull(),
  binId: uuid("bin_id").references(() => bins.id).notNull(),
  onHand: integer("on_hand").notNull().default(0),
  reserved: integer("reserved").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("valid_stock_balance", sql`${table.reserved} >= 0 AND ${table.reserved} <= ${table.onHand}`)
]);

export const stockEvents = pgTable("stock_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").references(() => parts.id).notNull(),
  binId: uuid("bin_id").references(() => bins.id).notNull(),
  actorId: uuid("actor_id").references(() => users.id),
  eventType: text("event_type").notNull(), // receive, count_correction, transfer_out, transfer_in, reserve, consume, release
  onHandDelta: integer("on_hand_delta").notNull().default(0),
  reservedDelta: integer("reserved_delta").notNull().default(0),
  reason: text("reason").notNull(),
  projectId: uuid("project_id"),
  operationId: uuid("operation_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("active"), // active, completed, cancelled
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const bomLines = pgTable("bom_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  originalRow: text("original_row").notNull(),
  partId: uuid("part_id").references(() => parts.id),
  quantityRequired: integer("quantity_required").notNull(),
  designators: text("designators"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const reservations = pgTable("reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  bomLineId: uuid("bom_line_id").references(() => bomLines.id, { onDelete: "cascade" }).notNull(),
  partId: uuid("part_id").references(() => parts.id).notNull(),
  binId: uuid("bin_id").references(() => bins.id).notNull(),
  quantityReserved: integer("quantity_reserved").notNull(),
  quantityConsumed: integer("quantity_consumed").notNull().default(0),
  quantityReleased: integer("quantity_released").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("valid_reservation", sql`${table.quantityConsumed} + ${table.quantityReleased} <= ${table.quantityReserved}`)
]);
