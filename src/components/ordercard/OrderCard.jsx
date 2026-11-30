import { useContext, useState, useEffect, useRef } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../config/firebase";
import { OrderContext } from "../../context/OrderContext";
import { AuthContext } from "../../context/AuthContext";
import { ProductContext } from "../../context/ProductContext";
import { ClientContext } from "../../context/ClientContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import { useElapsedTime, getStatusColor } from "../../hooks/useElapsedTime";
import {
  formatDuration,
  formatDateTime,
  getOrderDate,
} from "../../hooks/formatTime";
import { changeCreditType } from "../../utils/changeCreditType";
import { compressImage } from "../../utils/imageCompress";
import { reportError } from "../../utils/errorReporter";
import "./OrderCard.css";

// Misma normalización que usa el contexto para comparar productos
const normalizeItem = (i) => ({
  id: i.id,
  name: i.name,
  price: Number(i.price) || 0,
  qty: Number(i.qty) || 0,
  isFree: i.isFree || false,
  isSpecialPrice: i.isSpecialPrice || false,
});

export default function OrderCard({ order }) {
  const {
    updateStatus,
    cancelOrder,
    registerPayment,
    convertOrderToCredit,
    updateOrderWithAudit,
    getPaymentsByOrder,
    getAuditsByOrder,
  } = useContext(OrderContext);
  const { user, users } = useContext(AuthContext);
  const productContext = useContext(ProductContext);
  useContext(ClientContext);
  const { addToast } = useToast();

  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);

  const [showProducts, setShowProducts] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentMode, setPaymentMode] = useState("pagar");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentComment, setPaymentComment] = useState("");
  const [paymentProof, setPaymentProof] = useState(null);
  const [paymentProofName, setPaymentProofName] = useState("");
  const [paymentProofPreview, setPaymentProofPreview] = useState(null);
  const [creditTypeChoice, setCreditTypeChoice] = useState("vendedor");

  const [showEditModal, setShowEditModal] = useState(false);
  const [editItems, setEditItems] = useState([]);
  const [editSellerId, setEditSellerId] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editTotalPaid, setEditTotalPaid] = useState("");
  const [editPaymentMethod, setEditPaymentMethod] = useState("");
  const [editCreditType, setEditCreditType] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [productResults, setProductResults] = useState([]);
  const [auditsList, setAuditsList] = useState([]);
  const [showAudits, setShowAudits] = useState(false);

  // Precios especiales vigentes del cliente (se cargan al abrir el modal de edición)
  const [clientSpecialPrices, setClientSpecialPrices] = useState({});

  const isGerencia = user?.role === "gerencia";
  const isPlanta = user?.role === "planta";
  const canEdit = isGerencia || isPlanta;

  // Solo gerencia puede cambiar el tipo de crédito de un pedido que ya lo tiene
  const canChangeCredit =
    isGerencia &&
    (order.creditType === "vendedor" || order.creditType === "empresa");

  const getCurrentTimestamp = () => {
    const status = order.status;
    let timestamp = null;
    if (status === "preparacion" && order.timestamps?.preparacion)
      timestamp = order.timestamps.preparacion;
    else if (status === "reparto" && order.timestamps?.reparto)
      timestamp = order.timestamps.reparto;
    else if (status === "entregado" && order.timestamps?.entregado)
      timestamp = order.timestamps.entregado;
    if (timestamp && timestamp.toDate) return timestamp.toDate();
    return timestamp ? new Date(timestamp) : null;
  };

  const startTime = getCurrentTimestamp();
  const elapsedSeconds = useElapsedTime(startTime);

  useEffect(() => {
    if (showEditModal && canEdit) {
      setEditItems(
        (order.items || []).map((i) => ({
          id: i.id,
          name: i.name,
          price: i.price,
          qty: i.qty,
          isFree: i.isFree || false,
          isSpecialPrice: i.isSpecialPrice || false,
        })),
      );
      setEditSellerId(order.sellerId || "");
      setEditReason("");
      setEditTotalPaid(String(order.totalPaid || 0));
      setEditPaymentMethod(order.paymentMethod || "");
      setEditCreditType(order.creditType || "");

      // Traer los precios especiales actuales del cliente
      const loadClientPrices = async () => {
        const clientId = order.clientId || order.clientData?.id;
        if (!clientId) {
          setClientSpecialPrices({});
          return;
        }
        try {
          const snap = await getDoc(doc(db, "clients", clientId));
          setClientSpecialPrices(
            snap.exists() ? snap.data().specialPrices || {} : {},
          );
        } catch (error) {
          console.error("Error cargando precios especiales:", error);
          setClientSpecialPrices({});
        }
      };
      loadClientPrices();
    }
  }, [showEditModal, order, canEdit]);

  useEffect(() => {
    if (showAudits && canEdit) {
      getAuditsByOrder(order.id).then(setAuditsList);
    }
  }, [showAudits, order.id, canEdit, getAuditsByOrder]);

  const getPaymentMethodLabel = (method) => {
    const methods = {
      efectivo: "Efectivo",
      nequi: "Nequi",
      llave: "Llave",
      transferencia: "Transferencia",
      otros: "Otros",
      credito_empresa: "Crédito empresa",
      credito_vendedor: "Crédito vendedor",
    };
    return methods[method] || method || "Sin asignar";
  };

  const displayId = order.numericId || order.id.slice(-6);
  const remainingDebt = (order.total || 0) - (order.totalPaid || 0);
  const paymentsHistory = getPaymentsByOrder(order.id);

  const isOwner = user?.role === "vendedor" && order.sellerId === user.id;
  const isAdmin = isGerencia || isPlanta;
  const canRegisterPayment = isOwner || isAdmin;

  // Precio del producto para ESTE cliente (especial si existe, si no el general)
  const getClientPrice = (product) => {
    const special = Number(clientSpecialPrices?.[product.id]);
    return special > 0 ? special : product.price;
  };

  const addProductToEdit = (product) => {
    const exists = editItems.find((i) => i.id === product.id);
    if (exists) {
      setEditItems(
        editItems.map((i) =>
          i.id === product.id ? { ...i, qty: i.qty + 1 } : i,
        ),
      );
    } else {
      const finalPrice = getClientPrice(product);
      setEditItems([
        ...editItems,
        {
          id: product.id,
          name: product.name,
          price: finalPrice,
          qty: 1,
          isFree: false,
          isSpecialPrice: finalPrice !== product.price,
        },
      ]);
    }
    setProductSearch("");
    setProductResults([]);
  };

  const removeEditItem = (id) => {
    setEditItems(editItems.filter((i) => i.id !== id));
  };

  const changeEditQty = (id, qty) => {
    const n = Number(qty) || 0;
    if (n <= 0) {
      removeEditItem(id);
      return;
    }
    setEditItems(editItems.map((i) => (i.id === id ? { ...i, qty: n } : i)));
  };

  const changeEditPrice = (id, price) => {
    setEditItems(
      editItems.map((i) =>
        i.id === id ? { ...i, price: Number(price) || 0 } : i,
      ),
    );
  };

  const handleProductSearch = (term) => {
    setProductSearch(term);
    if (!term || term.trim().length < 2) {
      setProductResults([]);
      return;
    }
    const lower = term.toLowerCase();
    const results = productContext.products
      .filter((p) => p.name.toLowerCase().includes(lower))
      .slice(0, 8);
    setProductResults(results);
  };

  // ¿Cambió el tipo de crédito en el formulario?
  const creditChanged =
    canChangeCredit && !!editCreditType && editCreditType !== order.creditType;

  // ¿Cambió algo MÁS aparte del tipo de crédito?
  const hasOtherChanges = () => {
    const oldItems = JSON.stringify((order.items || []).map(normalizeItem));
    const newItems = JSON.stringify(editItems.map(normalizeItem));
    return (
      oldItems !== newItems ||
      editSellerId !== (order.sellerId || "") ||
      (editPaymentMethod || "") !== (order.paymentMethod || "") ||
      Number(editTotalPaid) !== (order.totalPaid || 0)
    );
  };

  const handleSaveEdit = async () => {
    if (actionLock.current) return;
    if (!editReason.trim()) {
      addToast("El motivo de la modificación es obligatorio", "error");
      return;
    }

    actionLock.current = true;
    setBusy(true);

    try {
      let ok = true;

      // 1) Cambios generales (productos, vendedor, método de pago, total pagado)
      //    Si SOLO cambió el tipo de crédito, se salta este paso.
      if (!creditChanged || hasOtherChanges()) {
        const selectedSeller = users.find((s) => s.id === editSellerId);

        ok = await updateOrderWithAudit({
          orderId: order.id,
          user,
          reason: editReason,
          newItems: editItems,
          newSellerId: editSellerId !== order.sellerId ? editSellerId : null,
          newSellerName: selectedSeller?.name,
          newPaymentMethod:
            editPaymentMethod !== order.paymentMethod
              ? editPaymentMethod
              : null,
          newTotalPaid:
            Number(editTotalPaid) !== (order.totalPaid || 0)
              ? Number(editTotalPaid)
              : undefined,
          productCtx: productContext,
          returnStockFromOrder: productContext.returnStockFromOrder,
        });
      }

      // 2) Cambio del tipo de crédito (pedido + cartera + auditoría)
      if (ok && creditChanged) {
        const result = await changeCreditType({
          order,
          newType: editCreditType,
          reason: editReason,
          user,
        });

        if (!result.ok) {
          addToast(`❌ ${result.error}`, "error");
          ok = false;
        } else {
          addToast(
            `✅ Tipo de crédito cambiado a ${editCreditType === "empresa"
              ? "Crédito empresa"
              : "Crédito vendedor"
            }`,
            "success",
          );
          if (result.warning) addToast(result.warning, "info", 9000);
        }
      }

      if (ok) {
        setShowEditModal(false);
      }
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const elapsedFormatted = formatDuration(elapsedSeconds);

  const getLimit = () => {
    if (order.status === "preparacion")
      return order.clientData?.prepMinutes || 15;
    if (order.status === "reparto")
      return order.clientData?.deliveryMinutes || 30;
    return null;
  };

  const limitMinutes = getLimit();
  const statusColor = limitMinutes
    ? getStatusColor(elapsedSeconds, limitMinutes)
    : "#64748b";
  const percentRemaining = limitMinutes
    ? Math.min(100, (elapsedSeconds / (limitMinutes * 60)) * 100)
    : 0;

  const go = async (next) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);

    try {
      const success = await updateStatus(order.id, next, user.role);
      if (success) {
        addToast(
          next === "reparto"
            ? "✅ Pedido en reparto"
            : next === "entregado"
              ? "✅ Pedido entregado"
              : "✅ Estado actualizado",
          "success",
        );
      }
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (actionLock.current) return;
    const confirmCancel = window.confirm(
      `¿Cancelar pedido #${displayId}? Se devolverá el stock.`,
    );
    if (!confirmCancel) return;

    actionLock.current = true;
    setBusy(true);

    try {
      await cancelOrder(order.id, user, productContext);
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const handlePaymentProofUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setPaymentProofName(file.name);
    try {
      const compressed = await compressImage(file);
      setPaymentProof(compressed);
      setPaymentProofPreview(compressed);
    } catch (error) {
      reportError({ code: "ERR-IMG-001", message: "No se pudo procesar la imagen", process: "Comprobante de pago", error });
    }
  };

  const resetPaymentModal = () => {
    setShowPaymentModal(false);
    setPaymentMode("pagar");
    setPaymentAmount("");
    setPaymentMethod("");
    setPaymentComment("");
    setPaymentProof(null);
    setPaymentProofName("");
    setPaymentProofPreview(null);
    setCreditTypeChoice("vendedor");
  };

  const handleRegisterPayment = async () => {
    if (actionLock.current) return;
    if (!paymentAmount || Number(paymentAmount) <= 0) {
      addToast("Ingresa un monto válido", "error");
      return;
    }
    if (Number(paymentAmount) > remainingDebt) {
      addToast(
        `El monto no puede superar el saldo pendiente ($${remainingDebt.toLocaleString()})`,
        "error",
      );
      return;
    }
    if (!paymentMethod) {
      addToast("Selecciona un método de pago", "error");
      return;
    }

    actionLock.current = true;
    setBusy(true);

    try {
      const ok = await registerPayment(
        order.id,
        Number(paymentAmount),
        paymentMethod,
        paymentProof,
        paymentComment,
        user,
      );
      if (ok) {
        resetPaymentModal();
      }
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const handleConvertToCredit = async () => {
    if (actionLock.current) return;

    actionLock.current = true;
    setBusy(true);

    try {
      const ok = await convertOrderToCredit(order.id, creditTypeChoice, user);
      if (ok) {
        resetPaymentModal();
      }
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };

  const paymentMethods = [
    { value: "efectivo", label: "Efectivo" },
    { value: "nequi", label: "Nequi" },
    { value: "llave", label: "Llave" },
    { value: "transferencia", label: "Transferencia" },
    { value: "otros", label: "Otros" },
  ];

  const canPay = remainingDebt > 0 && canRegisterPayment;

  const editTotal = editItems.reduce(
    (acc, i) => acc + (i.price || 0) * (i.qty || 0),
    0,
  );

  if (order.status === "cancelado") {
    return (
      <div className="order-card order-card-cancelled">
        <div onClick={() => setShowProducts(!showProducts)}>
          <div className="card-header">
            <h3>Pedido #{displayId}</h3>
            <span className="chevron">
              {showProducts ? (
                <Icons.Cancel size={18} />
              ) : (
                <Icons.Plus size={18} />
              )}
            </span>
          </div>

          <p>
            <strong>Fecha:</strong> {formatDateTime(getOrderDate(order))}
          </p>
          {order.timestamps?.cancelado && (
            <p>
              <strong>Cancelado:</strong>{" "}
              {formatDateTime(order.timestamps.cancelado)}
            </p>
          )}
          <p>
            <strong>Cliente:</strong> {order.clientData?.name}
          </p>
          {order.clientData?.businessName && (
            <p>
              <strong>🏪 Establecimiento:</strong>{" "}
              {order.clientData.businessName}
            </p>
          )}
          <p>
            <strong>Teléfono:</strong> {order.clientData?.phone}
          </p>
          <p>
            <strong>Dirección:</strong> {order.clientData?.address}
          </p>
          <p>
            <strong>Vendedor:</strong> {order.sellerName}
          </p>
          <p>
            <strong>Total:</strong> ${order.total?.toLocaleString()}
          </p>

          <div className="order-cancelled-box">
            <h3 className="order-cancelled-title">
              <Icons.X size={24} />
              PEDIDO CANCELADO
            </h3>
            <p className="order-cancelled-text">
              Este pedido fue cancelado y no se puede modificar.
            </p>
          </div>
        </div>

        {showProducts && (
          <div className="products-container">
            <h4 className="products-title">Productos del pedido:</h4>
            {order.items?.map((item, idx) => (
              <div key={idx} className="product-item">
                <span>{item.name}</span>
                <span>Cantidad: {item.qty}</span>
                <span>${(item.price * item.qty).toLocaleString()}</span>
              </div>
            ))}
            <div className="product-total">
              <strong>Total: ${order.total?.toLocaleString()}</strong>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="order-card">
        <div onClick={() => setShowProducts(!showProducts)}>
          <div className="card-header">
            <h3>Pedido #{displayId}</h3>
            <span className="chevron">
              {showProducts ? (
                <Icons.Cancel size={18} />
              ) : (
                <Icons.Plus size={18} />
              )}
            </span>
          </div>

          <p>
            <strong>Fecha:</strong> {formatDateTime(getOrderDate(order))}
          </p>
          {order.timestamps?.entregado && (
            <p>
              <strong>Entregado:</strong>{" "}
              {formatDateTime(order.timestamps.entregado)}
            </p>
          )}
          <p>
            <strong>Cliente:</strong> {order.clientData?.name}
          </p>
          {order.clientData?.businessName && (
            <p>
              <strong>🏪 Establecimiento:</strong>{" "}
              {order.clientData.businessName}
            </p>
          )}
          <p>
            <strong>Teléfono:</strong> {order.clientData?.phone}
          </p>
          <p>
            <strong>Dirección:</strong> {order.clientData?.address}
          </p>
          {order.clientData?.location && (
            <p>
              <strong>Ubicación:</strong> {order.clientData.location}
            </p>
          )}
          {order.clientData?.notes && (
            <p>
              <strong>Notas:</strong> {order.clientData.notes}
            </p>
          )}
          <p>
            <strong>Vendedor:</strong> {order.sellerName}
          </p>
          <p>
            <strong>Total:</strong> ${order.total?.toLocaleString()}
          </p>
          {order.totalPaid > 0 && (
            <p>
              <strong>Pagado:</strong> ${order.totalPaid?.toLocaleString()}
            </p>
          )}
          {remainingDebt > 0 && (
            <p className="order-debt-info">
              <strong>Saldo:</strong> ${remainingDebt.toLocaleString()}
            </p>
          )}

          <div className="payment-status-container">
            {order.paymentMethod ? (
              <span>{getPaymentMethodLabel(order.paymentMethod)}</span>
            ) : (
              <span className="order-payment-unassigned">
                Método de pago sin asignar
              </span>
            )}
            {order.paymentStatus === "pagado" && (
              <span className="badge badge-paid">Pagado</span>
            )}
            {order.paymentStatus === "credito" && (
              <span className="badge badge-credit">
                Crédito — Debe: ${remainingDebt.toLocaleString()}
              </span>
            )}
            {order.paymentStatus === "pendiente" && (
              <span className="badge badge-pending">Pendiente</span>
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

          {paymentsHistory.length > 0 && (
            <details className="payments-details">
              <summary className="payments-summary">
                Historial de abonos ({paymentsHistory.length})
              </summary>
              {paymentsHistory.map((p) => (
                <div key={p.id} className="payment-history-item">
                  <span>${p.amount.toLocaleString()}</span>
                  <span>{getPaymentMethodLabel(p.paymentMethod)}</span>
                  <span className="payment-history-date">
                    {p.date?.toDate?.().toLocaleString() ||
                      new Date(p.date).toLocaleString()}
                  </span>
                </div>
              ))}
            </details>
          )}

          <div className="timer-container">
            <div className="timer-header">
              <span style={{ fontWeight: "bold", color: statusColor }}>
                {order.status === "preparacion" && "En preparación:"}
                {order.status === "reparto" && "En reparto:"}
                {order.status === "entregado" && "Entregado:"}
              </span>
              <span style={{ fontWeight: "bold", color: statusColor }}>
                {order.status === "entregado"
                  ? "Completado"
                  : elapsedFormatted}
              </span>
            </div>

            {order.status !== "entregado" && limitMinutes && (
              <div className="progress-bar-container">
                <div
                  className="progress-bar-fill"
                  style={{
                    width: `${Math.min(100, percentRemaining)}%`,
                    backgroundColor: statusColor,
                  }}
                />
              </div>
            )}

            {order.status !== "entregado" &&
              elapsedSeconds >= limitMinutes * 60 && (
                <div className="warning-text">
                  <Icons.Warning size={14} />
                  Tiempo límite superado
                </div>
              )}
          </div>
        </div>

        {showProducts && (
          <div className="products-container">
            <h4 className="products-title">Productos del pedido:</h4>
            {order.items && order.items.length > 0 ? (
              order.items.map((item, idx) => (
                <div key={idx} className="product-item">
                  <span>
                    {item.name}
                    {item.isFree && (
                      <span className="order-product-badge free">
                        🎁 GRATIS
                      </span>
                    )}
                    {item.isSpecialPrice && !item.isFree && (
                      <span className="order-product-badge special">
                        ESPECIAL
                      </span>
                    )}
                  </span>
                  <span>Cantidad: {item.qty}</span>
                  <span>${(item.price * item.qty).toLocaleString()}</span>
                </div>
              ))
            ) : (
              <p className="order-empty-products">
                No hay productos registrados
              </p>
            )}
            <div className="product-total">
              <strong>Total: ${order.total?.toLocaleString()}</strong>
            </div>
          </div>
        )}

        {canEdit && showAudits && (
          <div className="products-container order-audit-container">
            <h4 className="products-title">
              🔍 Auditoría ({auditsList.length})
            </h4>
            {auditsList.length === 0 ? (
              <p className="order-audit-empty">Sin cambios registrados</p>
            ) : (
              auditsList.map((a) => (
                <div key={a.id} className="order-audit-item">
                  <div className="order-audit-user">
                    {a.user?.name} ({a.user?.role})
                  </div>
                  <div className="order-audit-reason">
                    <strong>Motivo:</strong> {a.reason}
                  </div>
                  {(a.changesSummary || []).map((c, i) => (
                    <div key={i} className="order-audit-change">
                      <strong>{c.field}:</strong> {JSON.stringify(c.before)} →{" "}
                      {JSON.stringify(c.after)}
                    </div>
                  ))}
                  <div className="order-audit-date">
                    {a.date?.toDate?.().toLocaleString() ||
                      new Date(a.date).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        <div className="actions-container">
          {order.status === "preparacion" && (
            <button
              className="btn-base btn-to-reparto"
              disabled={busy}
              onClick={() => go("reparto")}
            >
              {busy ? "Procesando..." : "A reparto"}
            </button>
          )}

          {order.status === "reparto" && (
            <button
              className="btn-base btn-to-entregado"
              disabled={busy}
              onClick={() => go("entregado")}
            >
              {busy ? "Procesando..." : "Entregado"}
            </button>
          )}

          {canPay && (
            <button
              className="btn-base btn-register-payment"
              disabled={busy}
              onClick={() => setShowPaymentModal(true)}
            >
              {order.totalPaid > 0
                ? `Abonar (saldo: $${remainingDebt.toLocaleString()})`
                : "Registrar pago o crédito"}
            </button>
          )}

          {user.role !== "vendedor" && order.status === "reparto" && (
            <button
              className="btn-base btn-back-preparacion"
              disabled={busy}
              onClick={() => go("preparacion")}
            >
              {busy ? "Procesando..." : "Volver a preparación"}
            </button>
          )}

          {user.role !== "vendedor" && order.status === "entregado" && (
            <button
              className="btn-base btn-back-reparto"
              disabled={busy}
              onClick={() => go("reparto")}
            >
              {busy ? "Procesando..." : "Volver a reparto"}
            </button>
          )}

          {canEdit && (
            <button
              className="btn-base order-btn-edit"
              disabled={busy}
              onClick={() => setShowEditModal(true)}
            >
              ✏️ Editar pedido
            </button>
          )}

          {canEdit && (
            <button
              className="btn-base order-btn-audit"
              disabled={busy}
              onClick={() => setShowAudits((v) => !v)}
            >
              🔍 {showAudits ? "Ocultar" : "Ver"} auditoría
            </button>
          )}

          {user.role !== "vendedor" &&
            order.status !== "entregado" &&
            order.status !== "cancelado" && (
              <button
                className="btn-base btn-cancel-order"
                disabled={busy}
                onClick={handleCancel}
              >
                {busy ? "Procesando..." : "Cancelar pedido"}
              </button>
            )}
        </div>
      </div>

      {showPaymentModal && (
        <div className="modal-overlay" onClick={resetPaymentModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Registrar cobro</h3>

            <div className="debt-info">
              <strong>Total del pedido:</strong> $
              {order.total?.toLocaleString()}
              <br />
              <strong>Pagado hasta ahora:</strong> $
              {(order.totalPaid || 0).toLocaleString()}
              <br />
              <strong>Saldo pendiente:</strong>{" "}
              <span className="order-debt-info">
                ${remainingDebt.toLocaleString()}
              </span>
            </div>

            <div className="form-group">
              <label className="form-label">¿Qué deseas hacer?</label>
              <div className="payment-methods-grid">
                <div
                  className={`payment-method-item ${paymentMode === "pagar" ? "selected" : ""}`}
                  onClick={() => !busy && setPaymentMode("pagar")}
                >
                  <span>💵 Registrar pago</span>
                </div>
                <div
                  className={`payment-method-item ${paymentMode === "credito" ? "selected" : ""}`}
                  onClick={() => !busy && setPaymentMode("credito")}
                >
                  <span>💳 Dejar a crédito</span>
                </div>
              </div>
            </div>

            {paymentMode === "pagar" && (
              <>
                <div className="form-group">
                  <label className="form-label">Monto a pagar</label>
                  <input
                    type="number"
                    placeholder="Ingresa el monto"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    className="form-input"
                    min="1"
                    max={remainingDebt}
                    disabled={busy}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Método de pago</label>
                  <div className="payment-methods-grid">
                    {paymentMethods.map((method) => (
                      <div
                        key={method.value}
                        className={`payment-method-item ${paymentMethod === method.value ? "selected" : ""}`}
                        onClick={() => !busy && setPaymentMethod(method.value)}
                      >
                        <span>{method.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {(paymentMethod === "nequi" ||
                  paymentMethod === "llave" ||
                  paymentMethod === "transferencia") && (
                    <div className="file-upload-container">
                      <label className="form-label form-label-upload">
                        Comprobante (opcional)
                      </label>
                      <div className="file-upload-wrapper">
                        <label className="file-upload-label">
                          Subir comprobante
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handlePaymentProofUpload}
                            className="file-input-hidden"
                            disabled={busy}
                          />
                        </label>
                        {paymentProofName && (
                          <span className="file-name">{paymentProofName}</span>
                        )}
                      </div>
                      {paymentProofPreview && (
                        <div className="preview-container">
                          <img
                            src={paymentProofPreview}
                            alt="Preview"
                            className="preview-image"
                          />
                          <button
                            onClick={() => {
                              setPaymentProof(null);
                              setPaymentProofName("");
                              setPaymentProofPreview(null);
                            }}
                            className="btn-remove"
                            disabled={busy}
                          >
                            ✖
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                <div className="form-group">
                  <label className="form-label">Comentario (opcional)</label>
                  <textarea
                    placeholder="Ej: Abono parcial acordado con el cliente"
                    value={paymentComment}
                    onChange={(e) => setPaymentComment(e.target.value)}
                    className="form-input textarea"
                    disabled={busy}
                  />
                </div>

                <div className="modal-buttons">
                  <button
                    onClick={handleRegisterPayment}
                    className="btn-save"
                    disabled={busy}
                  >
                    {busy ? "Procesando..." : "Registrar pago"}
                  </button>
                  <button
                    onClick={resetPaymentModal}
                    className="btn-cancel"
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                </div>
              </>
            )}

            {paymentMode === "credito" && (
              <>
                <div className="debt-info order-credit-info">
                  El saldo pendiente de{" "}
                  <strong>${remainingDebt.toLocaleString()}</strong> se enviará
                  a Cartera para su seguimiento.
                </div>

                <div className="form-group">
                  <label className="form-label">Tipo de crédito</label>
                  <div className="payment-methods-grid">
                    <div
                      className={`payment-method-item ${creditTypeChoice === "vendedor" ? "selected" : ""}`}
                      onClick={() => !busy && setCreditTypeChoice("vendedor")}
                    >
                      <span>👤 Crédito vendedor</span>
                    </div>
                    <div
                      className={`payment-method-item ${creditTypeChoice === "empresa" ? "selected" : ""}`}
                      onClick={() => !busy && setCreditTypeChoice("empresa")}
                    >
                      <span>🏢 Crédito empresa</span>
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Comentario (opcional)</label>
                  <textarea
                    placeholder="Motivo por el cual queda a crédito"
                    value={paymentComment}
                    onChange={(e) => setPaymentComment(e.target.value)}
                    className="form-input textarea"
                    disabled={busy}
                  />
                </div>

                <div className="modal-buttons">
                  <button
                    onClick={handleConvertToCredit}
                    className="btn-save btn-save-credit"
                    disabled={busy}
                  >
                    {busy ? "Procesando..." : "Dejar a crédito"}
                  </button>
                  <button
                    onClick={resetPaymentModal}
                    className="btn-cancel"
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {showEditModal && canEdit && (
        <div
          className="modal-overlay"
          onClick={() => !busy && setShowEditModal(false)}
        >
          <div
            className="modal-content order-edit-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="modal-title">✏️ Editar pedido #{displayId}</h3>

            {order.status === "entregado" && (
              <div className="debt-info order-edit-warning">
                ⚠️ Este pedido ya está entregado. Los cambios quedarán
                registrados en la auditoría.
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Productos</label>
              <input
                type="text"
                placeholder="Buscar producto para agregar..."
                value={productSearch}
                onChange={(e) => handleProductSearch(e.target.value)}
                className="form-input"
                disabled={busy}
              />
              {productResults.length > 0 && (
                <div className="co-dropdown order-edit-dropdown">
                  {productResults.map((p) => (
                    <div
                      key={p.id}
                      className="co-dropdown-item"
                      onClick={() => addProductToEdit(p)}
                    >
                      <span>
                        {p.name} - ${getClientPrice(p).toLocaleString()}
                        {getClientPrice(p) !== p.price && " (especial)"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="board-items-preview order-edit-items">
              {editItems.length === 0 ? (
                <p className="order-edit-empty">Sin productos</p>
              ) : (
                editItems.map((item) => (
                  <div
                    key={item.id}
                    className="board-item-preview order-edit-item"
                  >
                    <span className="order-edit-item-name">
                      {item.name}
                      {item.isFree && (
                        <span className="order-product-badge free">🎁</span>
                      )}
                      {item.isSpecialPrice && !item.isFree && (
                        <span className="order-product-badge special">
                          ESPECIAL
                        </span>
                      )}
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={item.qty}
                      onChange={(e) => changeEditQty(item.id, e.target.value)}
                      className="form-input order-edit-qty-input"
                      placeholder="Cant"
                      disabled={busy}
                    />
                    <input
                      type="number"
                      min={0}
                      value={item.price}
                      onChange={(e) =>
                        changeEditPrice(item.id, e.target.value)
                      }
                      className="form-input order-edit-price-input"
                      placeholder="Precio"
                      disabled={busy}
                    />
                    <span className="order-edit-item-total">
                      ${((item.price || 0) * item.qty).toLocaleString()}
                    </span>
                    <button
                      onClick={() => removeEditItem(item.id)}
                      className="board-btn-remove"
                      disabled={busy}
                    >
                      ✖
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="order-edit-total-box">
              Nuevo total: ${editTotal.toLocaleString()}
            </div>

            <div className="form-group order-edit-group">
              <label className="form-label">Vendedor asignado</label>
              <select
                value={editSellerId}
                onChange={(e) => setEditSellerId(e.target.value)}
                className="form-input"
                disabled={busy}
              >
                <option value="">Sin vendedor</option>
                {users
                  .filter((u) => u.role === "vendedor")
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Método de pago</label>
              <select
                value={editPaymentMethod}
                onChange={(e) => setEditPaymentMethod(e.target.value)}
                className="form-input"
                disabled={busy}
              >
                <option value="">Sin asignar</option>
                {paymentMethods.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
                <option value="credito_empresa">Crédito empresa</option>
                <option value="credito_vendedor">Crédito vendedor</option>
              </select>
            </div>

            {/* NUEVO: tipo de crédito (solo gerencia, solo pedidos con crédito) */}
            {canChangeCredit && (
              <div className="form-group">
                <label className="form-label">Tipo de crédito</label>
                <select
                  value={editCreditType}
                  onChange={(e) => setEditCreditType(e.target.value)}
                  className="form-input"
                  disabled={busy}
                >
                  <option value="vendedor">👤 Crédito vendedor</option>
                  <option value="empresa">🏢 Crédito empresa</option>
                </select>
                {creditChanged && (
                  <div
                    className="debt-info order-edit-warning"
                    style={{ marginTop: "8px", marginBottom: 0 }}
                  >
                    ⚠️ Cambiará de{" "}
                    <strong>
                      {order.creditType === "empresa" ? "empresa" : "vendedor"}
                    </strong>{" "}
                    a <strong>{editCreditType}</strong>. También se actualiza
                    Cartera y queda en la auditoría.
                  </div>
                )}
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Total pagado</label>
              <input
                type="number"
                value={editTotalPaid}
                onChange={(e) => setEditTotalPaid(e.target.value)}
                className="form-input"
                min="0"
                disabled={busy}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Motivo de la modificación *</label>
              <textarea
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Ej: Corrección de precio especial autorizado"
                className="form-input textarea"
                required
                disabled={busy}
              />
            </div>

            <div className="modal-buttons">
              <button
                onClick={handleSaveEdit}
                className="btn-save"
                disabled={busy || !editReason.trim()}
              >
                {busy ? "Guardando..." : "Guardar cambios"}
              </button>
              <button
                onClick={() => setShowEditModal(false)}
                className="btn-cancel"
                disabled={busy}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}