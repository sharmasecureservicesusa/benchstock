import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Boxes, PackageCheck, ClipboardList, History, ArrowRightLeft, Plus, CheckCircle, AlertTriangle } from "lucide-react";

export function App() {
  const [tab, setTab] = useState<"inventory" | "projects" | "history">("inventory");
  const [selectedPart, setSelectedPart] = useState<any>(null);
  const [receiveModal, setReceiveModal] = useState<boolean>(false);
  const [transferModal, setTransferModal] = useState<boolean>(false);
  const [receiveQty, setReceiveQty] = useState<number>(10);
  const [receiveBin, setReceiveBin] = useState<string>("");
  const [transferQty, setTransferQty] = useState<number>(5);
  const [transferDestBin, setTransferDestBin] = useState<string>("");

  const queryClient = useQueryClient();

  const { data: parts = [] } = useQuery({
    queryKey: ["parts"],
    queryFn: async () => {
      const res = await fetch("/api/parts");
      return res.json();
    }
  });

  const { data: bins = [] } = useQuery({
    queryKey: ["bins"],
    queryFn: async () => {
      const res = await fetch("/api/bins");
      return res.json();
    }
  });

  const { data: projects = [] } = useQuery({
    queryKey: ["projects"],
    queryFn: async () => {
      const res = await fetch("/api/projects");
      return res.json();
    }
  });

  const { data: history = [] } = useQuery({
    queryKey: ["history"],
    queryFn: async () => {
      const res = await fetch("/api/history");
      return res.json();
    }
  });

  const receiveMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await fetch("/api/inventory/receive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["parts"] });
      queryClient.invalidateQueries({ queryKey: ["history"] });
      setReceiveModal(false);
    }
  });

  return (
    <div>
      <nav className="nav">
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <Boxes color="#38bdf8" size={24} />
          <h1 style={{ fontSize: "1.25rem", fontWeight: 700 }}>BenchStock</h1>
        </div>
        <div className="nav-links">
          <span className={`nav-link ${tab === "inventory" ? "active" : ""}`} onClick={() => setTab("inventory")}>Inventory</span>
          <span className={`nav-link ${tab === "projects" ? "active" : ""}`} onClick={() => setTab("projects")}>Projects & BOM</span>
          <span className={`nav-link ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>Stock History</span>
        </div>
      </nav>

      <main className="container">
        {tab === "inventory" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
              <h2>Workshop Parts Inventory</h2>
              <button className="btn" onClick={() => {
                if (parts.length > 0 && bins.length > 0) {
                  setSelectedPart(parts[0]);
                  setReceiveBin(bins[0]?.id || "");
                  setReceiveModal(true);
                }
              }}>
                <Plus size={16} /> Receive Stock
              </button>
            </div>

            <div className="card">
              <table className="table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Name / Spec</th>
                    <th>Category</th>
                    <th>On Hand</th>
                    <th>Reserved</th>
                    <th>Available</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {parts.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                        No parts in catalog. Receive stock to initialize inventory.
                      </td>
                    </tr>
                  ) : (
                    parts.map((part: any) => (
                      <tr key={part.id}>
                        <td className="mono" style={{ color: "var(--accent)" }}>{part.sku}</td>
                        <td>
                          <strong>{part.name}</strong>
                          {part.value && <span style={{ color: "var(--text-muted)", marginLeft: "0.5rem" }}>({part.value})</span>}
                        </td>
                        <td><span className="badge badge-info">{part.category}</span></td>
                        <td><strong>{part.onHand}</strong></td>
                        <td>{part.reserved > 0 ? <span className="badge badge-warning">{part.reserved}</span> : "0"}</td>
                        <td>
                          <span className={part.available > 0 ? "badge badge-success" : "badge badge-danger"}>
                            {part.available}
                          </span>
                        </td>
                        <td>
                          <button className="btn btn-secondary" style={{ padding: "0.25rem 0.5rem", fontSize: "0.8rem" }} onClick={() => {
                            setSelectedPart(part);
                            setReceiveBin(bins[0]?.id || "");
                            setReceiveModal(true);
                          }}>
                            Receive
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "projects" && (
          <div>
            <h2 style={{ marginBottom: "1.5rem" }}>Active Projects & BOM Reservations</h2>
            <div className="card">
              {projects.length === 0 ? (
                <div style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                  No projects currently created.
                </div>
              ) : (
                projects.map((p: any) => (
                  <div key={p.id} style={{ borderBottom: "1px solid var(--border)", paddingBottom: "1rem", marginBottom: "1rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <h3>{p.name}</h3>
                      <span className="badge badge-success">{p.status}</span>
                    </div>
                    <p style={{ color: "var(--text-secondary)", fontSize: "0.9rem", marginTop: "0.25rem" }}>{p.description || "No description"}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "history" && (
          <div>
            <h2 style={{ marginBottom: "1.5rem" }}>Append-Only Stock Event Audit Trail</h2>
            <div className="card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Event Type</th>
                    <th>On-Hand Delta</th>
                    <th>Reserved Delta</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {history.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: "center", padding: "2rem", color: "var(--text-muted)" }}>
                        No stock events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    history.map((e: any) => (
                      <tr key={e.id}>
                        <td className="mono" style={{ fontSize: "0.8rem" }}>{new Date(e.createdAt).toLocaleString()}</td>
                        <td>
                          <span className={`badge ${e.eventType === 'receive' ? 'badge-success' : e.eventType === 'consume' ? 'badge-info' : 'badge-warning'}`}>
                            {e.eventType}
                          </span>
                        </td>
                        <td className="mono" style={{ color: e.onHandDelta > 0 ? "var(--success)" : e.onHandDelta < 0 ? "var(--danger)" : "inherit" }}>
                          {e.onHandDelta > 0 ? `+${e.onHandDelta}` : e.onHandDelta}
                        </td>
                        <td className="mono">
                          {e.reservedDelta > 0 ? `+${e.reservedDelta}` : e.reservedDelta}
                        </td>
                        <td>{e.reason}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {receiveModal && selectedPart && (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}>
            <div className="card" style={{ width: "100%", maxWidth: "450px" }}>
              <h3 style={{ marginBottom: "1rem" }}>Receive Stock: {selectedPart.name}</h3>
              <div style={{ marginBottom: "1rem" }}>
                <label style={{ display: "block", fontSize: "0.85rem", color: "var(--text-secondary)", marginBottom: "0.25rem" }}>Select Bin</label>
                <select className="input" value={receiveBin} onChange={(e) => setReceiveBin(e.target.value)}>
                  {bins.map((b: any) => (
                    <option key={b.id} value={b.id}>{b.locationCode} - {b.description || "Bin"}</option>
                  ))}
                </select>
              </div>
              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{ display: "block", fontSize: "0.85rem", color: "var(--text-secondary)", marginBottom: "0.25rem" }}>Quantity</label>
                <input type="number" className="input" min="1" value={receiveQty} onChange={(e) => setReceiveQty(Number(e.target.value))} />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.75rem" }}>
                <button className="btn btn-secondary" onClick={() => setReceiveModal(false)}>Cancel</button>
                <button className="btn" onClick={() => {
                  receiveMutation.mutate({
                    partId: selectedPart.id,
                    binId: receiveBin,
                    quantity: receiveQty,
                    reason: "Physical inventory receipt"
                  });
                }}>
                  Confirm Receipt
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
