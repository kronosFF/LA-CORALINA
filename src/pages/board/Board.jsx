import { useContext, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { AssignmentContext } from "../../context/AssignmentContext";
import { ProductContext } from "../../context/ProductContext";
import { AuthContext } from "../../context/AuthContext";
import { OrderContext } from "../../context/OrderContext";
import { CashClosingContext } from "../../context/CashClosingContext";
import { useToast } from "../../context/ToastContext";
import { useDayOrders } from "../../hooks/useDayOrders";
import { useDayAssignments } from "../../hooks/useDayAssignments";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./Board.css";

const isOrderPaymentComplete = (order) => {
  const total = order.total || 0;
  const paid = order.totalPaid || 0;
  const status = order.paymentStatus;
  if (status === "pagado") return true;
  if (status === "credito" && order.creditType) return true;
  if (status === "pendiente" && paid >= total) return true;
  return false;
};

const PAYMENT_METHODS = [
  { value: "efectivo", label: "Efectivo" },
  { value: "nequi", label: "Nequi" },
  { value: "llave", label: "Llave" },
  { value: "transferencia", label: "Transferencia" },
  { value: "otros", label: "Otros" },
];

const STATUS_LABELS = {
  preparacion: "🔵 En preparación",
  reparto: "🟠 En reparto",
};

const getClientName = (order) =>
  order.clientData?.businessName
    ? `${order.clientData.name} (${order.clientData.businessName})`
    : order.clientData?.name || order.client || "—";

const getOrderTime = (order) => {
  const d = order.createdAt?.toDate
    ? order.createdAt.toDate()
    : new Date(order.createdAt);
  return isNaN(d.getTime()) ? "" : d.toLocaleString();
};

const formatDateKey = (dateKey) => {
  if (!dateKey) return "";
  const [y, m, d] = dateKey.split("-");
  return `${d}/${m}/${y}`;
};

const formatHour = (time) =>
  new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

const linkButtonStyle = {
  padding: "8px 14px",
  background: "#2563eb",
  color: "#fff",
  border: "none",
  borderRadius: "8px",
  fontWeight: 700,
  fontSize: "12px",
  cursor: "pointer",
  fontFamily: "inherit",
  whiteSpace: "nowrap",
};

// Agrupa los movimientos de un vendedor: los registros del mismo tipo, mismo
// usuario y a menos de 20 segundos entre sí se consideran UNA sola asignación.
const buildAssignmentGroups = (movements, sellerId) => {
  const list = movements
    .filter((m) => m.tableroSellerId === sellerId)
    .sort((a, b) => a.time - b.time);

  const groups = [];
  list.forEach((m) => {
    const last = groups[groups.length - 1];
    if (
      last &&
      last.kind === m.movementType &&
      last.userName === m.userName &&
      m.time - last.endTime <= 20000
    ) {
      last.items.push(m);
      last.endTime = m.time;
    } else {
      groups.push({
        kind: m.movementType,
        userName: m.userName,
        startTime: m.time,
        endTime: m.time,
        items: [m],
      });
    }
  });
  return groups;
};

export default function Board() {
  const { user, users } = useContext(AuthContext);
  const { products, reduceStockForBoard, returnStockFromBoard } =
    useContext(ProductContext);
  const {
    dailyLoads,
    loading,
    activeDate,
    changeActiveDate,
    addItemsToDailyLoad,
    closeDailyLoad,
    getGlobalDailySummary,
    getDailySummaryCounts,
    getTodayKey,
  } = useContext(AssignmentContext);
  const { registerPayment, convertOrderToCredit } = useContext(OrderContext);
  const { computeClosingPreview, createClosingFromBoard } =
    useContext(CashClosingContext);
  const { addToast } = useToast();

  // Pedidos del día seleccionado, en tiempo real y sin el límite de 30
  const { dayOrders } = useDayOrders(activeDate);

  // Historial de asignaciones/devoluciones del día seleccionado
  const { dayAssignments, loadingAssignments } = useDayAssignments(activeDate);

  const isVendedor = user?.role === "vendedor";
  const isGerencia = user?.role === "gerencia";
  const isPlanta = user?.role === "planta";

  const sellers = users.filter(
    (u) => u.role === "vendedor" && u.active !== false,
  );

  if (isVendedor) {
    return (
      <SellerBoardView
        user={user}
        activeDate={activeDate}
        changeActiveDate={changeActiveDate}
        orders={dayOrders}
        assignments={dayAssignments}
        loadingAssignments={loadingAssignments}
      />
    );
  }

  if (isGerencia || isPlanta) {
    return (
      <ManagerBoardView
        user={user}
        sellers={sellers}
        products={products}
        dailyLoads={dailyLoads}
        orders={dayOrders}
        assignments={dayAssignments}
        loadingAssignments={loadingAssignments}
        loading={loading}
        activeDate={activeDate}
        changeActiveDate={changeActiveDate}
        addItemsToDailyLoad={addItemsToDailyLoad}
        closeDailyLoad={closeDailyLoad}
        getGlobalDailySummary={getGlobalDailySummary}
        getDailySummaryCounts={getDailySummaryCounts}
        getTodayKey={getTodayKey}
        reduceStockForBoard={reduceStockForBoard}
        returnStockFromBoard={returnStockFromBoard}
        computeClosingPreview={computeClosingPreview}
        createClosingFromBoard={createClosingFromBoard}
        registerPayment={registerPayment}
        convertOrderToCredit={convertOrderToCredit}
        addToast={addToast}
      />
    );
  }

  return (
    <div className="board-no-access">
      <p>No tienes acceso a esta sección</p>
    </div>
  );
}

// ==========================================
// HISTORIAL DE ASIGNACIONES (reutilizable)
// ==========================================
function AssignmentHistory({ movements, sellerId, loading }) {
  const groups = buildAssignmentGroups(movements, sellerId);

  if (loading) {
    return <p className="board-loading">Cargando historial...</p>;
  }

  if (groups.length === 0) {
    return (
      <EmptyState
        icon={<Icons.Package size={32} />}
        title="Sin asignaciones"
        description="No hay asignaciones registradas para este vendedor en la fecha seleccionada."
      />
    );
  }

  // Resumen del día por producto
  const summary = {};
  groups.forEach((g) => {
    g.items.forEach((m) => {
      const key = m.productId || m.productName;
      if (!summary[key]) {
        summary[key] = { name: m.productName, assigned: 0, returned: 0 };
      }
      const qty = Number(m.quantity) || 0;
      if (g.kind === "SALIDA_TABLERO") summary[key].assigned += qty;
      else summary[key].returned += qty;
    });
  });
  const summaryList = Object.values(summary).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  let assignmentNumber = 0;

  return (
    <>
      <div
        style={{
          padding: "14px",
          background: "#eff6ff",
          border: "1px solid #bfdbfe",
          borderRadius: "12px",
          marginBottom: "14px",
        }}
      >
        <div
          style={{
            fontSize: "12px",
            fontWeight: 800,
            color: "#1e40af",
            textTransform: "uppercase",
            letterSpacing: "0.5px",
            marginBottom: "8px",
          }}
        >
          Resumen del día
        </div>
        {summaryList.map((s) => (
          <div
            key={s.name}
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: "8px",
              flexWrap: "wrap",
              fontSize: "13px",
              padding: "3px 0",
            }}
          >
            <span style={{ fontWeight: 600 }}>{s.name}</span>
            <span style={{ color: "#475569" }}>
              Asignado: <strong>{s.assigned}</strong>
              {s.returned > 0 && (
                <>
                  {" "}
                  • Devuelto: <strong>{s.returned}</strong> • Neto:{" "}
                  <strong>{s.assigned - s.returned}</strong>
                </>
              )}
            </span>
          </div>
        ))}
      </div>

      {groups.map((g, idx) => {
        const isAssignment = g.kind === "SALIDA_TABLERO";
        if (isAssignment) assignmentNumber += 1;

        return (
          <div
            key={idx}
            style={{
              padding: "14px",
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderLeft: `5px solid ${isAssignment ? "#16a34a" : "#f59e0b"}`,
              borderRadius: "12px",
              marginBottom: "10px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "6px",
                marginBottom: "8px",
              }}
            >
              <strong>
                {isAssignment
                  ? `📦 Asignación #${assignmentNumber}`
                  : "↩️ Devolución al cerrar jornada"}
              </strong>
              <span style={{ fontSize: "12px", color: "#64748b" }}>
                🕐 {formatHour(g.startTime)} • 👤 {g.userName || "—"}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {g.items.map((m) => (
                <span key={m.id} className="board-load-tag">
                  {m.productName} × {m.quantity}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

function AssignmentHistoryModal({
  sellerName,
  sellerId,
  dateKey,
  movements,
  loading,
  onClose,
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: "700px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="modal-title">
          📜 Asignaciones de {sellerName} — {formatDateKey(dateKey)}
        </h3>

        <AssignmentHistory
          movements={movements}
          sellerId={sellerId}
          loading={loading}
        />

        <div className="modal-buttons">
          <button onClick={onClose} className="btn-cancel">
            Cerrar ventana
          </button>
        </div>
      </div>
    </div>
  );
}

function SellerBoardView({
  user,
  activeDate,
  changeActiveDate,
  orders,
  assignments,
  loadingAssignments,
}) {
  const navigate = useNavigate();
  const { getDailySummaryBySeller, getLoadsBySeller, getTodayKey } =
    useContext(AssignmentContext);
  const summary = getDailySummaryBySeller(user.id, orders, activeDate);
  const loadsOfDay = getLoadsBySeller(user.id, activeDate);
  const openLoads = loadsOfDay.filter((l) => l.status === "abierta");

  const totalSoldValue = summary.reduce(
    (acc, p) => acc + p.sold * (p.price || 0),
    0,
  );

  return (
    <div className="board-page">
      <h1>📋 Mi Tablero</h1>
      <div className="board-filters">
        <label className="board-filter-label">📅 Fecha:</label>
        <input
          type="date"
          value={activeDate}
          max={getTodayKey()}
          onChange={(e) => changeActiveDate(e.target.value)}
          className="board-date-input"
        />
      </div>

      {openLoads.length > 0 && (
        <div className="board-alert-open">
          <Icons.Warning size={18} />
          <span style={{ flex: 1 }}>
            Tienes una carga pendiente de cerrar. La jornada se cierra cuando
            planta/gerencia registre tus devoluciones.
          </span>
          <button
            type="button"
            style={linkButtonStyle}
            onClick={() => navigate("/pedidos")}
          >
            Ver mis pedidos →
          </button>
        </div>
      )}

      <div className="board-summary-card">
        <h3>📊 Resumen del día</h3>
        <div className="board-summary-stats">
          <div className="board-summary-item">
            <span className="board-summary-label">Productos asignados:</span>
            <span className="board-summary-value">{summary.length}</span>
          </div>
          <div className="board-summary-item">
            <span className="board-summary-label">Valor vendido:</span>
            <span className="board-summary-value">
              ${totalSoldValue.toLocaleString()}
            </span>
          </div>
          <div className="board-summary-item">
            <span className="board-summary-label">Carga del día:</span>
            <span className="board-summary-value">
              {loadsOfDay.length > 0
                ? loadsOfDay[0].status === "abierta"
                  ? "🟢 Abierta"
                  : "🔒 Cerrada"
                : "Sin carga"}
            </span>
          </div>
        </div>
      </div>

      {summary.length === 0 ? (
        <EmptyState
          icon={<Icons.Package size={32} />}
          title="Sin productos asignados"
          description="No tienes productos asignados para esta fecha."
        />
      ) : (
        <div className="board-table-card">
          <h3>🛒 Productos del día</h3>
          <table className="board-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Asignado</th>
                <th>Pedido</th>
                <th>Entregado</th>
                <th>Disponible</th>
                <th>Valor vendido</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((p) => {
                const disponible = p.assigned - p.returned - p.committed;
                return (
                  <tr key={p.productId}>
                    <td>{p.name}</td>
                    <td>{p.assigned}</td>
                    <td>{p.committed}</td>
                    <td className="board-sold">{p.sold}</td>
                    <td>{disponible}</td>
                    <td className="board-value">
                      ${(p.sold * (p.price || 0)).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="board-history-card">
        <h3>📜 Mis asignaciones del día</h3>
        <AssignmentHistory
          movements={assignments}
          sellerId={user.id}
          loading={loadingAssignments}
        />
      </div>
    </div>
  );
}

function ManagerBoardView({
  user,
  sellers,
  products,
  dailyLoads,
  orders,
  assignments,
  loadingAssignments,
  loading,
  activeDate,
  changeActiveDate,
  addItemsToDailyLoad,
  closeDailyLoad,
  getGlobalDailySummary,
  getDailySummaryCounts,
  getTodayKey,
  reduceStockForBoard,
  returnStockFromBoard,
  computeClosingPreview,
  createClosingFromBoard,
  registerPayment,
  convertOrderToCredit,
  addToast,
}) {
  const navigate = useNavigate();

  const [showAddModal, setShowAddModal] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closingSeller, setClosingSeller] = useState(null);
  const [closingLoad, setClosingLoad] = useState(null);
  const [sellerOrdersSnapshot, setSellerOrdersSnapshot] = useState([]);

  // Ventanas de alertas e historial: guardan { sellerId, sellerName }
  const [pendingPaySeller, setPendingPaySeller] = useState(null);
  const [blockingSeller, setBlockingSeller] = useState(null);
  const [historySeller, setHistorySeller] = useState(null);

  const [newSellerId, setNewSellerId] = useState("");
  const [newItems, setNewItems] = useState([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedQty, setSelectedQty] = useState(1);

  const [returnedQtys, setReturnedQtys] = useState({});

  const [addingLoad, setAddingLoad] = useState(false);
  const [closingLoadBusy, setClosingLoadBusy] = useState(false);

  const addingLoadLock = useRef(false);
  const closingLoadLock = useRef(false);

  const globalSummary = getGlobalDailySummary(orders, activeDate);
  const summaryCounts = getDailySummaryCounts(orders, activeDate);
  const loadsOfDay = dailyLoads;

  const totalGlobalSoldValue = globalSummary.reduce(
    (acc, s) => acc + (s.totalSoldValue || 0),
    0,
  );

  // Lleva directo al pedido (Orders.jsx lee ?orden=ID)
  const goToOrder = (orderId) => {
    navigate(`/pedidos?orden=${orderId}`);
  };

  const handleAddItem = () => {
    if (!selectedProductId) {
      addToast("Selecciona un producto", "error");
      return;
    }
    if (!selectedQty || selectedQty <= 0) {
      addToast("Cantidad inválida", "error");
      return;
    }

    const product = products.find((p) => p.id === selectedProductId);
    if (!product) return;

    if (newItems.some((i) => i.productId === product.id)) {
      addToast("Ese producto ya está en la lista", "error");
      return;
    }

    if ((product.stock || 0) < selectedQty) {
      addToast(
        `Stock insuficiente de ${product.name}. Disponible: ${product.stock}`,
        "error",
      );
      return;
    }

    setNewItems([
      ...newItems,
      {
        productId: product.id,
        name: product.name,
        price: product.price,
        assignedQty: Number(selectedQty),
      },
    ]);
    setSelectedProductId("");
    setSelectedQty(1);
  };

  const handleRemoveItem = (productId) => {
    setNewItems(newItems.filter((i) => i.productId !== productId));
  };

  const handleAddLoad = async () => {
    if (addingLoadLock.current) return;

    if (!newSellerId) {
      addToast("Selecciona un vendedor", "error");
      return;
    }
    if (newItems.length === 0) {
      addToast("Agrega al menos un producto", "error");
      return;
    }

    const seller = sellers.find((s) => s.id === newSellerId);
    if (!seller) return;

    addingLoadLock.current = true;
    setAddingLoad(true);

    try {
      const stockResult = await reduceStockForBoard(
        newItems,
        seller,
        user,
        null,
      );

      if (!stockResult.ok) {
        addToast(`❌ ${stockResult.error}`, "error");
        return;
      }

      const loadResult = await addItemsToDailyLoad(seller, newItems);

      if (!loadResult) {
        addToast("⚠️ Stock descontado pero falló la asignación", "error");
        return;
      }

      if (loadResult.error) {
        addToast(`❌ ${loadResult.error}`, "error");
        return;
      }

      if (loadResult.blocked) {
        addToast(`⚠️ ${loadResult.error}`, "error");
        return;
      }

      addToast(`✅ Productos asignados a ${seller.name}`, "success");

      setNewSellerId("");
      setNewItems([]);
      setShowAddModal(false);
    } catch (error) {
      console.error("Error en handleAddLoad:", error);
      addToast(`❌ Error inesperado al asignar`, "error");
    } finally {
      addingLoadLock.current = false;
      setAddingLoad(false);
    }
  };

  const getBlockingOrders = (sellerId) =>
    orders.filter(
      (o) =>
        o.sellerId === sellerId &&
        (o.status === "preparacion" || o.status === "reparto"),
    );

  const getUnpaidDeliveredOrders = (sellerId) =>
    orders.filter(
      (o) =>
        o.sellerId === sellerId &&
        o.status === "entregado" &&
        !isOrderPaymentComplete(o),
    );

  const getSoldByProduct = (sellerId) => {
    const sellerOrders = orders.filter(
      (o) => o.sellerId === sellerId && o.status === "entregado",
    );
    const soldByProduct = {};
    sellerOrders.forEach((order) => {
      (order.items || []).forEach((item) => {
        if (!soldByProduct[item.id]) soldByProduct[item.id] = 0;
        soldByProduct[item.id] += item.qty || 0;
      });
    });
    return soldByProduct;
  };

  // Usa los MISMOS pedidos del día que muestran las tarjetas.
  // Si algo bloquea el cierre, abre la ventana para corregirlo.
  const handleOpenCloseModal = (seller) => {
    if (closingLoadLock.current) return;
    closingLoadLock.current = true;

    try {
      const sellerLoads = loadsOfDay.filter(
        (l) => l.sellerId === seller.sellerId,
      );
      const openLoad = sellerLoads.find((l) => l.status === "abierta");

      if (!openLoad) {
        addToast("Este vendedor no tiene carga abierta", "error");
        return;
      }

      const blocking = getBlockingOrders(seller.sellerId);
      if (blocking.length > 0) {
        addToast(
          `⚠️ ${seller.sellerName} tiene ${blocking.length} pedido(s) en preparación o reparto. Resuélvelos para cerrar.`,
          "error",
        );
        setBlockingSeller({
          sellerId: seller.sellerId,
          sellerName: seller.sellerName,
        });
        return;
      }

      const unpaid = getUnpaidDeliveredOrders(seller.sellerId);
      if (unpaid.length > 0) {
        addToast(
          `⚠️ ${seller.sellerName} tiene ${unpaid.length} pedido(s) sin pago completo. Resuélvelos para cerrar.`,
          "error",
        );
        setPendingPaySeller({
          sellerId: seller.sellerId,
          sellerName: seller.sellerName,
        });
        return;
      }

      const ordersForSeller = orders.filter(
        (o) => o.sellerId === seller.sellerId,
      );
      const deliveredOrders = ordersForSeller.filter(
        (o) => o.status === "entregado",
      );

      const soldByProduct = {};
      deliveredOrders.forEach((order) => {
        (order.items || []).forEach((item) => {
          if (!soldByProduct[item.id]) soldByProduct[item.id] = 0;
          soldByProduct[item.id] += item.qty || 0;
        });
      });

      const preReturned = {};
      openLoad.items.forEach((item) => {
        const assigned = item.assignedQty || 0;
        const sold = soldByProduct[item.productId] || 0;
        preReturned[item.productId] = Math.max(0, assigned - sold);
      });

      setSellerOrdersSnapshot(ordersForSeller);
      setClosingSeller(seller);
      setClosingLoad(openLoad);
      setReturnedQtys(preReturned);
      setShowCloseModal(true);
    } finally {
      closingLoadLock.current = false;
    }
  };

  const handleCloseLoad = async () => {
    if (closingLoadLock.current) return;
    if (!closingLoad) return;

    const deliveredOrders = sellerOrdersSnapshot.filter(
      (o) => o.status === "entregado",
    );
    const incompletePayments = deliveredOrders.filter(
      (o) => !isOrderPaymentComplete(o),
    );
    if (incompletePayments.length > 0) {
      addToast(
        `❌ No se puede cerrar. Hay ${incompletePayments.length} pedido(s) sin pago completo.`,
        "error",
      );
      return;
    }

    for (const item of closingLoad.items) {
      const r = returnedQtys[item.productId] || 0;
      if (r > item.assignedQty) {
        addToast(
          `${item.name}: no puedes devolver más de ${item.assignedQty}`,
          "error",
        );
        return;
      }
      if (r < 0) {
        addToast(`Cantidad negativa no permitida en ${item.name}`, "error");
        return;
      }
    }

    closingLoadLock.current = true;
    setClosingLoadBusy(true);

    try {
      const returnedItems = Object.entries(returnedQtys).map(
        ([productId, qty]) => ({
          productId,
          returnedQty: Number(qty) || 0,
        }),
      );

      const result = await closeDailyLoad(closingLoad.id, returnedItems, user);
      if (!result || result.error) {
        addToast(`❌ ${result?.error || "Error al cerrar"}`, "error");
        return;
      }

      const seller = {
        id: closingLoad.sellerId,
        name: closingLoad.sellerName,
      };
      const returnItems = closingLoad.items.map((item) => ({
        productId: item.productId,
        name: item.name,
        returnedQty: Number(returnedQtys[item.productId]) || 0,
      }));
      await returnStockFromBoard(returnItems, seller, user, closingLoad.id);

      const preview = computeClosingPreview(
        { id: seller.id, name: seller.name },
        sellerOrdersSnapshot,
        [result],
      );

      let closingCreated = false;
      if (preview && preview.ordersCount > 0) {
        const closingResult = await createClosingFromBoard(
          preview,
          seller,
          user,
          activeDate,
        );
        if (closingResult) {
          closingCreated = true;
        }
      }

      addToast(
        closingCreated
          ? `✅ Jornada cerrada y cuadre enviado a contabilidad`
          : `✅ Jornada cerrada (sin pedidos para cuadre)`,
        "success",
      );

      setShowCloseModal(false);
      setClosingSeller(null);
      setClosingLoad(null);
      setReturnedQtys({});
      setSellerOrdersSnapshot([]);
    } catch (error) {
      console.error("Error en handleCloseLoad:", error);
      addToast(`❌ Error al cerrar`, "error");
    } finally {
      closingLoadLock.current = false;
      setClosingLoadBusy(false);
    }
  };

  // Listas en vivo para las ventanas de alertas
  const pendingPayOrders = pendingPaySeller
    ? getUnpaidDeliveredOrders(pendingPaySeller.sellerId)
    : [];
  const blockingOrdersList = blockingSeller
    ? getBlockingOrders(blockingSeller.sellerId)
    : [];

  return (
    <div className="board-page">
      <h1>📋 Tablero de Distribución</h1>

      {/* 📌 PANEL FIJO: filtro de fecha + botón + resumen del día */}
      <div className="sticky-panel board-sticky-panel">
        <div className="board-filters">
          <label className="board-filter-label">📅 Fecha:</label>
          <input
            type="date"
            value={activeDate}
            max={getTodayKey()}
            onChange={(e) => changeActiveDate(e.target.value)}
            className="board-date-input"
          />
          <button
            onClick={() => setShowAddModal(true)}
            className="board-btn-primary"
          >
            <Icons.Plus size={16} /> Nueva asignación
          </button>
        </div>

        <div className="board-summary-card">
          <h3>📊 Resumen del día</h3>
          <div className="board-summary-stats">
            <div className="board-summary-item">
              <span className="board-summary-label">Vendedores activos:</span>
              <span className="board-summary-value">
                {summaryCounts.openCount}
              </span>
            </div>
            <div className="board-summary-item">
              <span className="board-summary-label">Cerrados:</span>
              <span className="board-summary-value">
                {summaryCounts.closedCount}
              </span>
            </div>
            <div className="board-summary-item">
              <span className="board-summary-label">Valor vendido:</span>
              <span className="board-summary-value">
                ${totalGlobalSoldValue.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      <h2 className="board-section-title">🛒 Resumen por vendedor</h2>
      {loading ? (
        <p className="board-loading">Cargando...</p>
      ) : globalSummary.length === 0 ? (
        <EmptyState
          icon={<Icons.Package size={32} />}
          title="Sin asignaciones para este día"
          description="Crea una nueva asignación para empezar."
        />
      ) : (
        globalSummary.map((seller) => (
          <SellerSummaryCard
            key={seller.sellerId}
            seller={seller}
            blockingCount={getBlockingOrders(seller.sellerId).length}
            unpaidCount={getUnpaidDeliveredOrders(seller.sellerId).length}
            onClose={() => handleOpenCloseModal(seller)}
            onShowBlocking={() =>
              setBlockingSeller({
                sellerId: seller.sellerId,
                sellerName: seller.sellerName,
              })
            }
            onShowUnpaid={() =>
              setPendingPaySeller({
                sellerId: seller.sellerId,
                sellerName: seller.sellerName,
              })
            }
            onShowHistory={() =>
              setHistorySeller({
                sellerId: seller.sellerId,
                sellerName: seller.sellerName,
              })
            }
          />
        ))
      )}

      {historySeller && (
        <AssignmentHistoryModal
          sellerName={historySeller.sellerName}
          sellerId={historySeller.sellerId}
          dateKey={activeDate}
          movements={assignments}
          loading={loadingAssignments}
          onClose={() => setHistorySeller(null)}
        />
      )}

      {blockingSeller && (
        <BlockingOrdersModal
          sellerName={blockingSeller.sellerName}
          orders={blockingOrdersList}
          onOpenOrder={goToOrder}
          onClose={() => setBlockingSeller(null)}
        />
      )}

      {pendingPaySeller && (
        <PendingPaymentsModal
          sellerName={pendingPaySeller.sellerName}
          orders={pendingPayOrders}
          user={user}
          registerPayment={registerPayment}
          convertOrderToCredit={convertOrderToCredit}
          addToast={addToast}
          onOpenOrder={goToOrder}
          onClose={() => setPendingPaySeller(null)}
        />
      )}

      {showAddModal && (
        <div className="modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">
              <Icons.Plus size={18} /> Nueva asignación
            </h3>

            <div className="form-group">
              <label className="form-label">Vendedor</label>
              <select
                value={newSellerId}
                onChange={(e) => setNewSellerId(e.target.value)}
                className="form-input"
                disabled={addingLoad}
              >
                <option value="">Seleccionar vendedor</option>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Agregar producto</label>
              <div className="board-add-row">
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="form-input"
                  disabled={addingLoad}
                >
                  <option value="">Producto</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — Stock: {p.stock}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={selectedQty}
                  min={1}
                  onChange={(e) => setSelectedQty(Number(e.target.value))}
                  className="form-input board-qty-input"
                  disabled={addingLoad}
                />
                <button
                  onClick={handleAddItem}
                  className="board-btn-add"
                  disabled={addingLoad}
                >
                  Agregar
                </button>
              </div>
            </div>

            {newItems.length > 0 && (
              <div className="board-items-preview">
                {newItems.map((item) => (
                  <div key={item.productId} className="board-item-preview">
                    <span>
                      {item.name} × {item.assignedQty}
                    </span>
                    <button
                      onClick={() => handleRemoveItem(item.productId)}
                      className="board-btn-remove"
                      disabled={addingLoad}
                    >
                      ✖
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="modal-buttons">
              <button
                onClick={handleAddLoad}
                className="btn-save"
                disabled={addingLoad || newItems.length === 0 || !newSellerId}
              >
                {addingLoad ? "⏳ Asignando..." : "Asignar"}
              </button>
              <button
                onClick={() => setShowAddModal(false)}
                className="btn-cancel"
                disabled={addingLoad}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {showCloseModal && closingLoad && closingSeller && (
        <div className="modal-overlay" onClick={() => setShowCloseModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">
              <Icons.Check size={18} /> Cerrar jornada de{" "}
              {closingLoad.sellerName}
            </h3>
            <p className="board-close-hint">
              El sistema calculará el cuadre financiero automáticamente y lo
              enviará a contabilidad.
            </p>

            {closingLoad.items.map((item) => {
              const sold =
                getSoldByProduct(closingLoad.sellerId)[item.productId] || 0;
              const enPoder = item.assignedQty - sold;
              return (
                <div key={item.productId} className="board-return-row">
                  <div className="board-return-info">
                    <strong>{item.name}</strong>
                    <span>
                      Asignado: {item.assignedQty} • Vendido: {sold} • En
                      poder: {enPoder}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={item.assignedQty}
                    value={returnedQtys[item.productId] || 0}
                    onChange={(e) =>
                      setReturnedQtys({
                        ...returnedQtys,
                        [item.productId]: Number(e.target.value),
                      })
                    }
                    className="form-input board-return-input"
                    disabled={closingLoadBusy}
                  />
                  <span className="board-sold-hint">
                    Vendido final:{" "}
                    {item.assignedQty - (returnedQtys[item.productId] || 0)}
                  </span>
                </div>
              );
            })}

            <div className="modal-buttons">
              <button
                onClick={handleCloseLoad}
                className="btn-save"
                disabled={closingLoadBusy}
              >
                {closingLoadBusy ? "⏳ Cerrando..." : "Confirmar cierre"}
              </button>
              <button
                onClick={() => setShowCloseModal(false)}
                className="btn-cancel"
                disabled={closingLoadBusy}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SellerSummaryCard({
  seller,
  blockingCount,
  unpaidCount,
  onClose,
  onShowBlocking,
  onShowUnpaid,
  onShowHistory,
}) {
  const canClose = blockingCount === 0 && unpaidCount === 0;

  const alertButtonStyle = {
    background: "#fee2e2",
    border: "1.5px solid #fca5a5",
    borderRadius: "8px",
    padding: "6px 10px",
    cursor: "pointer",
    fontFamily: "inherit",
    textDecoration: "underline",
  };

  const historyButtonStyle = {
    background: "#eff6ff",
    border: "1.5px solid #bfdbfe",
    color: "#1e40af",
    borderRadius: "8px",
    padding: "6px 10px",
    cursor: "pointer",
    fontFamily: "inherit",
    fontWeight: 700,
    fontSize: "12px",
  };

  return (
    <div className="board-seller-card">
      <div className="board-seller-header">
        <strong>{seller.sellerName}</strong>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button
            type="button"
            onClick={onShowHistory}
            title="Ver todas las asignaciones de este vendedor en la fecha seleccionada"
            style={historyButtonStyle}
          >
            📜 Historial de asignaciones
          </button>
          {seller.hasOpenLoad && (
            <span className="board-open-badge">🟢 Jornada abierta</span>
          )}
          {!seller.hasOpenLoad && seller.hasClosedLoad && (
            <span className="board-closed-badge">🔒 Jornada cerrada</span>
          )}
        </div>
      </div>
      <div className="board-seller-products">
        {seller.products.map((p) => {
          const disponible = p.assigned - p.returned - p.committed;
          return (
            <div key={p.productId} className="board-seller-product">
              <span>{p.name}</span>
              <span className="board-seller-stat">
                Asig: <strong>{p.assigned}</strong> • Pedido:{" "}
                <strong>{p.committed}</strong> • Entreg:{" "}
                <strong className="board-sold">{p.sold}</strong> • Disponible:{" "}
                <strong>{disponible}</strong>
              </span>
            </div>
          );
        })}
      </div>
      <div className="board-seller-footer">
        <span>
          Valor vendido:{" "}
          <strong>${seller.totalSoldValue.toLocaleString()}</strong>
        </span>
        {seller.hasOpenLoad && (
          <div className="board-close-actions">
            {blockingCount > 0 && (
              <button
                type="button"
                className="board-close-warning"
                onClick={onShowBlocking}
                title="Clic para ver los pedidos sin cerrar"
                style={alertButtonStyle}
              >
                ⚠️ {blockingCount} pedido(s) sin cerrar — ver
              </button>
            )}
            {unpaidCount > 0 && (
              <button
                type="button"
                className="board-close-warning"
                onClick={onShowUnpaid}
                title="Clic para ver y resolver los pagos pendientes"
                style={alertButtonStyle}
              >
                💰 {unpaidCount} pedido(s) sin pago completo — resolver
              </button>
            )}
            <button
              onClick={onClose}
              className="board-btn-close-load"
              disabled={!canClose}
              style={{
                opacity: canClose ? 1 : 0.5,
                cursor: canClose ? "pointer" : "not-allowed",
              }}
            >
              🔒 Cerrar jornada
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// MODAL: pedidos en preparación o reparto
// ==========================================
function BlockingOrdersModal({ sellerName, orders, onOpenOrder, onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: "700px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="modal-title">⚠️ Pedidos sin cerrar de {sellerName}</h3>

        {orders.length === 0 ? (
          <div
            style={{
              padding: "20px",
              background: "#f0fdf4",
              border: "1.5px solid #86efac",
              borderRadius: "12px",
              color: "#15803d",
              fontWeight: 700,
              textAlign: "center",
            }}
          >
            ✅ Ya no hay pedidos en preparación o reparto.
          </div>
        ) : (
          <>
            <p className="board-close-hint">
              Abre cada pedido para marcarlo como entregado o cancelarlo. Al
              volver, la lista se actualiza sola.
            </p>
            {orders.map((order) => (
              <div
                key={order.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  flexWrap: "wrap",
                  padding: "14px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderLeft: "5px solid #ef4444",
                  borderRadius: "12px",
                  marginBottom: "10px",
                }}
              >
                <div style={{ flex: 1, minWidth: "200px" }}>
                  <strong>
                    Pedido #{order.numericId || order.id.slice(-6)} —{" "}
                    {getClientName(order)}
                  </strong>
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#64748b",
                      marginTop: "4px",
                    }}
                  >
                    {STATUS_LABELS[order.status] || order.status} • Total: $
                    {(order.total || 0).toLocaleString()} •{" "}
                    {getOrderTime(order)}
                  </div>
                </div>
                <button
                  type="button"
                  style={linkButtonStyle}
                  onClick={() => onOpenOrder(order.id)}
                >
                  Abrir pedido →
                </button>
              </div>
            ))}
          </>
        )}

        <div className="modal-buttons">
          <button onClick={onClose} className="btn-cancel">
            Cerrar ventana
          </button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// MODAL: pedidos entregados sin pago completo
// ==========================================
function PendingPaymentsModal({
  sellerName,
  orders,
  user,
  registerPayment,
  convertOrderToCredit,
  addToast,
  onOpenOrder,
  onClose,
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: "700px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="modal-title">💰 Pagos pendientes de {sellerName}</h3>

        {orders.length === 0 ? (
          <div
            style={{
              padding: "20px",
              background: "#f0fdf4",
              border: "1.5px solid #86efac",
              borderRadius: "12px",
              color: "#15803d",
              fontWeight: 700,
              textAlign: "center",
            }}
          >
            ✅ Todos los pedidos tienen pago o crédito registrado. Ya puedes
            cerrar la jornada.
          </div>
        ) : (
          <>
            <p className="board-close-hint">
              Registra el pago (total o abono) o déjalo a crédito. Si necesitas
              corregir algo más del pedido, usa "Ver pedido".
            </p>
            {orders.map((order) => (
              <PendingOrderRow
                key={order.id}
                order={order}
                user={user}
                registerPayment={registerPayment}
                convertOrderToCredit={convertOrderToCredit}
                addToast={addToast}
                onOpenOrder={onOpenOrder}
              />
            ))}
          </>
        )}

        <div className="modal-buttons">
          <button onClick={onClose} className="btn-cancel">
            {orders.length === 0 ? "Cerrar" : "Cerrar ventana"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PendingOrderRow({
  order,
  user,
  registerPayment,
  convertOrderToCredit,
  addToast,
  onOpenOrder,
}) {
  const total = order.total || 0;
  const paid = order.totalPaid || 0;
  const balance = total - paid;
  const canCredit = order.paymentStatus !== "credito";

  const [mode, setMode] = useState("pagar");
  const [amount, setAmount] = useState(String(balance));
  const [method, setMethod] = useState("efectivo");
  const [creditType, setCreditType] = useState("vendedor");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const displayId = order.numericId || order.id.slice(-6);
  const clientName = getClientName(order);

  const handlePay = async () => {
    if (lock.current) return;
    const value = Number(amount);
    if (!value || value <= 0) {
      addToast("Ingresa un monto válido", "error");
      return;
    }
    if (value > balance) {
      addToast(
        `El monto supera el saldo ($${balance.toLocaleString()})`,
        "error",
      );
      return;
    }

    lock.current = true;
    setBusy(true);
    try {
      await registerPayment(
        order.id,
        value,
        method,
        null,
        "Pago registrado desde el Tablero",
        user,
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const handleCredit = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await convertOrderToCredit(order.id, creditType, user);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const tabStyle = (active) => ({
    flex: 1,
    padding: "8px",
    borderRadius: "8px",
    border: "1.5px solid " + (active ? "#2563eb" : "#e2e8f0"),
    background: active ? "#eff6ff" : "#fff",
    color: active ? "#2563eb" : "#475569",
    fontWeight: 700,
    fontSize: "12px",
    cursor: busy ? "not-allowed" : "pointer",
    fontFamily: "inherit",
  });

  return (
    <div
      style={{
        padding: "14px",
        background: "#f8fafc",
        border: "1px solid #e2e8f0",
        borderLeft: "5px solid #f59e0b",
        borderRadius: "12px",
        marginBottom: "12px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "6px",
          marginBottom: "6px",
        }}
      >
        <strong>
          Pedido #{displayId} — {clientName}
        </strong>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <strong style={{ color: "#ef4444" }}>
            Saldo: ${balance.toLocaleString()}
          </strong>
          <button
            type="button"
            style={linkButtonStyle}
            onClick={() => onOpenOrder(order.id)}
          >
            Ver pedido →
          </button>
        </div>
      </div>
      <div style={{ fontSize: "12px", color: "#64748b", marginBottom: "10px" }}>
        Total: ${total.toLocaleString()} • Pagado: ${paid.toLocaleString()}
      </div>

      {canCredit && (
        <div style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
          <button
            type="button"
            style={tabStyle(mode === "pagar")}
            onClick={() => !busy && setMode("pagar")}
          >
            💵 Registrar pago
          </button>
          <button
            type="button"
            style={tabStyle(mode === "credito")}
            onClick={() => !busy && setMode("credito")}
          >
            💳 Dejar a crédito
          </button>
        </div>
      )}

      {mode === "pagar" && (
        <div className="board-add-row">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="form-input"
            disabled={busy}
          >
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            max={balance}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="form-input"
            style={{ maxWidth: "130px" }}
            disabled={busy}
          />
          <button
            onClick={handlePay}
            className="board-btn-add"
            style={{ background: "#16a34a" }}
            disabled={busy}
          >
            {busy ? "..." : "Registrar"}
          </button>
        </div>
      )}

      {mode === "credito" && canCredit && (
        <div className="board-add-row">
          <select
            value={creditType}
            onChange={(e) => setCreditType(e.target.value)}
            className="form-input"
            disabled={busy}
          >
            <option value="vendedor">👤 Crédito vendedor</option>
            <option value="empresa">🏢 Crédito empresa</option>
          </select>
          <button
            onClick={handleCredit}
            className="board-btn-add"
            style={{ background: "#f59e0b" }}
            disabled={busy}
          >
            {busy ? "..." : "Dejar a crédito"}
          </button>
        </div>
      )}
    </div>
  );
}