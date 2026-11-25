import { useContext, useMemo, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { ReceivableContext } from "../../context/ReceivableContext";
import { OrderContext } from "../../context/OrderContext";
import { AuthContext } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./cartera.css";

export default function MyCredits() {
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const {
    getReceivablesBySeller,
    getStatusInfo,
    registerPaymentOnReceivable,
  } = useContext(ReceivableContext);
  const { registerPayment, orders } = useContext(OrderContext);
  const { addToast } = useToast();

  const [payingReceivable, setPayingReceivable] = useState(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("efectivo");
  const [payComment, setPayComment] = useState("");
  const [payProof, setPayProof] = useState(null);
  const [payProofName, setPayProofName] = useState("");
  const [payProofPreview, setPayProofPreview] = useState(null);
  const [processing, setProcessing] = useState(false);
  const processingLock = useRef(false);

  const [expandedHistoryId, setExpandedHistoryId] = useState(null);

  const myReceivables = useMemo(
    () => (user?.id ? getReceivablesBySeller(user.id) : []),
    [getReceivablesBySeller, user],
  );

  const totalPending = myReceivables.reduce((a, r) => a + (r.balance || 0), 0);
  const totalOverdue = myReceivables
    .filter((r) => {
      const due = r.dueDate?.toDate ? r.dueDate.toDate() : new Date(r.dueDate);
      return due < new Date();
    })
    .reduce((a, r) => a + (r.balance || 0), 0);

  const paymentMethods = [
    { value: "efectivo", label: "Efectivo" },
    { value: "nequi", label: "Nequi" },
    { value: "llave", label: "Llave" },
    { value: "transferencia", label: "Transferencia" },
    { value: "otros", label: "Otros" },
  ];

  const openPayModal = (receivable) => {
    if (processing) return;
    setPayingReceivable(receivable);
    setPayAmount("");
    setPayMethod("efectivo");
    setPayComment("");
    setPayProof(null);
    setPayProofName("");
    setPayProofPreview(null);
  };

  const closePayModal = () => {
    if (processing) return;
    setPayingReceivable(null);
    setPayAmount("");
    setPayMethod("efectivo");
    setPayComment("");
    setPayProof(null);
    setPayProofName("");
    setPayProofPreview(null);
  };

  const handleProofUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      setPayProofName(file.name);
      const reader = new FileReader();
      reader.onloadend = () => {
        setPayProof(reader.result);
        setPayProofPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRegisterPayment = async () => {
    if (processingLock.current) return;
    if (!payingReceivable) return;

    const amount = Number(payAmount);
    if (!amount || amount <= 0) {
      addToast("Ingresa un monto válido", "error");
      return;
    }

    if (amount > payingReceivable.balance) {
      addToast(
        `El monto supera el saldo pendiente ($${payingReceivable.balance.toLocaleString()})`,
        "error",
      );
      return;
    }

    processingLock.current = true;
    setProcessing(true);

    try {
      const ok = await registerPaymentOnReceivable(
        payingReceivable.id,
        amount,
        payMethod,
        user,
        payComment,
      );

      if (!ok) return;

      if (payingReceivable.orderId) {
        const originalOrder = orders.find(
          (o) => o.id === payingReceivable.orderId,
        );

        if (originalOrder) {
          const newTotalPaid = (originalOrder.totalPaid || 0) + amount;
          const isFullyPaid = newTotalPaid >= (originalOrder.total || 0);

          await registerPayment(
            originalOrder.id,
            amount,
            payMethod,
            payProof,
            payComment || "Abono desde Mis Créditos",
            user,
          );

          if (isFullyPaid) {
            addToast("✅ Crédito pagado completamente", "success");
          } else {
            addToast(
              `✅ Abono de $${amount.toLocaleString()} registrado`,
              "success",
            );
          }
        } else {
          addToast(
            `✅ Abono de $${amount.toLocaleString()} registrado en cartera`,
            "success",
          );
        }
      } else {
        addToast(
          `✅ Abono de $${amount.toLocaleString()} registrado`,
          "success",
        );
      }

      setPayingReceivable(null);
      setPayAmount("");
      setPayMethod("efectivo");
      setPayComment("");
      setPayProof(null);
      setPayProofName("");
      setPayProofPreview(null);
    } catch (error) {
      console.error("Error registrando abono:", error);
      addToast("❌ Error al registrar el abono", "error");
    } finally {
      processingLock.current = false;
      setProcessing(false);
    }
  };

  const toggleHistory = (id) => {
    if (processing) return;
    setExpandedHistoryId(expandedHistoryId === id ? null : id);
  };

  return (
    <div className="cartera-page">
      <h1>💳 Mis Créditos</h1>

      <div className="cartera-summary">
        <h3>📊 Resumen</h3>
        <div className="cartera-summary-grid">
          <div className="cartera-stat">
            <span className="cartera-stat-label">Créditos activos</span>
            <span className="cartera-stat-value">{myReceivables.length}</span>
          </div>
          <div className="cartera-stat">
            <span className="cartera-stat-label">Total por cobrar</span>
            <span className="cartera-stat-value">
              ${totalPending.toLocaleString()}
            </span>
          </div>
          <div className="cartera-stat">
            <span className="cartera-stat-label">Vencidos</span>
            <span className="cartera-stat-value danger">
              ${totalOverdue.toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {myReceivables.length === 0 ? (
        <EmptyState
          icon={<Icons.Money size={32} />}
          title="Sin créditos activos"
          description="No tienes créditos otorgados pendientes de pago."
        />
      ) : (
        <div className="cartera-list">
          {myReceivables.map((rec) => {
            const info = getStatusInfo(rec);
            const hasHistory =
              rec.paymentHistory && rec.paymentHistory.length > 0;
            const showHistory = expandedHistoryId === rec.id;

            return (
              <div
                key={rec.id}
                className={`cartera-client-card ${
                  info.label.includes("Vencido") ? "overdue" : ""
                }`}
                style={{ flexDirection: "column", alignItems: "stretch" }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "12px",
                    width: "100%",
                  }}
                >
                  <div
                    className="cartera-client-left"
                    onClick={() =>
                      rec.clientId &&
                      !processing &&
                      navigate(`/cartera/cliente/${rec.clientId}`)
                    }
                    style={{ cursor: rec.clientId ? "pointer" : "default" }}
                  >
                    <div className="cartera-client-name">
                      {rec.clientName}
                      <span
                        className="cartera-badge"
                        style={{ background: info.bg, color: info.color }}
                      >
                        {info.label}
                      </span>
                    </div>
                    <div className="cartera-client-sellers">
                      Pedido #{rec.orderNumericId} • 📅 {rec.orderDate}
                    </div>
                  </div>
                  <div className="cartera-client-right">
                    <div className="cartera-client-stat">
                      <span className="cartera-client-stat-label">
                        Original
                      </span>
                      <span className="cartera-client-stat-value">
                        ${(rec.totalOriginal || 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="cartera-client-stat">
                      <span className="cartera-client-stat-label">Pagado</span>
                      <span className="cartera-client-stat-value">
                        ${(rec.totalPaid || 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="cartera-client-stat">
                      <span className="cartera-client-stat-label">Saldo</span>
                      <span className="cartera-client-balance">
                        ${(rec.balance || 0).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "10px",
                    marginTop: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  {rec.balance > 0 && (
                    <button
                      onClick={() => openPayModal(rec)}
                      disabled={processing}
                      style={{
                        flex: 1,
                        minWidth: "140px",
                        padding: "10px 16px",
                        background: "#16a34a",
                        color: "#fff",
                        border: "none",
                        borderRadius: "10px",
                        fontWeight: 700,
                        fontSize: "13px",
                        cursor: processing ? "not-allowed" : "pointer",
                        opacity: processing ? 0.6 : 1,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                      }}
                    >
                      <Icons.Money size={16} />
                      Registrar abono
                    </button>
                  )}
                  {hasHistory && (
                    <button
                      onClick={() => toggleHistory(rec.id)}
                      disabled={processing}
                      style={{
                        padding: "10px 16px",
                        background: "#f1f5f9",
                        color: "#475569",
                        border: "1.5px solid #e2e8f0",
                        borderRadius: "10px",
                        fontWeight: 600,
                        fontSize: "13px",
                        cursor: processing ? "not-allowed" : "pointer",
                        opacity: processing ? 0.6 : 1,
                      }}
                    >
                      {showHistory ? "Ocultar" : "Ver"} historial (
                      {rec.paymentHistory.length})
                    </button>
                  )}
                </div>

                {showHistory && hasHistory && (
                  <div
                    style={{
                      marginTop: "12px",
                      padding: "12px",
                      background: "#f8fafc",
                      borderRadius: "10px",
                      border: "1px solid #e2e8f0",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: 800,
                        color: "#475569",
                        marginBottom: "8px",
                        textTransform: "uppercase",
                        letterSpacing: "0.5px",
                      }}
                    >
                      Historial de abonos
                    </div>
                    {rec.paymentHistory
                      .slice()
                      .reverse()
                      .map((p, i) => (
                        <div
                          key={i}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "8px 0",
                            borderBottom:
                              i < rec.paymentHistory.length - 1
                                ? "1px solid #e2e8f0"
                                : "none",
                            fontSize: "13px",
                            flexWrap: "wrap",
                            gap: "6px",
                          }}
                        >
                          <span style={{ color: "#475569" }}>
                            💵 {p.method || "efectivo"} • {p.receivedBy || "—"}
                            {p.notes && ` • ${p.notes}`}
                          </span>
                          <span style={{ fontWeight: 700, color: "#16a34a" }}>
                            ${(p.amount || 0).toLocaleString()}
                          </span>
                          <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                            {p.date?.toDate
                              ? p.date.toDate().toLocaleString()
                              : new Date(p.date).toLocaleString()}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {payingReceivable && (
        <div className="modal-overlay" onClick={closePayModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">
              <Icons.Money size={20} /> Registrar abono
            </h3>

            <div
              style={{
                padding: "12px",
                background: "#f8fafc",
                borderRadius: "10px",
                marginBottom: "16px",
                fontSize: "13px",
                lineHeight: 1.6,
              }}
            >
              <div>
                <strong>Cliente:</strong> {payingReceivable.clientName}
              </div>
              <div>
                <strong>Pedido:</strong> #{payingReceivable.orderNumericId}
              </div>
              <div>
                <strong>Saldo pendiente:</strong>{" "}
                <span style={{ color: "#ef4444", fontWeight: 800 }}>
                  ${(payingReceivable.balance || 0).toLocaleString()}
                </span>
              </div>
            </div>

            <div className="modal-field">
              <label>Monto a abonar</label>
              <input
                type="number"
                placeholder="0"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                min="1"
                max={payingReceivable.balance}
                autoFocus
                disabled={processing}
              />
            </div>

            <div className="modal-field">
              <label>Método de pago</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                disabled={processing}
              >
                {paymentMethods.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            {(payMethod === "nequi" ||
              payMethod === "llave" ||
              payMethod === "transferencia") && (
              <div className="modal-field">
                <label>Comprobante (opcional)</label>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "10px 16px",
                      background: "#2563eb",
                      color: "#fff",
                      borderRadius: "10px",
                      cursor: processing ? "not-allowed" : "pointer",
                      opacity: processing ? 0.6 : 1,
                      fontSize: "13px",
                      fontWeight: 600,
                    }}
                  >
                    <Icons.Upload size={14} />
                    Subir comprobante
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleProofUpload}
                      style={{ display: "none" }}
                      disabled={processing}
                    />
                  </label>
                  {payProofName && (
                    <span style={{ fontSize: "12px", color: "#64748b" }}>
                      {payProofName}
                    </span>
                  )}
                </div>
                {payProofPreview && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      marginTop: "10px",
                    }}
                  >
                    <img
                      src={payProofPreview}
                      alt="Preview"
                      style={{
                        width: "60px",
                        height: "60px",
                        objectFit: "cover",
                        borderRadius: "8px",
                        border: "1px solid #e2e8f0",
                      }}
                    />
                    <button
                      onClick={() => {
                        setPayProof(null);
                        setPayProofName("");
                        setPayProofPreview(null);
                      }}
                      disabled={processing}
                      style={{
                        padding: "6px 12px",
                        background: "transparent",
                        border: "1.5px solid #ef4444",
                        color: "#ef4444",
                        borderRadius: "8px",
                        cursor: processing ? "not-allowed" : "pointer",
                        fontSize: "12px",
                        fontWeight: 600,
                      }}
                    >
                      Quitar
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="modal-field">
              <label>Comentario (opcional)</label>
              <textarea
                placeholder="Ej: Abono parcial acordado con el cliente"
                value={payComment}
                onChange={(e) => setPayComment(e.target.value)}
                disabled={processing}
              />
            </div>

            <div className="modal-buttons">
              <button
                className="cartera-btn cartera-btn-secondary"
                onClick={closePayModal}
                disabled={processing}
              >
                Cancelar
              </button>
              <button
                className="cartera-btn cartera-btn-success"
                onClick={handleRegisterPayment}
                disabled={processing || !payAmount || Number(payAmount) <= 0}
              >
                {processing ? "Procesando..." : "Registrar abono"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}