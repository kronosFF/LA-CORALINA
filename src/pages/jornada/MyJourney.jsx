import { useContext, useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../../context/AuthContext";
import { OrderContext } from "../../context/OrderContext";
import { AssignmentContext } from "../../context/AssignmentContext";
import { CashClosingContext } from "../../context/CashClosingContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./jornada.css";

export default function MyJourney() {
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const { getDeliveredOrdersBySellerAndDate } = useContext(OrderContext);
  const { dailyLoads, getTodayKey } = useContext(AssignmentContext);
  const { hasClosedToday, getDateKey } = useContext(CashClosingContext);

  const [ordersToday, setOrdersToday] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);

  const todayKey = getDateKey();

  const loadOrdersToday = useCallback(async () => {
    if (!user?.id) return;
    setLoadingOrders(true);
    const data = await getDeliveredOrdersBySellerAndDate(
      user.id,
      new Date(),
      new Date(),
    );
    setOrdersToday(data);
    setLoadingOrders(false);
  }, [user, getDeliveredOrdersBySellerAndDate]);

  useEffect(() => {
    loadOrdersToday();
  }, [loadOrdersToday]);

  // ==========================================
  // Totales: SOLO lo efectivamente cobrado
  // ==========================================
  const totals = (() => {
    let cash = 0;
    let transfer = 0;
    let credit = 0;
    let other = 0;
    let total = 0;
    let paidOrdersCount = 0;
    let unpaidOrdersCount = 0;
    const unpaidOrders = [];

    ordersToday.forEach((o) => {
      const t = o.total || 0;
      const paid = o.totalPaid || 0;
      total += t;

      if (o.paymentStatus === "pagado") {
        paidOrdersCount++;
        if (o.paymentMethod === "efectivo") cash += t;
        else if (["nequi", "llave", "transferencia"].includes(o.paymentMethod))
          transfer += t;
        else other += t;
      } else if (o.paymentStatus === "credito") {
        paidOrdersCount++;
        if (paid > 0) {
          if (o.paymentMethod === "efectivo") cash += paid;
          else if (
            ["nequi", "llave", "transferencia"].includes(o.paymentMethod)
          )
            transfer += paid;
          else other += paid;
        }
        credit += t - paid;
      } else if (o.paymentStatus === "pendiente") {
        unpaidOrdersCount++;
        unpaidOrders.push(o);
      }
    });

    return {
      cash,
      transfer,
      credit,
      other,
      total,
      paidOrdersCount,
      unpaidOrdersCount,
      unpaidOrders,
    };
  })();

  // Cargas del día
  const loadsToday = (dailyLoads || []).filter(
    (l) => l.sellerId === user?.id && l.date === todayKey,
  );

  const boardProducts = (() => {
    const map = {};
    loadsToday.forEach((load) => {
      load.items.forEach((item) => {
        if (!map[item.productId]) {
          map[item.productId] = {
            productId: item.productId,
            name: item.name,
            assigned: 0,
            returned: 0,
          };
        }
        map[item.productId].assigned += item.assignedQty || 0;
        map[item.productId].returned += item.returnedQty || 0;
      });
    });
    return Object.values(map);
  })();

  const closedToday = hasClosedToday(user?.id);
  const hasOrdersToday = ordersToday.length > 0;

  return (
    <div className="jornada-page">
      <h1>📋 Mi Jornada</h1>

      {closedToday && (
        <div className="jornada-alert jornada-alert-success">
          <Icons.Check size={20} />
          <div>
            <strong>✅ Ya cerraste tu jornada de hoy.</strong>
            <p style={{ margin: "4px 0 0 0" }}>
              La contadora revisará tu cuadre.
            </p>
          </div>
        </div>
      )}

      {!closedToday && !hasOrdersToday && !loadingOrders && (
        <div className="jornada-alert jornada-alert-info">
          <Icons.Info size={20} />
          <div>
            <strong>Aún no tienes pedidos entregados hoy.</strong>
            <p style={{ margin: "4px 0 0 0" }}>
              Cuando entregues tu primer pedido, aquí aparecerá el resumen.
            </p>
          </div>
        </div>
      )}

      {/* ⚠️ ALERTA: pedidos sin registrar pago */}
      {!closedToday && totals.unpaidOrdersCount > 0 && (
        <div className="jornada-alert jornada-alert-warning">
          <Icons.Warning size={20} />
          <div>
            <strong>
              ⚠️ Tienes {totals.unpaidOrdersCount} pedido(s) sin registrar pago.
            </strong>
            <p style={{ margin: "4px 0 0 0" }}>
              Ve al módulo Pedidos y registra el pago (efectivo, nequi, etc.) o
              márcalo como crédito antes de cerrar tu jornada.
            </p>
            <button
              onClick={() => navigate("/pedidos")}
              style={{
                marginTop: "10px",
                padding: "8px 16px",
                background: "#f59e0b",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              Ir a Pedidos
            </button>
          </div>
        </div>
      )}

      {loadingOrders ? (
        <div
          className="jornada-section"
          style={{ textAlign: "center", color: "#94a3b8" }}
        >
          <p>Cargando datos de tu jornada...</p>
        </div>
      ) : (
        <>
          <div className="jornada-summary-grid">
            <div className="jornada-summary-card gradient-blue">
              <span className="js-label">Pedidos entregados</span>
              <span className="js-value">{ordersToday.length}</span>
              <span className="js-sub">Hoy</span>
            </div>
            <div className="jornada-summary-card gradient-green">
              <span className="js-label">Total vendido</span>
              <span className="js-value">${totals.total.toLocaleString()}</span>
              <span className="js-sub">Valor total</span>
            </div>
            <div className="jornada-summary-card gradient-purple">
              <span className="js-label">Efectivo esperado</span>
              <span className="js-value">${totals.cash.toLocaleString()}</span>
              <span className="js-sub">Debes entregar</span>
            </div>
            <div className="jornada-summary-card gradient-orange">
              <span className="js-label">A crédito</span>
              <span className="js-value">
                ${totals.credit.toLocaleString()}
              </span>
              <span className="js-sub">Saldo pendiente</span>
            </div>
          </div>

          {hasOrdersToday && (
            <div className="jornada-section">
              <h3>
                <Icons.Money size={18} /> Desglose del día
              </h3>
              <div className="jornada-money-list">
                <div className="jornada-money-row">
                  <span>💵 Efectivo cobrado</span>
                  <strong>${totals.cash.toLocaleString()}</strong>
                </div>
                <div className="jornada-money-row">
                  <span>📱 Nequi / Llave / Transferencia</span>
                  <strong>${totals.transfer.toLocaleString()}</strong>
                </div>
                <div className="jornada-money-row">
                  <span>💳 Créditos</span>
                  <strong>${totals.credit.toLocaleString()}</strong>
                </div>
                {totals.other > 0 && (
                  <div className="jornada-money-row">
                    <span>📌 Otros métodos</span>
                    <strong>${totals.other.toLocaleString()}</strong>
                  </div>
                )}
                <div className="jornada-money-total">
                  <span>Total del día</span>
                  <strong>${totals.total.toLocaleString()}</strong>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <div className="jornada-section">
        <h3>
          <Icons.Package size={18} /> Tablero actual
        </h3>
        {boardProducts.length === 0 ? (
          <EmptyState
            icon={<Icons.Package size={32} />}
            title="Sin productos asignados"
            description="Aún no te han asignado productos al tablero hoy."
          />
        ) : (
          <table className="jornada-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Asignado</th>
                <th>Devuelto</th>
                <th>En tu poder</th>
              </tr>
            </thead>
            <tbody>
              {boardProducts.map((p) => {
                const enPoder = p.assigned - p.returned;
                return (
                  <tr key={p.productId}>
                    <td>{p.name}</td>
                    <td>{p.assigned}</td>
                    <td>{p.returned}</td>
                    <td className={enPoder > 0 ? "jornada-warn" : "jornada-ok"}>
                      {enPoder}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {!closedToday && hasOrdersToday && (
        <div className="jornada-section">
          <button
            className="jornada-btn jornada-btn-success jornada-btn-big"
            onClick={() => navigate("/cerrar-jornada")}
            disabled={totals.unpaidOrdersCount > 0}
            style={{
              opacity: totals.unpaidOrdersCount > 0 ? 0.5 : 1,
              cursor: totals.unpaidOrdersCount > 0 ? "not-allowed" : "pointer",
            }}
          >
            <Icons.Lock size={20} />
            Cerrar jornada
          </button>
          {totals.unpaidOrdersCount > 0 ? (
            <p
              style={{
                fontSize: "12px",
                color: "#ef4444",
                textAlign: "center",
                marginTop: "12px",
                fontWeight: 600,
              }}
            >
              ⚠️ Debes registrar el pago o crédito de todos los pedidos antes de
              cerrar.
            </p>
          ) : (
            <p
              style={{
                fontSize: "12px",
                color: "#94a3b8",
                textAlign: "center",
                marginTop: "12px",
              }}
            >
              Al cerrar, tu cuadre queda bloqueado y pasa a revisión de la
              contadora.
            </p>
          )}
        </div>
      )}

      <div className="jornada-section">
        <button
          className="jornada-btn jornada-btn-secondary jornada-btn-big"
          onClick={() => navigate("/mis-cuadres")}
        >
          <Icons.Clock size={18} />
          Ver mis cuadres anteriores
        </button>
      </div>
    </div>
  );
}
