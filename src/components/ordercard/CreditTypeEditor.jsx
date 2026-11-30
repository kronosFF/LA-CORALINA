import { useState, useRef } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  query,
  where,
  limit,
} from "firebase/firestore";
import { db } from "../../config/firebase";
import { useToast } from "../../context/ToastContext";

const LABELS = {
  vendedor: "👤 Crédito vendedor",
  empresa: "🏢 Crédito empresa",
};

// "YYYY-MM-DD" en hora local a partir de un Timestamp/Date
const toDateKey = (value) => {
  if (!value) return "";
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
};

// Solo gerencia puede cambiar el tipo de crédito de un pedido ya registrado
export default function CreditTypeEditor({ order, user }) {
  const { addToast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const canUse =
    user?.role === "gerencia" &&
    order?.paymentStatus === "credito" &&
    order?.status !== "cancelado" &&
    (order?.creditType === "vendedor" || order?.creditType === "empresa");

  if (!canUse) return null;

  const currentType = order.creditType;
  const newType = currentType === "vendedor" ? "empresa" : "vendedor";
  const displayId = order.numericId || order.id.slice(-6);
  const balance = (order.total || 0) - (order.totalPaid || 0);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setReason("");
  };

  const handleSave = async () => {
    if (lock.current) return;
    if (!reason.trim()) {
      addToast("Escribe el motivo del cambio", "error");
      return;
    }

    lock.current = true;
    setBusy(true);

    try {
      const orderRef = doc(db, "orders", order.id);
      const snap = await getDoc(orderRef);

      if (!snap.exists()) {
        addToast("❌ El pedido ya no existe", "error");
        return;
      }

      const fresh = snap.data();
      if (fresh.paymentStatus !== "credito") {
        addToast("❌ Este pedido ya no está a crédito. Recarga la página.", "error");
        return;
      }
      if (fresh.creditType === newType) {
        addToast("Este pedido ya tiene ese tipo de crédito", "error");
        return;
      }

      const before = fresh.creditType;

      // 1) Pedido
      await updateDoc(orderRef, { creditType: newType });

      // 2) Cuenta por cobrar en Cartera (origin: "vendedor" | "gerencia")
      const recSnap = await getDocs(
        query(
          collection(db, "receivables"),
          where("orderId", "==", order.id),
          limit(5),
        ),
      );
      const newOrigin = newType === "empresa" ? "gerencia" : "vendedor";
      await Promise.all(
        recSnap.docs.map((d) =>
          updateDoc(d.ref, { origin: newOrigin, updatedAt: new Date() }),
        ),
      );

      // 3) Auditoría (misma estructura que usa "Auditoría de Pedidos")
      await addDoc(collection(db, "orderAudits"), {
        orderId: order.id,
        orderNumericId: fresh.numericId || null,
        user: { id: user.id, name: user.name, role: user.role },
        reason: reason.trim(),
        before: { creditType: before },
        after: { creditType: newType },
        changesSummary: [{ field: "creditType", before, after: newType }],
        date: new Date(),
      });

      // 4) Aviso si ya existe el cuadre de ese día (no se modifica solo)
      let closingWarning = "";
      try {
        const dateKey = toDateKey(fresh.createdAt);
        if (dateKey && fresh.sellerId) {
          const closingSnap = await getDocs(
            query(
              collection(db, "cashClosings"),
              where("sellerId", "==", fresh.sellerId),
              where("date", "==", dateKey),
              limit(1),
            ),
          );
          if (!closingSnap.empty) {
            closingWarning =
              " ⚠️ Ese día ya tiene cuadre: sus totales de crédito NO se actualizan solos.";
          }
        }
      } catch (e) {
        console.warn("No se pudo revisar el cuadre:", e);
      }

      addToast(
        `✅ Pedido #${displayId} cambiado a ${LABELS[newType]}.${closingWarning}`,
        "success",
      );
      setOpen(false);
      setReason("");
    } catch (error) {
      console.error("Error cambiando tipo de crédito:", error);
      addToast("❌ No se pudo cambiar el tipo de crédito", "error");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <div
        style={{
          marginTop: "8px",
          padding: "8px 14px",
          background: "#fffbeb",
          border: "1px solid #fcd34d",
          borderRadius: "10px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "10px",
          flexWrap: "wrap",
          fontSize: "13px",
          color: "#92400e",
          fontWeight: 600,
        }}
      >
        <span>{LABELS[currentType]}</span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{
            padding: "6px 12px",
            background: "#f59e0b",
            color: "#fff",
            border: "none",
            borderRadius: "8px",
            fontWeight: 700,
            fontSize: "12px",
            fontFamily: "inherit",
            cursor: "pointer",
          }}
        >
          Cambiar tipo de crédito
        </button>
      </div>

      {open && (
        <div className="modal-overlay" onClick={close}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Cambiar tipo de crédito</h3>

            <div className="debt-info">
              <strong>Pedido:</strong> #{displayId}
              <br />
              <strong>Vendedor:</strong> {order.sellerName}
              <br />
              <strong>Saldo pendiente:</strong> ${balance.toLocaleString()}
              <br />
              <strong>Tipo actual:</strong> {LABELS[currentType]}
              <br />
              <strong>Pasará a:</strong> {LABELS[newType]}
            </div>

            <div className="form-group">
              <label className="form-label">Motivo del cambio *</label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ej: El vendedor lo registró como crédito vendedor por error"
                className="form-input textarea"
                disabled={busy}
                autoFocus
              />
            </div>

            <div className="modal-buttons">
              <button
                onClick={handleSave}
                className="btn-save"
                disabled={busy || !reason.trim()}
              >
                {busy ? "Guardando..." : "Confirmar cambio"}
              </button>
              <button onClick={close} className="btn-cancel" disabled={busy}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}