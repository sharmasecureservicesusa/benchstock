import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

const databaseUrl = process.env.DATABASE_URL || "postgresql://benchstock:benchstock_secret@localhost:5432/benchstock_db";
const pool = new pg.Pool({ connectionString: databaseUrl });
const db = drizzle(pool, { schema });

async function seed() {
  console.log("Seeding BenchStock fictional workshop data...");

  // Bins
  const [binA] = await db.insert(schema.bins).values({
    locationCode: "CAB-A/DRAWER-01",
    description: "Resistors & Capacitors (Passives)",
  }).onConflictDoNothing().returning();

  const [binB] = await db.insert(schema.bins).values({
    locationCode: "CAB-A/DRAWER-02",
    description: "Connectors & Headers",
  }).onConflictDoNothing().returning();

  const [binC] = await db.insert(schema.bins).values({
    locationCode: "CAB-B/SHELF-01",
    description: "Microcontroller Boards & Modules",
  }).onConflictDoNothing().returning();

  // Parts
  const [resistor] = await db.insert(schema.parts).values({
    sku: "RES-10K-0805",
    name: "10k Ohm Resistor 0805",
    category: "Passives",
    package: "0805",
    value: "10k",
  }).onConflictDoNothing().returning();

  const [connector] = await db.insert(schema.parts).values({
    sku: "CON-JST-XH-4P",
    name: "JST-XH 4-Pin Shrouded Header",
    category: "Connectors",
    manufacturer: "JST",
    mpn: "B4B-XH-A",
  }).onConflictDoNothing().returning();

  const [mcu] = await db.insert(schema.parts).values({
    sku: "MOD-RP2040-ZERO",
    name: "RP2040-Zero Microcontroller Board",
    category: "Modules",
    package: "SMD/DIP",
    value: "133MHz Dual-Core",
  }).onConflictDoNothing().returning();

  // Stock balances & initial receipts
  if (connector && binB) {
    await db.insert(schema.stockBalances).values({
      partId: connector.id,
      binId: binB.id,
      onHand: 10,
      reserved: 0,
    }).onConflictDoNothing();

    await db.insert(schema.stockEvents).values({
      partId: connector.id,
      binId: binB.id,
      eventType: "receive",
      onHandDelta: 10,
      reservedDelta: 0,
      reason: "Initial workshop demo seed",
    });
  }

  // Projects competing for connector stock
  const [projA] = await db.insert(schema.projects).values({
    name: "Flight Controller Avionics V1",
    description: "Drone avionics stack needing 6 connectors",
    status: "active",
  }).returning();

  const [projB] = await db.insert(schema.projects).values({
    name: "Ground Station Telemetry Hub",
    description: "Telemetry repeater needing 8 connectors",
    status: "active",
  }).returning();

  if (projA && connector) {
    await db.insert(schema.bomLines).values({
      projectId: projA.id,
      originalRow: "CON-JST-XH-4P,B4B-XH-A,JST-XH 4-Pin,6,J1-J6",
      partId: connector.id,
      quantityRequired: 6,
      designators: "J1-J6",
      notes: "Telemetry & GPS ports",
    });
  }

  if (projB && connector) {
    await db.insert(schema.bomLines).values({
      projectId: projB.id,
      originalRow: "CON-JST-XH-4P,B4B-XH-A,JST-XH 4-Pin,8,J1-J8",
      partId: connector.id,
      quantityRequired: 8,
      designators: "J1-J8",
      notes: "Antenna array outputs",
    });
  }

  console.log("Seed completed successfully.");
  await pool.end();
}

seed().catch(err => {
  console.error("Seed error:", err);
  process.exit(1);
});
