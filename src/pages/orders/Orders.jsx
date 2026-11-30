import { useContext, useState, useEffect, useMemo } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../../config/firebase";
import { OrderContext } from "../../context/OrderContext";
import { AuthContext } from "../../context/AuthContext";
import OrderCard from "../../components/ordercard/OrderCard";
import CreditTypeEditor from "../../components/ordercard/CreditTypeEditor";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./Orders.css";

export default function Orders() {
  const { orders, hasMoreOrders, loadingMore, loadMoreOrders } =
    useContext(OrderContext);
  const { user, users, notifications, markNotificationAsRead } =
    useContext(AuthContext);
  const { addToast } = useToast();
  const navigate = useNavigate();

  // ==========================================
  // PEDIDO PUNTUAL (link desde el Dashboard o el Tablero): /pedidos?orden=ID
  // ==========================================
  const [searchParams, setSearchParams] = useSearchParams();
  const focusedId = searchParams.get("orden");
  const [focusedOrder, setFocusedOrder] = useState(null);
  const [focusedStatus, setFocusedStatus] = useState("idle"); // idle | loading | ready | missing

  useEffect(() => {
    if (!focusedId) {
      setFocusedOrder(null);
      setFocusedStatus("idle");
      return;
    }

    setFocusedStatus("loading");

    const unsub = onSnapshot(
      doc(db, "orders", focusedId),
      (snap) => {
        if (snap.exists()) {
          setFocusedOrder({ id: snap.id, ...snap.data() });
          setFocusedStatus("ready");
        } else {
          setFocusedOrder(null);
          setFocusedStatus("missing");
        }
      },
      (error) => {
        console.error("Error cargando el pedido:", error);
        setFocusedOrder(null);
        setFocusedStatus("missing");
      },
    );

    return () => unsub();
  }, [focusedId]);

  const canSeeFocused =
    !!focusedOrder &&
    (user?.role !== "vendedor" || focusedOrder.sellerId === user.id);

  // Estados de filtros
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [hour, setHour] = useState("");
  const [filterSeller, setFilterSeller] = useState("");
  const [filter, setFilter] = useState("todos");

  const isVendedor = user?.role === "vendedor";
  const sellers = (users || []).filter((u) => u.role === "vendedor");
  const [showNotifications, setShowNotifications] = useState(false);

  const [visibleCount, setVisibleCount] = useState(10);

  // ==========================================
  // FILTRADO Y PAGINACIÓN
  // ==========================================
  const filtered = useMemo(() => {
    let visible =
      user?.role === "vendedor"
        ? orders.filter((o) => o.sellerId === user.id)
        : orders;

    if (startDate && endDate) {
      visible = visible.filter((o) => {
        if (!o.createdAt) return false;
        try {
          const d = o.createdAt?.toDate
            ? o.createdAt.toDate()
            : new Date(o.createdAt);
          if (isNaN(d.getTime())) return false;

          const start = new Date(startDate);
          start.setHours(0, 0, 0, 0);
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);

          return d >= start && d <= end;
        } catch {
          return false;
        }
      });
    } else if (startDate) {
      visible = visible.filter((o) => {
        if (!o.createdAt) return false;
        try {
          const d = o.createdAt?.toDate
            ? o.createdAt.toDate()
            : new Date(o.createdAt);
          if (isNaN(d.getTime())) return false;
          const start = new Date(startDate);
          start.setHours(0, 0, 0, 0);
          return d >= start;
        } catch {
          return false;
        }
      });
    } else if (endDate) {
      visible = visible.filter((o) => {
        if (!o.createdAt) return false;
        try {
          const d = o.createdAt?.toDate
            ? o.createdAt.toDate()
            : new Date(o.createdAt);
          if (isNaN(d.getTime())) return false;
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          return d <= end;
        } catch {
          return false;
        }
      });
    }

    if (hour) {
      visible = visible.filter((o) => {
        if (!o.createdAt) return false;
        try {
          const d = o.createdAt?.toDate
            ? o.createdAt.toDate()
            : new Date(o.createdAt);
          if (isNaN(d.getTime())) return false;
          return d.getHours().toString().padStart(2, "0") === hour;
        } catch {
          return false;
        }
      });
    }

    if (filterSeller && user?.role !== "vendedor") {
      visible = visible.filter((o) => o.sellerId === filterSeller);
    }

    if (filter !== "todos") {
      visible = visible.filter((o) => o.status === filter);
    }

    return visible;
  }, [orders, user, startDate, endDate, hour, filterSeller, filter]);

  const displayedOrders = filtered.slice(0, visibleCount);
  const hasMoreToShow = filtered.length > visibleCount;

  // ==========================================
  // HANDLERS
  // ==========================================
  const handleShowMore = async () => {
    if (hasMoreToShow) {
      setVisibleCount((prev) => prev + 10);
      return;
    }

    if (hasMoreOrders && !loadingMore) {
      const ok = await loadMoreOrders();
      if (ok) {
        setVisibleCount((prev) => prev + 10);
      }
    }
  };

  const clearFilters = () => {
    setStartDate("");
    setEndDate("");
    setHour("");
    setFilterSeller("");
    setVisibleCount(10);
  };

  useEffect(() => {
    setVisibleCount(10);
  }, [filter, startDate, endDate, hour, filterSeller]);

  const tabs = [
    { key: "todos", label: "Todos" },
    { key: "preparacion", label: "Preparación" },
    { key: "reparto", label: "Reparto" },
    { key: "entregado", label: "Entregados" },
    { key: "cancelado", label: "Cancelados" },
  ];

  const unreadCount = notifications?.filter((n) => !n.read).length || 0;

  const handleNotificationClick = async (notifId) => {
    if (user?.id) await markNotificationAsRead(user.id, notifId);
    addToast("Notificación leída", "success");
  };

  const getPaymentMethodLabel = (method) => {
    const methods = {
      efectivo: "Efectivo",
      nequi: "Nequi",
      llave: "Llave",
      credito_empresa: "Crédito empresa",
      credito_vendedor: "Crédito vendedor",
      cuenta_empresa: "Cuenta empresa",
      otros: "Otros",
    };
    return methods[method] || method;
  };

  const tabIcons = {
    todos: <Icons.Orders size={16} />,
    preparacion: <Icons.Clock size={16} />,
    reparto: <Icons.Clock size={16} />,
    entregado: <Icons.Check size={16} />,
    cancelado: <Icons.X size={16} />,
  };

  const renderOrder = (order) => (
    <div key={order.id} className="order-wrapper">
      <OrderCard order={order} />
      {order.paymentMethod && (
        <div className="payment-info">
          <span>{getPaymentMethodLabel(order.paymentMethod)}</span>
          {order.paymentStatus === "pagado" && (
            <span className="paid-badge">Pagado</span>
          )}
          {order.paymentStatus === "pendiente" && (
            <span className="pending-badge">Pendiente</span>
          )}
          {order.creditType && (
            <span>
              {" "}
              •{" "}
              {order.creditType === "empresa"
                ? "Crédito empresa"
                : "Crédito vendedor"}
            </span>
          )}
        </div>
      )}
      {/* Solo aparece para gerencia, en pedidos a crédito */}
      <CreditTypeEditor order={order} user={user} />
    </div>
  );

  // ==========================================
  // RENDER
  // ==========================================
  return (
    <div className="orders-page">
      <div className="orders-header">
        <h1>Pedidos</h1>
        {user?.role === "vendedor" && (
          <div className="orders-notif-container">
            <button
              className="orders-notif-btn"
              onClick={() => setShowNotifications(!showNotifications)}
            >
              <Icons.Bell size={22} />
              {unreadCount > 0 && (
                <span className="orders-notif-badge">{unreadCount}</span>
              )}
            </button>
            {showNotifications && (
              <div className="orders-notif-dropdown">
                <h4>Notificaciones</h4>
                {notifications?.length === 0 ? (
                  <EmptyState
                    icon={<Icons.Info size={32} />}
                    title="Sin notificaciones"
                    description="Estás al día."
                  />
                ) : (
                  notifications.map((notif) => (
                    <div
                      key={notif.id}
                      className={`orders-notif-item ${
                        !notif.read ? "unread" : ""
                      }`}
                      onClick={() => handleNotificationClick(notif.id)}
                    >
                      <strong>{notif.title}</strong>
                      <p>{notif.message}</p>
                      <span className="orders-notif-date">
                        {notif.createdAt?.toDate?.().toLocaleString() ||
                          new Date(notif.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {focusedId ? (
        <>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              flexWrap: "wrap",
              padding: "12px 16px",
              marginBottom: "16px",
              background: "#eff6ff",
              border: "1.5px solid #bfdbfe",
              borderRadius: "12px",
              color: "#1e40af",
              fontWeight: 600,
              fontSize: "14px",
            }}
          >
            <span>
              🔗 Mostrando un pedido específico
              {focusedOrder
                ? ` (#${focusedOrder.numericId || focusedOrder.id.slice(-6)})`
                : ""}
            </span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                className="orders-clear-btn"
                onClick={() => navigate("/tablero")}
              >
                ← Volver al tablero
              </button>
              <button
                className="orders-clear-btn"
                onClick={() => setSearchParams({})}
              >
                Ver todos los pedidos
              </button>
            </div>
          </div>

          {focusedStatus === "loading" && (
            <p style={{ color: "#64748b" }}>Cargando pedido...</p>
          )}

          {(focusedStatus === "missing" ||
            (focusedStatus === "ready" && !canSeeFocused)) && (
            <EmptyState
              icon={<Icons.Info size={32} />}
              title="Pedido no encontrado"
              description="El pedido no existe o no tienes permiso para verlo."
            />
          )}

          {focusedStatus === "ready" &&
            canSeeFocused &&
            renderOrder(focusedOrder)}
        </>
      ) : (
        <>
          {/* 📌 PANEL FIJO: filtros + contador + pestañas */}
          <div className="sticky-panel">
            <div className="orders-filters">
              <div className="filter-group">
                <label>Desde</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="orders-date-input"
                />
              </div>
              <div className="filter-group">
                <label>Hasta</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="orders-date-input"
                />
              </div>
              <div className="filter-group">
                <label>Hora pico</label>
                <select
                  value={hour}
                  onChange={(e) => setHour(e.target.value)}
                  className="orders-date-input"
                >
                  <option value="">Todas</option>
                  {[...Array(24)].map((_, i) => {
                    const h = i.toString().padStart(2, "0");
                    return (
                      <option key={h} value={h}>
                        {h}:00
                      </option>
                    );
                  })}
                </select>
              </div>
              {!isVendedor && (
                <div className="filter-group">
                  <label>Vendedor</label>
                  <select
                    value={filterSeller}
                    onChange={(e) => setFilterSeller(e.target.value)}
                    className="orders-date-input"
                  >
                    <option value="">Todos</option>
                    {sellers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button onClick={clearFilters} className="orders-clear-btn">
                Limpiar filtros
              </button>
            </div>

            <div className="orders-counter">
              <span>
                Mostrando <strong>{displayedOrders.length}</strong> de{" "}
                <strong>{filtered.length}</strong> pedidos cargados
                {filter !== "todos" &&
                  ` (${tabs.find((t) => t.key === filter)?.label})`}
              </span>
              {hasMoreOrders && (
                <span className="orders-page-badge">
                  📦 Hay más en la nube
                </span>
              )}
            </div>

            <div className="orders-tabs">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`orders-tab ${filter === tab.key ? "active" : ""}`}
                >
                  {tabIcons[tab.key]}
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {displayedOrders.length === 0 && (
            <EmptyState
              icon={<Icons.Orders size={32} />}
              title="Sin pedidos"
              description={
                startDate || endDate || hour
                  ? "No hay pedidos para los filtros seleccionados."
                  : "No hay pedidos en este estado actualmente."
              }
            />
          )}

          {displayedOrders.map((order) => renderOrder(order))}

          {(hasMoreToShow || hasMoreOrders) && (
            <div className="orders-load-more">
              <button
                onClick={handleShowMore}
                className="orders-load-more-btn"
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <>
                    <Icons.Clock size={18} />
                    Cargando...
                  </>
                ) : (
                  <>
                    <Icons.Plus size={18} />
                    {hasMoreToShow
                      ? `Ver más (${filtered.length - displayedOrders.length} restantes en memoria)`
                      : "Cargar más pedidos antiguos"}
                  </>
                )}
              </button>
            </div>
          )}

          {!hasMoreToShow && !hasMoreOrders && filtered.length > 0 && (
            <div className="orders-all-loaded">
              <Icons.Check size={18} />
              Todos los pedidos cargados ({filtered.length} en total)
            </div>
          )}
        </>
      )}
    </div>
  );
}