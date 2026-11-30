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
import { db } from "../config/firebase";

// "YYYY-MM-DD" en hora local a partir de un Timestamp/Date
const toDateKey = (value) => {
  if (!value) return "";
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
};

// Cambia el tipo de crédito ("vendedor" | "empresa") de un pedido.
// Actualiza: el pedido, la cuenta por cobrar (cartera) y la auditoría.
// Solo gerencia. Devuelve { ok: true, warning? } o { ok: false, error }.
export async function changeCreditType({ order, newType, reason, user }) {
  if (user?.role !== "gerencia") {
    return {
      ok: false,
      error: "Solo gerencia puede cambiar el tipo de crédito",
    };
  }
  if (newType !== "vendedor" && newType !== "empresa") {
    return { ok: false, error: "Tipo de crédito no válido" };
  }
  if (!reason || !reason.trim()) {
    return { ok: false, error: "El motivo del cambio es obligatorio" };
  }

  try {
    const orderRef = doc(db, "orders", order.id);
    const snap = await getDoc(orderRef);

    if (!snap.exists()) {
      return { ok: false, error: "El pedido ya no existe" };
    }

    const fresh = snap.data();

    if (fresh.status === "cancelado") {
      return { ok: false, error: "No se puede cambiar un pedido cancelado" };
    }
    if (!fresh.creditType) {
      return { ok: false, error: "Este pedido no tiene tipo de crédito" };
    }
    if (fresh.creditType === newType) {
      return { ok: false, error: "El pedido ya tiene ese tipo de crédito" };
    }

    const before = fresh.creditType;

    // 1) Pedido
    await updateDoc(orderRef, { creditType: newType });

    // 2) Cartera (origin: "vendedor" | "gerencia")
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

    // 3) Auditoría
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

    // 4) Aviso si ese día ya tiene cuadre (no se modifica solo)
    let warning = "";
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
          warning =
            "⚠️ Ese día ya tiene cuadre: sus totales de crédito NO se actualizan solos.";
        }
      }
    } catch (e) {
      console.warn("No se pudo revisar el cuadre:", e);
    }

    return { ok: true, warning };
  } catch (error) {
    console.error("Error cambiando tipo de crédito:", error);
    return { ok: false, error: "No se pudo cambiar el tipo de crédito" };
  }
}
