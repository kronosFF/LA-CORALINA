import { useContext, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { AuthContext } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useDayAssignments } from "../../hooks/useDayAssignments";
import { useDayOrders } from "../../hooks/useDayOrders";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./Recuento.css";

// "YYYY-MM-DD" en hora local
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
};

const formatDateKey = (key) => {
  if (!key) return "";
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
};

const formatHour = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const emptyRow = (productId, name) => ({
  productId,
  name,
  asignado: 0,
  devuelto: 0,
  pedido: 0, // todos los pedidos no cancelados
  entregado: 0, // solo entregados
});

// Valores derivados (misma fórmula que usa el Tablero)
const withDerived = (r) => ({
  ...r,
  disponible: r.asignado - r.devuelto - r.pedido,
  enPoder: r.asignado - r.devuelto - r.entregado,
});

const sumRows = (rows) =>
  rows.reduce(
    (acc, r) => ({
      asignado: acc.asignado + r.asignado,
      devuelto: acc.devuelto + r.devuelto,
      pedido: acc.pedido + r.pedido,
      entregado: acc.entregado + r.entregado,
      disponible: acc.disponible + r.disponible,
      enPoder: acc.enPoder + r.enPoder,
    }),
    { asignado: 0, devuelto: 0, pedido: 0, entregado: 0, disponible: 0, enPoder: 0 },
  );

export default function Recuento() {
  const { user, users } = useContext(AuthContext);
  const { addToast } = useToast();

  const [dateKey, setDateKey] = useState(todayKey());
  const [view, setView] = useState("vendedor"); // vendedor | producto | movimientos
  const [filterSeller, setFilterSeller] = useState("");

  const allowed = user?.role === "gerencia" || user?.role === "planta";

  const { dayAssignments, loadingAssignments } = useDayAssignments(
    dateKey,
    allowed,
  );
  const { dayOrders, loadingDayOrders } = useDayOrders(dateKey, allowed);

  const sellers = (users || []).filter((u) => u.role === "vendedor");
  const loading = loadingAssignments || loadingDayOrders;

  // ==========================================
  // Cálculo: vendedor -> producto -> cantidades
  // ==========================================
  const bySeller = useMemo(() => {
    const map = new Map();

    const getSeller = (id, name) => {
      if (!map.has(id)) {
        const fromUsers = sellers.find((s) => s.id === id)?.name;
        map.set(id, {
          sellerId: id,
          sellerName: name || fromUsers || "—",
          products: new Map(),
        });
      }
      return map.get(id);
    };

    const getProduct = (seller, productId, name) => {
      if (!seller.products.has(productId)) {
        seller.products.set(productId, emptyRow(productId, name));
      }
      return seller.products.get(productId);
    };

    dayAssignments.forEach((m) => {
      if (!m.tableroSellerId) return;
      const seller = getSeller(m.tableroSellerId, m.tableroSellerName);
      const row = getProduct(seller, m.productId, m.productName);
      const qty = Number(m.quantity) || 0;
      if (m.movementType === "SALIDA_TABLERO") row.asignado += qty;
      else row.devuelto += qty;
    });

    dayOrders.forEach((o) => {
      if (!o.sellerId || o.status === "cancelado") return;
      const seller = getSeller(o.sellerId, o.sellerName);
      (o.items || []).forEach((item) => {
        const row = getProduct(seller, item.id, item.name);
        const qty = Number(item.qty) || 0;
        row.pedido += qty;
        if (o.status === "entregado") row.entregado += qty;
      });
    });

    return Array.from(map.values())
      .map((s) => {
        const rows = Array.from(s.products.values())
          .map(withDerived)
          .sort((a, b) => a.name.localeCompare(b.name));
        return { ...s, rows, totals: sumRows(rows) };
      })
      .sort((a, b) => a.sellerName.localeCompare(b.sellerName));
  }, [dayAssignments, dayOrders, sellers]);

  const visibleSellers = filterSeller
    ? bySeller.filter((s) => s.sellerId === filterSeller)
    : bySeller;

  // ==========================================
  // Vista por producto (suma de todos los vendedores)
  // ==========================================
  const byProduct = useMemo(() => {
    const map = new Map();
    visibleSellers.forEach((s) => {
      s.rows.forEach((r) => {
        if (!map.has(r.productId)) {
          map.set(r.productId, { productId: r.productId, name: r.name, sellers: [] });
        }
        map.get(r.productId).sellers.push({
          sellerId: s.sellerId,
          sellerName: s.sellerName,
          ...r,
        });
      });
    });
    return Array.from(map.values())
      .map((p) => ({ ...p, totals: sumRows(p.sellers) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [visibleSellers]);

  const grandTotals = useMemo(
    () => sumRows(visibleSellers.flatMap((s) => s.rows)),
    [visibleSellers],
  );

  const movements = useMemo(
    () =>
      dayAssignments.filter(
        (m) => !filterSeller || m.tableroSellerId === filterSeller,
      ),
    [dayAssignments, filterSeller],
  );

  // ==========================================
  // Exportar a Excel (una fila por vendedor + producto)
  // ==========================================
  const handleExport = () => {
    const data = visibleSellers.flatMap((s) =>
      s.rows.map((r) => ({
        Fecha: formatDateKey(dateKey),
        Vendedor: s.sellerName,
        Producto: r.name,
        Asignado: r.asignado,
        Devuelto: r.devuelto,
        Pedido: r.pedido,
        Entregado: r.entregado,
        Disponible: r.disponible,
        "En poder": r.enPoder,
      })),
    );
    if (data.length === 0) {
      addToast("No hay datos para exportar en este día", "error");
      return;
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Recuento");
    XLSX.writeFile(wb, `Recuento_${dateKey}.xlsx`);
    addToast("✅ Excel exportado", "success");
  };

  if (!allowed) {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  const hasData = bySeller.length > 0 || dayAssignments.length > 0;

  return (
    <div className="rc-page">
      <h1>📦 Recuento por producto</h1>

      <div className="sticky-panel">
        <div className="rc-filters">
          <div className="rc-field">
            <label>Día</label>
            <input
              type="date"
              value={dateKey}
              max={todayKey()}
              onChange={(e) => e.target.value && setDateKey(e.target.value)}
              className="rc-input"
            />
          </div>
          <div className="rc-field">
            <label>Vendedor</label>
            <select
              value={filterSeller}
              onChange={(e) => setFilterSeller(e.target.value)}
              className="rc-input"
            >
              <option value="">Todos</option>
              {sellers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <button className="rc-btn-export" onClick={handleExport}>
            <Icons.Upload size={16} /> Exportar Excel
          </button>
        </div>

        <div className="rc-tabs">
          {[
            ["vendedor", "Por vendedor"],
            ["producto", "Por producto"],
            ["movimientos", `Movimientos (${movements.length})`],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`rc-tab ${view === key ? "active" : ""}`}
              onClick={() => setView(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Totales del día */}
      <div className="rc-totals">
        <Stat label="Asignado" value={grandTotals.asignado} />
        <Stat label="Devuelto" value={grandTotals.devuelto} />
        <Stat label="Pedido" value={grandTotals.pedido} />
        <Stat label="Entregado" value={grandTotals.entregado} />
        <Stat label="En poder" value={grandTotals.enPoder} strong />
      </div>

      {loading && <p className="rc-loading">Cargando {formatDateKey(dateKey)}...</p>}

      {!loading && !hasData && (
        <EmptyState
          icon={<Icons.Package size={32} />}
          title="Sin movimientos"
          description={`No hay asignaciones ni pedidos el ${formatDateKey(dateKey)}.`}
        />
      )}

      {/* ========== POR VENDEDOR ========== */}
      {!loading && view === "vendedor" &&
        visibleSellers.map((s) => (
          <div key={s.sellerId} className="rc-card">
            <div className="rc-card-title">
              <strong>{s.sellerName}</strong>
              <span>{s.totals.enPoder} en poder</span>
            </div>
            <ProductTable rows={s.rows} totals={s.totals} />
          </div>
        ))}

      {/* ========== POR PRODUCTO ========== */}
      {!loading && view === "producto" &&
        byProduct.map((p) => (
          <div key={p.productId} className="rc-card">
            <div className="rc-card-title">
              <strong>{p.name}</strong>
              <span>
                {p.totals.asignado} asignados · {p.totals.enPoder} en poder
              </span>
            </div>
            <ProductTable
              rows={p.sellers}
              totals={p.totals}
              firstColumn="Vendedor"
              getLabel={(r) => r.sellerName}
              getKey={(r) => r.sellerId}
            />
          </div>
        ))}

      {/* ========== MOVIMIENTOS ========== */}
      {!loading && view === "movimientos" && movements.length > 0 && (
        <div className="rc-card">
          <div className="rc-table-wrap">
            <table className="rc-table">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Vendedor</th>
                  <th>Producto</th>
                  <th>Movimiento</th>
                  <th className="num">Cantidad</th>
                  <th>Registrado por</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => {
                  const isOut = m.movementType === "SALIDA_TABLERO";
                  return (
                    <tr key={m.id}>
                      <td>{formatHour(m.time)}</td>
                      <td>{m.tableroSellerName || "—"}</td>
                      <td>{m.productName}</td>
                      <td>
                        <span className={`rc-pill ${isOut ? "out" : "in"}`}>
                          {isOut ? "Asignación" : "Devolución"}
                        </span>
                      </td>
                      <td className="num">
                        {isOut ? "+" : "−"}
                        {m.quantity}
                      </td>
                      <td>{m.userName || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && view === "movimientos" && movements.length === 0 && hasData && (
        <EmptyState
          icon={<Icons.Clock size={32} />}
          title="Sin asignaciones ni devoluciones"
          description="Ese día solo hay pedidos, no movimientos de tablero."
        />
      )}
    </div>
  );
}

function Stat({ label, value, strong }) {
  return (
    <div className={`rc-stat ${strong ? "strong" : ""}`}>
      <span className="rc-stat-value">{value}</span>
      <span className="rc-stat-label">{label}</span>
    </div>
  );
}

function ProductTable({
  rows,
  totals,
  firstColumn = "Producto",
  getLabel = (r) => r.name,
  getKey = (r) => r.productId,
}) {
  return (
    <div className="rc-table-wrap">
      <table className="rc-table">
        <thead>
          <tr>
            <th>{firstColumn}</th>
            <th className="num">Asignado</th>
            <th className="num">Devuelto</th>
            <th className="num">Pedido</th>
            <th className="num">Entregado</th>
            <th className="num">Disponible</th>
            <th className="num">En poder</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={getKey(r)}>
              <td>{getLabel(r)}</td>
              <td className="num">{r.asignado}</td>
              <td className="num">{r.devuelto}</td>
              <td className="num">{r.pedido}</td>
              <td className="num rc-ok">{r.entregado}</td>
              <td className={`num ${r.disponible < 0 ? "rc-bad" : ""}`}>
                {r.disponible}
              </td>
              <td className="num">{r.enPoder}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="num">{totals.asignado}</td>
            <td className="num">{totals.devuelto}</td>
            <td className="num">{totals.pedido}</td>
            <td className="num">{totals.entregado}</td>
            <td className="num">{totals.disponible}</td>
            <td className="num">{totals.enPoder}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
