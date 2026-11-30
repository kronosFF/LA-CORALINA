// 📁 src/utils/paymentService.js
// Pagos y créditos SEGUROS: cada operación es UNA transacción de Firestore
// que lee el pedido y la cuenta por cobrar, valida y escribe todo junto
// (pago + pedido + cartera). Dos clics o dos usuarios a la vez no pueden
// pasar la misma validación.
//
// - La cuenta por cobrar de un pedido nuevo usa como ID el ID del pedido,
//   así NUNCA se crean dos.
// - Si se pasa requestId, el pago usa ese ID: reenviarlo no lo duplica.

import {
  collection,
  doc,
  getDocs,
  query,
  where,
  limit,
  runTransaction,
  updateDoc,
  arrayUnion,
} from "firebase/firestore";
import { db } from "../config/firebase";

export class PaymentError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
    this.extra = extra;
  }
}

const money = (n) => `$${Number(n || 0).toLocaleString()}`;

const dateKey = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

// Busca la cuenta por cobrar de un pedido (puede tener ID aleatorio si es antigua)
const findReceivableRef = async (orderId) => {
  const snap = await getDocs(
    query(
      collection(db, "receivables"),
      where("orderId", "==", orderId),
      limit(1),
    ),
  );
  return snap.empty ? null : snap.docs[0].ref;
};

export const buildReceivableData = (
  order,
  orderId,
  creditType,
  balance,
  totalPaid,
  firstPayment = null,
) => {
  const now = new Date();
  const due = new Date(now);
  due.setDate(due.getDate() + 30);

  const createdAt = order.createdAt?.toDate
    ? order.createdAt.toDate()
    : order.createdAt || now;

  return {
    clientId: order.clientId || order.clientData?.id || null,
    clientName: order.clientData?.name || order.client || "—",
    clientPhone: order.clientData?.phone || "",
    sellerId: order.sellerId || null,
    sellerName: order.sellerName || "—",
    origin: creditType === "empresa" ? "gerencia" : "vendedor",
    orderId,
    orderNumericId: order.numericId || null,
    orderDate: dateKey(createdAt),
    totalOriginal: order.total || 0,
    totalPaid,
    balance,
    status: "pendiente",
    dueDate: due,
    dueDateKey: dateKey(due),
    paymentHistory: firstPayment ? [firstPayment] : [],
    createdAt: now,
    updatedAt: now,
  };
};

const assertCanOperate = (order, user, code) => {
  const isOwner = user.role === "vendedor" && order.sellerId === user.id;
  const isAdmin = user.role === "gerencia" || user.role === "planta";
  if (!isOwner && !isAdmin) {
    throw new PaymentError(
      code,
      "Solo el vendedor del pedido o gerencia/planta pueden realizar esta acción",
    );
  }
};

// ==========================================
// REGISTRAR PAGO / ABONO
// ==========================================
export async function applyPayment({
  orderId,
  amount,
  method,
  proof = null,
  comment = "",
  user,
  requestId = null,
  receivableId = null,
}) {
  const value = Number(amount);
  if (!value || value <= 0) {
    throw new PaymentError("ERR-ORD-011", "El monto ingresado no es válido");
  }
  if (!user) {
    throw new PaymentError(
      "ERR-ORD-012",
      "Usuario no válido para registrar el pago",
    );
  }

  const orderRef = doc(db, "orders", orderId);
  const paymentRef = requestId
    ? doc(db, "payments", requestId)
    : doc(collection(db, "payments"));

  let recRef;
  if (receivableId) {
    recRef = doc(db, "receivables", receivableId);
  } else {
    recRef =
      (await findReceivableRef(orderId)) || doc(db, "receivables", orderId);
  }

  return runTransaction(db, async (tx) => {
    // ---- LECTURAS ----
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new PaymentError(
        "ERR-ORD-017",
        "El pedido ya no existe en la base de datos",
      );
    }
    const recSnap = await tx.get(recRef);
    const paySnap = requestId ? await tx.get(paymentRef) : null;

    if (paySnap && paySnap.exists()) {
      return { duplicated: true, fullyPaid: false, remainingAfter: 0 };
    }

    const order = orderSnap.data();

    if (order.status === "cancelado") {
      throw new PaymentError(
        "ERR-ORD-050",
        "No se puede registrar un pago en un pedido cancelado",
      );
    }

    assertCanOperate(order, user, "ERR-ORD-014");

    const total = order.total || 0;
    const paidBefore = order.totalPaid || 0;
    const remaining = total - paidBefore;

    if (remaining <= 0) {
      throw new PaymentError(
        "ERR-ORD-015",
        "Este pedido ya está pagado completamente. Recarga la página.",
      );
    }
    if (value > remaining) {
      throw new PaymentError(
        "ERR-ORD-016",
        `El monto (${money(value)}) supera el saldo pendiente (${money(remaining)})`,
      );
    }

    const newPaid = paidBefore + value;
    const fullyPaid = newPaid >= total;
    const balance = Math.max(0, total - newPaid);
    const now = new Date();

    // ---- ESCRITURAS ----
    tx.set(paymentRef, {
      orderId,
      orderNumericId: order.numericId || null,
      amount: value,
      paymentMethod: method,
      paymentProof: proof || null,
      comment: comment || "",
      date: now,
      previousTotalPaid: paidBefore,
      newTotalPaid: newPaid,
      registeredBy: { id: user.id, name: user.name, role: user.role },
      requestId: requestId || null,
    });

    tx.update(orderRef, {
      totalPaid: newPaid,
      paymentStatus: fullyPaid ? "pagado" : "credito",
      paymentMethod: method,
      lastPaymentDate: now,
      creditType: fullyPaid
        ? order.creditType || null
        : order.creditType || "vendedor",
    });

    const historyEntry = {
      amount: value,
      method: method || "efectivo",
      receivedBy: user.name || "—",
      receivedById: user.id || null,
      notes: comment || "",
      date: now,
    };

    if (recSnap.exists()) {
      tx.update(recRef, {
        totalOriginal: total,
        totalPaid: newPaid,
        balance,
        status: balance <= 0 ? "pagado" : "pendiente",
        paymentHistory: arrayUnion(historyEntry),
        updatedAt: now,
      });
    } else if (!fullyPaid) {
      tx.set(
        recRef,
        buildReceivableData(
          order,
          orderId,
          order.creditType || "vendedor",
          balance,
          newPaid,
          historyEntry,
        ),
      );
    }

    return { duplicated: false, fullyPaid, remainingAfter: balance, newPaid };
  });
}

// ==========================================
// DEJAR PEDIDO A CRÉDITO
// ==========================================
export async function convertToCredit({ orderId, creditType, user }) {
  if (!creditType) {
    throw new PaymentError(
      "ERR-ORD-021",
      "Debes seleccionar un tipo de crédito (vendedor o empresa)",
    );
  }
  if (!user) {
    throw new PaymentError("ERR-ORD-023", "Usuario no válido");
  }

  const orderRef = doc(db, "orders", orderId);
  const recRef =
    (await findReceivableRef(orderId)) || doc(db, "receivables", orderId);

  return runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new PaymentError("ERR-ORD-025", "El pedido ya no existe");
    }
    const recSnap = await tx.get(recRef);
    const order = orderSnap.data();

    if (order.status === "cancelado") {
      throw new PaymentError(
        "ERR-ORD-050",
        "No se puede dejar a crédito un pedido cancelado",
      );
    }

    assertCanOperate(order, user, "ERR-ORD-024");

    const total = order.total || 0;
    const paid = order.totalPaid || 0;
    const remaining = total - paid;

    if (remaining <= 0) {
      throw new PaymentError(
        "ERR-ORD-026",
        "Este pedido ya está pagado completamente. No se puede marcar como crédito.",
      );
    }
    if (order.paymentStatus === "credito") {
      throw new PaymentError(
        "ERR-ORD-027",
        "Este pedido ya está marcado como crédito",
      );
    }

    const now = new Date();

    tx.update(orderRef, {
      paymentStatus: "credito",
      creditType,
      lastPaymentDate: now,
    });

    if (recSnap.exists()) {
      tx.update(recRef, {
        totalOriginal: total,
        totalPaid: paid,
        balance: remaining,
        origin: creditType === "empresa" ? "gerencia" : "vendedor",
        status: "pendiente",
        updatedAt: now,
      });
    } else {
      tx.set(
        recRef,
        buildReceivableData(order, orderId, creditType, remaining, paid),
      );
    }

    return { remaining };
  });
}

// Al cancelar un pedido, su cuenta por cobrar deja de contar en Cartera
export async function closeReceivableForOrder(orderId) {
  const snap = await getDocs(
    query(collection(db, "receivables"), where("orderId", "==", orderId)),
  );
  await Promise.all(
    snap.docs.map((d) =>
      updateDoc(d.ref, {
        status: "cancelado",
        balance: 0,
        updatedAt: new Date(),
      }),
    ),
  );
}

// Cuando gerencia/planta edita total o pagado de un pedido, Cartera se alinea
export async function syncReceivableWithOrder(orderId, { total, totalPaid }) {
  const ref = await findReceivableRef(orderId);
  if (!ref) return;
  const balance = Math.max(0, (total || 0) - (totalPaid || 0));
  await updateDoc(ref, {
    totalOriginal: total || 0,
    totalPaid: totalPaid || 0,
    balance,
    status: balance <= 0 ? "pagado" : "pendiente",
    updatedAt: new Date(),
  });
}