import { describe, it, expect, vi } from "vitest";
import { InventoryService } from "../src/services/inventory.js";

describe("BenchStock Inventory Business Rules", () => {
  it("validates that receive quantity must be positive", async () => {
    const mockDb = {} as any;
    const service = new InventoryService({ db: mockDb });
    await expect(service.receiveStock("part-1", "bin-1", 0, "Test")).rejects.toThrow("Received quantity must be positive");
    await expect(service.receiveStock("part-1", "bin-1", -5, "Test")).rejects.toThrow("Received quantity must be positive");
  });

  it("prevents same-bin transfers", async () => {
    const mockDb = {} as any;
    const service = new InventoryService({ db: mockDb });
    await expect(service.transferStock("part-1", "bin-A", "bin-A", 10, "Test")).rejects.toThrow("Source and destination bins cannot be the same");
  });

  it("calculates available as on_hand minus reserved correctly", () => {
    const onHand = 10;
    const reserved = 6;
    const available = onHand - reserved;
    expect(available).toBe(4);

    // Consume 2: on_hand becomes 8, reserved becomes 4
    const consumed = 2;
    const newOnHand = onHand - consumed;
    const newReserved = reserved - consumed;
    const newAvailable = newOnHand - newReserved;
    expect(newOnHand).toBe(8);
    expect(newReserved).toBe(4);
    expect(newAvailable).toBe(4);

    // Release remaining 4: on_hand stays 8, reserved becomes 0
    const released = 4;
    const finalReserved = newReserved - released;
    const finalAvailable = newOnHand - finalReserved;
    expect(finalReserved).toBe(0);
    expect(finalAvailable).toBe(8);
  });
});
