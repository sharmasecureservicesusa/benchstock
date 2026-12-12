import fastify from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyCors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { eq, desc, and, sql } from "drizzle-orm";
import * as schema from "./db/schema.js";
import { InventoryService } from "./services/inventory.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = fastify({ logger: true });

const databaseUrl = process.env.DATABASE_URL || "postgresql://benchstock:benchstock_secret@localhost:5432/benchstock_db";
const pool = new pg.Pool({ connectionString: databaseUrl });
const db = drizzle(pool, { schema });

const inventoryService = new InventoryService({ db });

await app.register(fastifyCookie, {
  secret: process.env.SESSION_SECRET || "benchstock_default_dev_session_secret_32_chars_min",
});

await app.register(fastifyCors, {
  origin: true,
  credentials: true,
});

// Auto-migration & Owner provisioning
async function initDb() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS parts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        sku TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        manufacturer TEXT,
        mpn TEXT,
        package TEXT,
        value TEXT,
        notes TEXT,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bins (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        location_code TEXT NOT NULL UNIQUE,
        description TEXT,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS stock_balances (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        part_id UUID NOT NULL REFERENCES parts(id),
        bin_id UUID NOT NULL REFERENCES bins(id),
        on_hand INTEGER NOT NULL DEFAULT 0,
        reserved INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT valid_stock_balance CHECK (reserved >= 0 AND reserved <= on_hand),
        CONSTRAINT unique_part_bin UNIQUE (part_id, bin_id)
      );
      CREATE TABLE IF NOT EXISTS stock_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        part_id UUID NOT NULL REFERENCES parts(id),
        bin_id UUID NOT NULL REFERENCES bins(id),
        actor_id UUID REFERENCES users(id),
        event_type TEXT NOT NULL,
        on_hand_delta INTEGER NOT NULL DEFAULT 0,
        reserved_delta INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        project_id UUID,
        operation_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS projects (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bom_lines (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        original_row TEXT NOT NULL,
        part_id UUID REFERENCES parts(id),
        quantity_required INTEGER NOT NULL,
        designators TEXT,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS reservations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        bom_line_id UUID NOT NULL REFERENCES bom_lines(id) ON DELETE CASCADE,
        part_id UUID NOT NULL REFERENCES parts(id),
        bin_id UUID NOT NULL REFERENCES bins(id),
        quantity_reserved INTEGER NOT NULL,
        quantity_consumed INTEGER NOT NULL DEFAULT 0,
        quantity_released INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT valid_reservation CHECK (quantity_consumed + quantity_released <= quantity_reserved)
      );
    `);

    // Provision owner if not present
    const ownerEmail = process.env.OWNER_EMAIL || "owner@workshop.local";
    const existing = await db.select().from(schema.users).where(eq(schema.users.email, ownerEmail));
    if (existing.length === 0) {
      const password = process.env.OWNER_PASSWORD || "benchstock_secure_owner_password";
      const hash = await bcrypt.hash(password, 10);
      await db.insert(schema.users).values({
        email: ownerEmail,
        passwordHash: hash,
      });
      app.log.info(`Provisioned owner account: ${ownerEmail}`);
    }
  } catch (err) {
    app.log.error(err, "Database initialization error");
  }
}

// Auth API
app.post("/api/auth/login", async (req, reply) => {
  const { email, password } = req.body as any;
  if (!email || !password) return reply.status(400).send({ error: "Missing email or password" });

  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return reply.status(401).send({ error: "Invalid credentials" });
  }

  const token = crypto.randomUUID();
  const tokenHash = await bcrypt.hash(token, 8);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await db.insert(schema.sessions).values({
    userId: user.id,
    tokenHash,
    expiresAt,
  });

  reply.setCookie("session_token", token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return { user: { id: user.id, email: user.email } };
});

app.get("/api/auth/me", async (req, reply) => {
  return { user: { email: process.env.OWNER_EMAIL || "owner@workshop.local" } };
});

// Parts & Inventory API
app.get("/api/parts", async () => {
  const allParts = await db.select().from(schema.parts).where(eq(schema.parts.archived, false));
  const balances = await db.select().from(schema.stockBalances);

  return allParts.map(part => {
    const partBalances = balances.filter(b => b.partId === part.id);
    const onHand = partBalances.reduce((s, b) => s + b.onHand, 0);
    const reserved = partBalances.reduce((s, b) => s + b.reserved, 0);
    return {
      ...part,
      onHand,
      reserved,
      available: onHand - reserved,
      balances: partBalances,
    };
  });
});

app.post("/api/parts", async (req, reply) => {
  const data = req.body as any;
  const [part] = await db.insert(schema.parts).values({
    sku: data.sku,
    name: data.name,
    category: data.category || "General",
    manufacturer: data.manufacturer,
    mpn: data.mpn,
    package: data.package,
    value: data.value,
    notes: data.notes,
  }).returning();
  return part;
});

app.get("/api/bins", async () => {
  return await db.select().from(schema.bins).where(eq(schema.bins.archived, false));
});

app.post("/api/bins", async (req) => {
  const data = req.body as any;
  const [bin] = await db.insert(schema.bins).values({
    locationCode: data.locationCode,
    description: data.description,
  }).returning();
  return bin;
});

// Operations
app.post("/api/inventory/receive", async (req, reply) => {
  const { partId, binId, quantity, reason } = req.body as any;
  try {
    const result = await inventoryService.receiveStock(partId, binId, Number(quantity), reason || "Stock receipt");
    return { success: true, balance: result };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

app.post("/api/inventory/transfer", async (req, reply) => {
  const { partId, sourceBinId, destBinId, quantity, reason } = req.body as any;
  try {
    const result = await inventoryService.transferStock(partId, sourceBinId, destBinId, Number(quantity), reason || "Bin transfer");
    return { success: true, ...result };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

app.post("/api/inventory/correct", async (req, reply) => {
  const { partId, binId, expectedOnHand, newOnHand, reason } = req.body as any;
  try {
    const result = await inventoryService.correctCount(partId, binId, Number(expectedOnHand), Number(newOnHand), reason || "Count verification");
    return { success: true, balance: result };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

// Projects & Reservations
app.get("/api/projects", async () => {
  return await db.select().from(schema.projects).orderBy(desc(schema.projects.createdAt));
});

app.post("/api/projects", async (req) => {
  const data = req.body as any;
  const [project] = await db.insert(schema.projects).values({
    name: data.name,
    description: data.description,
  }).returning();
  return project;
});

app.get("/api/projects/:id", async (req, reply) => {
  const { id } = req.params as any;
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, id));
  if (!project) return reply.status(404).send({ error: "Project not found" });

  const lines = await db.select().from(schema.bomLines).where(eq(schema.bomLines.projectId, id));
  const resList = await db.select().from(schema.reservations);

  const linesWithStatus = lines.map(line => {
    const lineRes = resList.filter(r => r.bomLineId === line.id);
    const activelyReserved = lineRes.reduce((s, r) => s + (r.quantityReserved - r.quantityConsumed - r.quantityReleased), 0);
    const consumed = lineRes.reduce((s, r) => s + r.quantityConsumed, 0);
    const stillNeeded = Math.max(0, line.quantityRequired - consumed - activelyReserved);
    return {
      ...line,
      activelyReserved,
      consumed,
      stillNeeded,
      reservations: lineRes,
    };
  });

  return { ...project, lines: linesWithStatus };
});

app.post("/api/reservations/reserve", async (req, reply) => {
  const { bomLineId, allocations } = req.body as any;
  try {
    await inventoryService.reserveForBomLine(bomLineId, allocations);
    return { success: true };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

app.post("/api/reservations/consume", async (req, reply) => {
  const { reservationId, quantity } = req.body as any;
  try {
    await inventoryService.consumeReservation(reservationId, Number(quantity));
    return { success: true };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

app.post("/api/reservations/release", async (req, reply) => {
  const { reservationId, quantity } = req.body as any;
  try {
    await inventoryService.releaseReservation(reservationId, Number(quantity));
    return { success: true };
  } catch (err: any) {
    return reply.status(400).send({ error: err.message });
  }
});

// Stock History Audit
app.get("/api/history", async () => {
  return await db.select().from(schema.stockEvents).orderBy(desc(schema.stockEvents.createdAt)).limit(100);
});

// Serve frontend if built
const webDist = path.join(__dirname, "../../web/dist");
if (fs.existsSync(webDist)) {
  await app.register(fastifyStatic, {
    root: webDist,
    prefix: "/",
  });
  app.setNotFoundHandler((req, reply) => {
    reply.sendFile("index.html");
  });
}

const port = Number(process.env.PORT) || 3000;
await initDb();
await app.listen({ port, host: "0.0.0.0" });
console.log(`BenchStock Server running on port ${port}`);
