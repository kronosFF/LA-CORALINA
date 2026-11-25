import { useContext, useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../../context/AuthContext";
import { OrderContext } from "../../context/OrderContext";
import { AssignmentContext } from "../../context/AssignmentContext";
import { CashClosingContext } from "../../context/CashClosingContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./jornada.css";

// ==========================================
// HELPER: ¿Pedido entregado tiene pago completo?
// ==========================================
const isOrderPaymentComplete = (order) => {
  const total = order.total || 0;
  const paid = order.totalPaid || 0;
  const status = order.paymentStatus;

  if (status === "pagado") return true;
  if (status === "credito" && order.creditType) return true;
  if (status === "pendiente" && paid >= total) return true;
  return false;
};

const getOrderBlockReason = (order) => {
  const total = order.total || 0;
  const paid = order.totalPaid || 0;
  const status = order.paymentStatus;

  if (status === "pendiente" && paid === 0) {
    return `#${order.numericId || order.id.slice(-6)} sin pago`;
  }
  if (status === "pendiente" && paid > 0 && paid < total) {
    return `#${order.numericId || order.id.slice(-6)} abono parcial ($${paid.toLocaleString()}/$${total.toLocaleString()})`;
  }
  if (status === "credito" && !order.creditType) {
    return `#${order.numericId || order.id.slice(-6)} crédito sin tipo`;
  }
  return `#${order.numericId || order.id.slice(-6)} incompleto`;
};

export default function CloseJourney() {
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const { getDeliveredOrdersBySellerAndDate } = useContext(OrderContext);
  const { dailyLoads } = useContext(AssignmentContext);
  const { computeClosingPreview, createClosing, hasClosedToday } =
    useContext(CashClosingContext);
  const { addToast } = useToast();

  const [step, setStep] = useState(1);
  const [cashDelivered, setCashDelivered] = useState("");
  const [differenceReason, setDifferenceReason] = useState("");
  const [sellerNotes, setSellerNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [ordersToday, setOrdersToday] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);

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

  const preview =
    !loadingOrders && user
      ? computeClosingPreview(user, ordersToday, dailyLoads)
      : null;

  if (hasClosedToday(user?.id)) {
    return (
      <div className="jornada-page">
        <div className="jornada-alert jornada-alert-success">
          <Icons.Check size={20} />
          <div>
            <strong>Ya cerraste tu jornada de hoy.</strong>
            <p style={{ margin: "4px 0 0 0" }}>
              Puedes ver tus cuadres anteriores en el historial.
            </p>
          </div>
        </div>
        <button
          className="jornada-btn jornada-btn-primary"
          onClick={() => navigate("/mis-cuadres")}
        >
          Ver mis cuadres
        </button>
      </div>
    );
  }

  if (loadingOrders) {
    return (
      <div className="jornada-page">
        <h1>Cerrar Jornada</h1>
        <div
          className="jornada-section"
          style={{ textAlign: "center", color: "#94a3b8" }}
        >
          <p>Cargando datos...</p>
        </div>
      </div>
    );
  }

  // ⭐ NUEVA VALIDACIÓN: pedidos entregados con pago incompleto
  const incompleteOrders = ordersToday.filter(
    (o) => !isOrderPaymentComplete(o),
  );

  if (incompleteOrders.length > 0) {
    const reasons = incompleteOrders
      .slice(0, 3)
      .map(getOrderBlockReason)
      .join(" • ");
    const extra =
      incompleteOrders.length > 3
        ? ` y ${incompleteOrders.length - 3} más`
        : "";

    return (
      <div className="jornada-page">
        <h1>Cerrar Jornada</h1>
        <div className="jornada-alert jornada-alert-warning">
          <Icons.Warning size={20} />
          <div>
            <strong>
              ⚠️ Tienes {incompleteOrders.length} pedido(s) sin pago completo.
            </strong>
            <p style={{ margin: "4px 0 0 0" }}>
              {reasons}
              {extra}
            </p>
            <p style={{ margin: "4px 0 0 0", fontSize: "12px" }}>
              Ve a Pedidos y registra el pago total o marca cada pedido como
              crédito (vendedor o empresa) antes de cerrar tu jornada.
            </p>
          </div>
        </div>
        <div style={{ display: "flex", gap: "12px", marginTop: "16px" }}>
          <button
            className="jornada-btn jornada-btn-secondary"
            onClick={() => navigate("/mi-jornada")}
            style={{ flex: 1 }}
          >
            ← Volver
          </button>
          <button
            className="jornada-btn jornada-btn-primary"
            onClick={() => navigate("/pedidos")}
            style={{ flex: 1 }}
          >
            Ir a Pedidos →
          </button>
        </div>
      </div>
    );
  }

  if (!preview || preview.ordersCount === 0) {
    return (
      <div className="jornada-page">
        <h1>Cerrar Jornada</h1>
        <EmptyState
          icon={<Icons.Info size={32} />}
          title="Sin pedidos para cerrar"
          description="No tienes pedidos entregados hoy."
        />
        <div style={{ marginTop: "20px", textAlign: "center" }}>
          <button
            className="jornada-btn jornada-btn-secondary"
            onClick={() => navigate("/mi-jornada")}
          >
            ← Volver a mi jornada
          </button>
        </div>
      </div>
    );
  }

  const delivered = Number(cashDelivered) || 0;
  const difference = delivered - preview.cashExpected;
  const hasDifference = difference !== 0;
  const isSurplus = difference > 0;
  const isShortage = difference < 0;

  const goNext = () => {
    if (step === 2) {
      if (hasDifference && !differenceReason.trim()) {
        addToast("Debes explicar la diferencia antes de continuar", "error");
        return;
      }
    }
    setStep(step + 1);
  };

  const goBack = () => {
    if (step > 1) setStep(step - 1);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);

    const result = await createClosing(
      preview,
      user,
      delivered,
      sellerNotes,
      differenceReason,
    );

    setSubmitting(false);

    if (result) {
      addToast("✅ Cuadre enviado. La contadora lo revisará.", "success");
      navigate("/mi-jornada");
    } else {
      addToast("❌ Error al enviar el cuadre", "error");
    }
  };

  return (
    <div className="jornada-page">
      <h1>🔒 Cerrar Jornada</h1>

      <div className="wizard-steps">
        <div
          className={`wizard-step ${step === 1 ? "active" : step > 1 ? "done" : ""}`}
        >
          1. Productos
        </div>
        <div
          className={`wizard-step ${step === 2 ? "active" : step > 2 ? "done" : ""}`}
        >
          2. Dinero
        </div>
        <div className={`wizard-step ${step === 3 ? "active" : ""}`}>
          3. Confirmar
        </div>
      </div>

      {step === 1 && (
        <div className="jornada-section">
          <h3>
            <Icons.Package size={18} /> Comparación de productos
          </h3>

          {preview.products.length === 0 ? (
            <EmptyState
              icon={<Icons.Package size={32} />}
              title="Sin productos"
              description="No hay productos registrados."
            />
          ) : (
            <table className="jornada-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Tablero</th>
                  <th>Vendidos</th>
                  <th>Devueltos</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {preview.products.map((p) => {
                  const ok = p.difference === 0;
                  return (
                    <tr key={p.productId}>
                      <td>{p.name}</td>
                      <td>{p.assignedQty}</td>
                      <td>{p.soldQty}</td>
                      <td>{p.returnedQty}</td>
                      <td className={ok ? "jornada-ok" : "jornada-danger"}>
                        {ok
                          ? "✅"
                          : `${p.difference > 0 ? "+" : ""}${p.difference}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {!preview.productsValid && (
            <div
              className="jornada-alert jornada-alert-warning"
              style={{ marginTop: "16px" }}
            >
              <Icons.Warning size={20} />
              <div>
                <strong>⚠️ Hay diferencias en los productos.</strong>
                <p style={{ margin: "4px 0 0 0" }}>
                  Puedes continuar, pero la contadora verá estas diferencias.
                </p>
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: "12px", marginTop: "20px" }}>
            <button
              className="jornada-btn jornada-btn-secondary"
              onClick={() => navigate("/mi-jornada")}
              style={{ flex: 1 }}
            >
              ← Cancelar
            </button>
            <button
              className="jornada-btn jornada-btn-primary"
              onClick={goNext}
              style={{ flex: 1 }}
            >
              Siguiente →
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="jornada-section">
          <h3>
            <Icons.Money size={18} /> Cuadre de dinero
          </h3>

          <div className="jornada-money-list" style={{ marginBottom: "20px" }}>
            <div className="jornada-money-row">
              <span>💵 Efectivo esperado</span>
              <strong>${preview.cashExpected.toLocaleString()}</strong>
            </div>
            <div className="jornada-money-row">
              <span>📱 Nequi / Llave / Transferencia</span>
              <strong>${preview.transferExpected.toLocaleString()}</strong>
            </div>
            <div className="jornada-money-row">
              <span>💳 Créditos (no entra dinero)</span>
              <strong>
                ${(preview.creditSeller + preview.creditBoss).toLocaleString()}
              </strong>
            </div>
          </div>

          <label
            style={{
              display: "block",
              fontSize: "14px",
              fontWeight: 700,
              marginBottom: "8px",
              color: "#1e293b",
            }}
          >
            ¿Cuánto efectivo entregas físicamente?
          </label>
          <input
            type="number"
            value={cashDelivered}
            onChange={(e) => setCashDelivered(e.target.value)}
            placeholder="0"
            className="jornada-input jornada-input-big"
            min={0}
          />

          {cashDelivered !== "" && (
            <>
              {difference === 0 && (
                <div className="jornada-difference zero">
                  <div className="jornada-difference-icon">✅</div>
                  <div className="jornada-difference-content">
                    <strong>Cuadre exacto</strong>
                    <p>El efectivo entregado coincide con lo esperado.</p>
                  </div>
                </div>
              )}

              {isSurplus && (
                <div className="jornada-difference positive">
                  <div className="jornada-difference-icon">💡</div>
                  <div className="jornada-difference-content">
                    <strong>Sobra ${difference.toLocaleString()}</strong>
                    <p>
                      Estás entregando más de lo esperado. Verifica tus créditos
                      y explica el motivo abajo.
                    </p>
                  </div>
                </div>
              )}

              {isShortage && (
                <div className="jornada-difference negative">
                  <div className="jornada-difference-icon">⚠️</div>
                  <div className="jornada-difference-content">
                    <strong>
                      Falta ${Math.abs(difference).toLocaleString()}
                    </strong>
                    <p>
                      Estás entregando menos de lo esperado. Revisa si algún
                      pedido no tiene el método de pago correcto.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}

          {hasDifference && (
            <div style={{ marginTop: "20px" }}>
              <label
                style={{
                  display: "block",
                  fontSize: "14px",
                  fontWeight: 700,
                  marginBottom: "8px",
                  color: "#1e293b",
                }}
              >
                Explica la diferencia *
              </label>
              <textarea
                value={differenceReason}
                onChange={(e) => setDifferenceReason(e.target.value)}
                placeholder="Ej: El cliente Juan Perez pagó un crédito de $5.000"
                className="jornada-input"
                required
              />
            </div>
          )}

          <div style={{ display: "flex", gap: "12px", marginTop: "20px" }}>
            <button
              className="jornada-btn jornada-btn-secondary"
              onClick={goBack}
              style={{ flex: 1 }}
            >
              ← Atrás
            </button>
            <button
              className="jornada-btn jornada-btn-primary"
              onClick={goNext}
              disabled={
                cashDelivered === "" ||
                (hasDifference && !differenceReason.trim())
              }
              style={{ flex: 1 }}
            >
              Siguiente →
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="jornada-section">
          <h3>
            <Icons.Check size={18} /> Confirmar cuadre
          </h3>

          <div className="jornada-money-list" style={{ marginBottom: "20px" }}>
            <div className="jornada-money-row">
              <span>📦 Productos vendidos</span>
              <strong>
                {preview.products.reduce((a, p) => a + p.soldQty, 0)} unidades
              </strong>
            </div>
            <div className="jornada-money-row">
              <span>🛒 Pedidos entregados</span>
              <strong>{preview.ordersCount}</strong>
            </div>
            <div className="jornada-money-row">
              <span>💵 Efectivo esperado</span>
              <strong>${preview.cashExpected.toLocaleString()}</strong>
            </div>
            <div className="jornada-money-row">
              <span>💵 Efectivo a entregar</span>
              <strong>${delivered.toLocaleString()}</strong>
            </div>
            <div className="jornada-money-row">
              <span>📊 Diferencia</span>
              <strong
                style={{ color: difference === 0 ? "#16a34a" : "#ef4444" }}
              >
                {difference === 0
                  ? "✅ Exacto"
                  : `$${difference.toLocaleString()}`}
              </strong>
            </div>
            <div className="jornada-money-row">
              <span>💳 Créditos generados</span>
              <strong>
                ${(preview.creditSeller + preview.creditBoss).toLocaleString()}
              </strong>
            </div>
            <div className="jornada-money-total">
              <span>Total del día</span>
              <strong>${preview.totalSales.toLocaleString()}</strong>
            </div>
          </div>

          <div style={{ marginTop: "20px" }}>
            <label
              style={{
                display: "block",
                fontSize: "14px",
                fontWeight: 700,
                marginBottom: "8px",
                color: "#1e293b",
              }}
            >
              Comentario general (opcional)
            </label>
            <textarea
              value={sellerNotes}
              onChange={(e) => setSellerNotes(e.target.value)}
              placeholder="Cualquier observación para la contadora"
              className="jornada-input"
            />
          </div>

          <div
            className="jornada-alert jornada-alert-info"
            style={{ marginTop: "20px" }}
          >
            <Icons.Info size={20} />
            <div>
              <strong>Una vez envíes el cuadre, no podrás modificarlo.</strong>
              <p style={{ margin: "4px 0 0 0" }}>
                La contadora lo revisará y te notificará.
              </p>
            </div>
          </div>

          <div style={{ display: "flex", gap: "12px", marginTop: "20px" }}>
            <button
              className="jornada-btn jornada-btn-secondary"
              onClick={goBack}
              disabled={submitting}
              style={{ flex: 1 }}
            >
              ← Atrás
            </button>
            <button
              className="jornada-btn jornada-btn-success"
              onClick={handleSubmit}
              disabled={submitting}
              style={{ flex: 2 }}
            >
              {submitting ? "Enviando..." : "✅ Confirmar y enviar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}