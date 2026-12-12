import { sql, eq, and, desc } from "drizzle-orm";
import { parts, bins, stockBalances, stockEvents, projects, bomLines, reservations } from "../db/schema.js";

export interface InventoryServiceContext {
  db: any;
}

export class InventoryService {
  constructor(private ctx: InventoryServiceContext) {}

  async receiveStock(partId: string, binId: string, quantity: number, reason: string, actorId?: string) {
    if (quantity <= 0) throw new Error("Received quantity must be positive");

    return await this.ctx.db.transaction(async (tx: any) => {
      // Find or insert balance row
      let [balance] = await tx.select().from(stockBalances).where(
        and(eq(stockBalances.partId, partId), eq(stockBalances.binId, binId))
      ).for("update");

      if (!balance) {
        [balance] = await tx.insert(stockBalances).values({
          partId,
          binId,
          onHand: quantity,
          reserved: 0,
        }).returning();
      } else {
        [balance] = await tx.update(stockBalances)
          .set({ onHand: balance.onHand + quantity, updatedAt: new Date() })
          .where(eq(stockBalances.id, balance.id))
          .returning();
      }

      await tx.insert(stockEvents).values({
        partId,
        binId,
        actorId,
        eventType: "receive",
        onHandDelta: quantity,
        reservedDelta: 0,
        reason,
      });

      return balance;
    });
  }

  async correctCount(partId: string, binId: string, expectedOnHand: number, newOnHand: number, reason: string, actorId?: string) {
    if (newOnHand < 0) throw new Error("Count cannot be negative");

    return await this.ctx.db.transaction(async (tx: any) => {
      const [balance] = await tx.select().from(stockBalances).where(
        and(eq(stockBalances.partId, partId), eq(stockBalances.binId, binId))
      ).for("update");

      if (!balance) {
        throw new Error("No existing stock balance record for this part and bin");
      }

      if (balance.onHand !== expectedOnHand) {
        throw new Error(`Stale on-hand count: expected ${expectedOnHand}, but current count is ${balance.onHand}`);
      }

      if (newOnHand < balance.reserved) {
        throw new Error(`Cannot correct on-hand count below reserved quantity (${balance.reserved})`);
      }

      const delta = newOnHand - balance.onHand;

      const [updated] = await tx.update(stockBalances)
        .set({ onHand: newOnHand, updatedAt: new Date() })
        .where(eq(stockBalances.id, balance.id))
        .returning();

      await tx.insert(stockEvents).values({
        partId,
        binId,
        actorId,
        eventType: "count_correction",
        onHandDelta: delta,
        reservedDelta: 0,
        reason,
      });

      return updated;
    });
  }

  async transferStock(partId: string, sourceBinId: string, destBinId: string, quantity: number, reason: string, actorId?: string) {
    if (quantity <= 0) throw new Error("Transfer quantity must be positive");
    if (sourceBinId === destBinId) throw new Error("Source and destination bins cannot be the same");

    return await this.ctx.db.transaction(async (tx: any) => {
      // Deterministic lock order to prevent deadlocks
      const [firstBin, secondBin] = [sourceBinId, destBinId].sort();

      const [firstBal] = await tx.select().from(stockBalances)
        .where(and(eq(stockBalances.partId, partId), eq(stockBalances.binId, firstBin)))
        .for("update");

      const [secondBal] = await tx.select().from(stockBalances)
        .where(and(eq(stockBalances.partId, partId), eq(stockBalances.binId, secondBin)))
        .for("update");

      const srcBal = sourceBinId === firstBin ? firstBal : secondBal;
      let dstBal = destBinId === firstBin ? firstBal : secondBal;

      if (!srcBal) {
        throw new Error("Source bin has no stock record for this part");
      }

      const available = srcBal.onHand - srcBal.reserved;
      if (quantity > available) {
        throw new Error(`Insufficient unreserved stock: requested ${quantity}, available ${available}`);
      }

      // Update source
      await tx.update(stockBalances)
        .set({ onHand: srcBal.onHand - quantity, updatedAt: new Date() })
        .where(eq(stockBalances.id, srcBal.id));

      // Update or insert destination
      if (!dstBal) {
        [dstBal] = await tx.insert(stockBalances).values({
          partId,
          binId: destBinId,
          onHand: quantity,
          reserved: 0,
        }).returning();
      } else {
        [dstBal] = await tx.update(stockBalances)
          .set({ onHand: dstBal.onHand + quantity, updatedAt: new Date() })
          .where(eq(stockBalances.id, dstBal.id))
          .returning();
      }

      const opId = crypto.randomUUID();

      await tx.insert(stockEvents).values([
        {
          partId,
          binId: sourceBinId,
          actorId,
          eventType: "transfer_out",
          onHandDelta: -quantity,
          reservedDelta: 0,
          reason,
          operationId: opId,
        },
        {
          partId,
          binId: destBinId,
          actorId,
          eventType: "transfer_in",
          onHandDelta: quantity,
          reservedDelta: 0,
          reason,
          operationId: opId,
        }
      ]);

      return { source: srcBal, destination: dstBal };
    });
  }

  async reserveForBomLine(bomLineId: string, allocations: { binId: string; quantity: number }[], actorId?: string) {
    if (!allocations.length) throw new Error("Allocations list cannot be empty");

    return await this.ctx.db.transaction(async (tx: any) => {
      const [bomLine] = await tx.select().from(bomLines).where(eq(bomLines.id, bomLineId)).for("update");
      if (!bomLine) throw new Error("BOM line not found");
      if (!bomLine.partId) throw new Error("BOM line is not matched to a catalog part");

      // Check current reservations for this BOM line
      const existingRes = await tx.select().from(reservations).where(eq(reservations.bomLineId, bomLineId));
      const alreadyReserved = existingRes.reduce((sum: number, r: any) => sum + (r.quantityReserved - r.quantityReleased), 0);
      const remainingNeeded = bomLine.quantityRequired - alreadyReserved;

      const requestedTotal = allocations.reduce((sum, a) => sum + a.quantity, 0);
      if (requestedTotal <= 0) throw new Error("Allocation quantity must be positive");
      if (requestedTotal > remainingNeeded) {
        throw new Error(`Cannot reserve more than unfulfilled quantity (${remainingNeeded})`);
      }

      // Sort bins deterministically
      const sortedBinIds = allocations.map(a => a.binId).sort();

      for (const binId of sortedBinIds) {
        const alloc = allocations.find(a => a.binId === binId)!;
        const [bal] = await tx.select().from(stockBalances)
          .where(and(eq(stockBalances.partId, bomLine.partId), eq(stockBalances.binId, binId)))
          .for("update");

        if (!bal) throw new Error(`No stock available in bin ${binId}`);
        const available = bal.onHand - bal.reserved;
        if (alloc.quantity > available) {
          throw new Error(`Insufficient stock in bin: needed ${alloc.quantity}, available ${available}`);
        }

        // Increase reserved count
        await tx.update(stockBalances)
          .set({ reserved: bal.reserved + alloc.quantity, updatedAt: new Date() })
          .where(eq(stockBalances.id, bal.id));

        // Create reservation row
        await tx.insert(reservations).values({
          bomLineId,
          partId: bomLine.partId,
          binId,
          quantityReserved: alloc.quantity,
          quantityConsumed: 0,
          quantityReleased: 0,
        });

        // Audit event
        await tx.insert(stockEvents).values({
          partId: bomLine.partId,
          binId,
          actorId,
          eventType: "reserve",
          onHandDelta: 0,
          reservedDelta: alloc.quantity,
          reason: `Reserved for project BOM line ${bomLineId}`,
          projectId: bomLine.projectId,
        });
      }

      return true;
    });
  }

  async consumeReservation(reservationId: string, quantity: number, actorId?: string) {
    if (quantity <= 0) throw new Error("Consumed quantity must be positive");

    return await this.ctx.db.transaction(async (tx: any) => {
      const [res] = await tx.select().from(reservations).where(eq(reservations.id, reservationId)).for("update");
      if (!res) throw new Error("Reservation not found");

      const remainingActive = res.quantityReserved - res.quantityConsumed - res.quantityReleased;
      if (quantity > remainingActive) {
        throw new Error(`Cannot consume ${quantity}; active reservation is only ${remainingActive}`);
      }

      const [bal] = await tx.select().from(stockBalances)
        .where(and(eq(stockBalances.partId, res.partId), eq(stockBalances.binId, res.binId)))
        .for("update");

      if (!bal) throw new Error("Balance row missing");

      // Lower both onHand and reserved by amount consumed
      await tx.update(stockBalances)
        .set({
          onHand: bal.onHand - quantity,
          reserved: bal.reserved - quantity,
          updatedAt: new Date()
        })
        .where(eq(stockBalances.id, bal.id));

      await tx.update(reservations)
        .set({ quantityConsumed: res.quantityConsumed + quantity })
        .where(eq(reservations.id, res.id));

      const [bomLine] = await tx.select().from(bomLines).where(eq(bomLines.id, res.bomLineId));

      await tx.insert(stockEvents).values({
        partId: res.partId,
        binId: res.binId,
        actorId,
        eventType: "consume",
        onHandDelta: -quantity,
        reservedDelta: -quantity,
        reason: `Consumed for project`,
        projectId: bomLine?.projectId,
      });

      return true;
    });
  }

  async releaseReservation(reservationId: string, quantity: number, actorId?: string) {
    if (quantity <= 0) throw new Error("Released quantity must be positive");

    return await this.ctx.db.transaction(async (tx: any) => {
      const [res] = await tx.select().from(reservations).where(eq(reservations.id, reservationId)).for("update");
      if (!res) throw new Error("Reservation not found");

      const remainingActive = res.quantityReserved - res.quantityConsumed - res.quantityReleased;
      if (quantity > remainingActive) {
        throw new Error(`Cannot release ${quantity}; active reservation is only ${remainingActive}`);
      }

      const [bal] = await tx.select().from(stockBalances)
        .where(and(eq(stockBalances.partId, res.partId), eq(stockBalances.binId, res.binId)))
        .for("update");

      // Lower reserved without changing onHand
      await tx.update(stockBalances)
        .set({ reserved: bal.reserved - quantity, updatedAt: new Date() })
        .where(eq(stockBalances.id, bal.id));

      await tx.update(reservations)
        .set({ quantityReleased: res.quantityReleased + quantity })
        .where(eq(reservations.id, res.id));

      const [bomLine] = await tx.select().from(bomLines).where(eq(bomLines.id, res.bomLineId));

      await tx.insert(stockEvents).values({
        partId: res.partId,
        binId: res.binId,
        actorId,
        eventType: "release",
        onHandDelta: 0,
        reservedDelta: -quantity,
        reason: `Released from reservation`,
        projectId: bomLine?.projectId,
      });

      return true;
    });
  }
}
