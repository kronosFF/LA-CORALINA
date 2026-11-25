import { useContext, useMemo, useState } from "react";
import { OrderContext } from "../../context/OrderContext";
import { AuthContext } from "../../context/AuthContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./OrderAudits.css";

const FIELD_LABELS = {
  items: "🛒 Productos",
  total: "💰 Total",
  sellerId: "👤 Vendedor (ID)",
  sellerName: "👤 Vendedor",
  clientId: "🏪 Cliente (ID)",
  clientData: "🏪 Cliente",
  paymentMethod: "💳 Método de pago",
  totalPaid: "💵 Total pagado",
  paymentStatus: "📊 Estado de pago",
};

const PAYMENT_METHOD_LABELS = {
  efectivo: "Efectivo",
  nequi: "Nequi",
  llave: "Llave",
  transferencia: "Transferencia",
  otros: "Otros",
  credito_empresa: "Crédito empresa",
  credito_vendedor: "Crédito vendedor",
};

const PAYMENT_STATUS_LABELS = {
  pendiente: "Pendiente",
  pagado: "Pagado",
  credito: "Crédito",
};

const formatItems = (items) => {
  if (!items || !Array.isArray(items) || items.length === 0) {
    return [{ text: "Sin productos", highlight: false }];
  }
  return items.map((item) => ({
    text: `🛒 ${item.name} × ${item.qty} = $${(
      (item.price || 0) * (item.qty || 0)
    ).toLocaleString()}`,
    highlight: true,
  }));
};

const formatValue = (field, value) => {
  if (value === undefined || value === null || value === "") {
    return [{ text: "—", highlight: false }];
  }

  if (field === "items") {
    return formatItems(value);
  }

  if (field === "total" || field === "totalPaid") {
    const num = Number(value) || 0;
    return [{ text: `$${num.toLocaleString()}`, highlight: true }];
  }

  if (field === "paymentMethod") {
    return [
      {
        text: PAYMENT_METHOD_LABELS[value] || value,
        highlight: true,
      },
    ];
  }

  if (field === "paymentStatus") {
    return [
      {
        text: PAYMENT_STATUS_LABELS[value] || value,
        highlight: true,
      },
    ];
  }

  if (field === "sellerName" || field === "sellerId") {
    return [{ text: String(value), highlight: true }];
  }

  if (field === "clientData") {
    const name =
      typeof value === "object"
        ? value.name || value.businessName || "—"
        : String(value);
    return [{ text: name, highlight: true }];
  }

  if (field === "clientId") {
    return [{ text: String(value), highlight: true }];
  }

  if (typeof value === "object") {
    return [{ text: JSON.stringify(value), highlight: false }];
  }

  return [{ text: String(value), highlight: true }];
};

export default function OrderAudits() {
  const { audits } = useContext(OrderContext);
  const { user } = useContext(AuthContext);
  const [filterDate, setFilterDate] = useState("");
  const [filterUser, setFilterUser] = useState("");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  if (user?.role !== "gerencia") {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  const uniqueUsers = useMemo(() => {
    const map = new Map();
    audits.forEach((a) => {
      if (a.user?.id && !map.has(a.user.id)) {
        map.set(a.user.id, a.user);
      }
    });
    return Array.from(map.values());
  }, [audits]);

  const filtered = useMemo(() => {
    let list = [...audits];

    if (filterDate) {
      list = list.filter((a) => {
        const d = a.date?.toDate ? a.date.toDate() : new Date(a.date);
        if (isNaN(d.getTime())) return false;
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
          2,
          "0",
        )}-${String(d.getDate()).padStart(2, "0")}`;
        return key === filterDate;
      });
    }

    if (filterUser) {
      list = list.filter((a) => a.user?.id === filterUser);
    }

    if (search.trim()) {
      const term = search.toLowerCase().trim();
      list = list.filter(
        (a) =>
          String(a.orderNumericId || "").includes(term) ||
          (a.reason || "").toLowerCase().includes(term) ||
          (a.user?.name || "").toLowerCase().includes(term),
      );
    }

    return list;
  }, [audits, filterDate, filterUser, search]);

  const formatDateTime = (ts) => {
    if (!ts) return "—";
    const d = ts?.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleString();
  };

  return (
    <div className="audits-page">
      <h1>🔍 Auditoría de Pedidos</h1>
      <div className="sticky-panel">
        <div className="audits-filters">
          <div className="audits-filter-group">
            <label>Fecha</label>
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="audits-input"
            />
          </div>
          <div className="audits-filter-group">
            <label>Usuario</label>
            <select
              value={filterUser}
              onChange={(e) => setFilterUser(e.target.value)}
              className="audits-input"
            >
              <option value="">Todos</option>
              {uniqueUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="audits-filter-group">
            <label>Buscar</label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pedido # o motivo"
              className="audits-input"
            />
          </div>
          {(filterDate || filterUser || search) && (
            <button
              className="audits-clear-btn"
              onClick={() => {
                setFilterDate("");
                setFilterUser("");
                setSearch("");
              }}
            >
              Limpiar
            </button>
          )}
        </div>

        <div className="audits-counter">
          <span>
            Mostrando <strong>{filtered.length}</strong> registro(s)
          </span>
        </div>
      </div>
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Icons.Info size={32} />}
          title="Sin registros de auditoría"
          description="Aquí aparecerán las modificaciones de pedidos realizadas por gerencia o planta."
        />
      ) : (
        <div className="audits-list">
          {filtered.map((a) => {
            const expanded = expandedId === a.id;
            return (
              <div
                key={a.id}
                className="audit-card"
                onClick={() => setExpandedId(expanded ? null : a.id)}
              >
                <div className="audit-card-header">
                  <div className="audit-card-header-left">
                    <strong className="audit-order-id">
                      Pedido #{a.orderNumericId || a.orderId?.slice(-6) || "—"}
                    </strong>
                    <span className="audit-user">
                      👤 {a.user?.name} ({a.user?.role})
                    </span>
                  </div>
                  <div className="audit-date">{formatDateTime(a.date)}</div>
                </div>

                <div className="audit-reason">
                  <span className="audit-reason-label">Motivo:</span>
                  <span className="audit-reason-text">{a.reason}</span>
                </div>

                {expanded && (
                  <div className="audit-details">
                    <h4 className="audit-details-title">Cambios</h4>
                    {(a.changesSummary || []).map((c, i) => {
                      const beforeLines = formatValue(c.field, c.before);
                      const afterLines = formatValue(c.field, c.after);

                      return (
                        <div key={i} className="audit-change-block">
                          <div className="audit-change-field">
                            {FIELD_LABELS[c.field] || c.field}
                          </div>
                          <div className="audit-change-comparison">
                            <div className="audit-change-side audit-change-before">
                              <span className="audit-side-label">Antes</span>
                              <div className="audit-side-values">
                                {beforeLines.map((line, j) => (
                                  <span key={j} className="audit-value-line">
                                    {line.text}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <div className="audit-arrow-column">→</div>
                            <div className="audit-change-side audit-change-after">
                              <span className="audit-side-label">Después</span>
                              <div className="audit-side-values">
                                {afterLines.map((line, j) => (
                                  <span key={j} className="audit-value-line">
                                    {line.text}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}