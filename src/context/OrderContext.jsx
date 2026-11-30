import React, {
  createContext,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import {
  collection,
  addDoc,
  updateDoc,
  doc,
  query,
  orderBy,
  onSnapshot,
  getDocs,
  getDoc,
  where,
  limit,
  startAfter,
  Timestamp,
  runTransaction,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { useToast } from "./ToastContext";
import { reportError as centralReport } from "../utils/errorReporter";
import {
  applyPayment,
  convertToCredit,
  closeReceivableForOrder,
  syncReceivableWithOrder,
  PaymentError,
} from "../utils/paymentService";

export const OrderContext = createContext();

const INITIAL_ORDERS_LIMIT = 30;
const MORE_ORDERS_PAGE_SIZE = 10;
const EXPENSES_DAYS = 30;
const PAYMENTS_LIMIT = 300;

// ==========================================
// UTILIDADES
// ==========================================

const toLocalDate = (value) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
};

const getStartOfDay = (dateObj = new Date()) => {
  const d = toLocalDate(dateObj);
  d.setHours(0, 0, 0, 0);
  return d;
};

const getEndOfDay = (dateObj = new Date()) => {
  const d = toLocalDate(dateObj);
  d.setHours(23, 59, 59, 999);
  return d;
};

const getDateKey = (dateObj = new Date()) => {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const toMillis = (value) => {
  if (!value) return 0;
  if (value.toDate) return value.toDate().getTime();
  const t = new Date(value).getTime();
  return isNaN(t) ? 0 : t;
};

const normalizeItem = (i) => ({
  id: i.id,
  name: i.name,
  price: Number(i.price) || 0,
  qty: Number(i.qty) || 0,
  isFree: i.isFree || false,
  isSpecialPrice: i.isSpecialPrice || false,
});

// ==========================================
// MAYOR NÚMERO DE PEDIDO EXISTENTE
// Solo se usa UNA vez, para sembrar el contador seguro (counters/orders)
// ==========================================
const getMaxNumericId = async () => {
  const q = query(
    collection(db, "orders"),
    orderBy("numericId", "desc"),
    limit(1),
  );
  const snap = await getDocs(q);
  let max = 0;
  snap.forEach((d) => {
    if (d.data().numericId > max) max = d.data().numericId;
  });
  return max;
};

// ==========================================
// AUDITORÍA
// ==========================================
const writeAudit = async ({
  orderId,
  orderNumericId,
  user,
  reason,
  before,
  after,
  changesSummary,
}) => {
  try {
    await addDoc(collection(db, "orderAudits"), {
      orderId,
      orderNumericId: orderNumericId || null,
      user: { id: user.id, name: user.name, role: user.role },
      reason,
      before,
      after,
      changesSummary,
      date: new Date(),
    });
  } catch (error) {
    console.error("Error registrando auditoría:", error);
    throw new Error("No se pudo guardar la auditoría");
  }
};

// ==========================================
// PROVIDER
// ==========================================
export function OrderProvider({ children }) {
  const { addToast } = useToast();

  const [orders, setOrders] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [payments, setPayments] = useState([]);
  const [audits, setAudits] = useState([]);

  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const lastDocRef = useRef(null);

  const locks = useRef(new Set());
  const recentPayments = useRef(new Map());

  // ==========================================
  // Reporte central: toast + registro en errorLogs
  // ==========================================
  const reportError = useCallback((code, message, extra = {}, error) => {
    return centralReport({ code, message, extra, error });
  }, []);

  // Errores de pagos/créditos: los propios traen su código; los demás son de red
  const failWith = (error, fallbackCode, fallbackMessage, extra = {}) => {
    if (error instanceof PaymentError) {
      return reportError(error.code, error.message, {
        ...extra,
        ...(error.extra || {}),
      });
    }
    return reportError(
      fallbackCode,
      fallbackMessage,
      { ...extra, firebaseCode: error?.code, firebaseMsg: error?.message },
      error,
    );
  };

  // ==========================================
  // LISTENER: pedidos (paginado inicial 30)
  // ==========================================
  useEffect(() => {
    const q = query(
      collection(db, "orders"),
      orderBy("createdAt", "desc"),
      limit(INITIAL_ORDERS_LIMIT),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setOrders(list);
        lastDocRef.current = snap.docs[snap.docs.length - 1] || null;
        setHasMoreOrders(snap.docs.length === INITIAL_ORDERS_LIMIT);
      },
      (error) => {
        reportError(
          "ERR-ORD-001",
          "Error al cargar los pedidos en tiempo real",
          { firebaseCode: error.code, firebaseMsg: error.message },
        );
      },
    );

    return () => unsub();
  }, [reportError]);

  // ==========================================
  // LISTENER: auditoría (límite 200)
  // ==========================================
  useEffect(() => {
    const q = query(
      collection(db, "orderAudits"),
      orderBy("date", "desc"),
      limit(200),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setAudits(list);
      },
      (err) => {
        reportError("ERR-ORD-002", "Error al cargar la auditoría de pedidos", {
          firebaseCode: err.code,
        });
      },
    );
    return () => unsub();
  }, [reportError]);

  // ==========================================
  // LISTENER: gastos (solo últimos 30 días, antes leía TODOS)
  // ==========================================
  useEffect(() => {
    const since = new Date();
    since.setDate(since.getDate() - EXPENSES_DAYS);
    since.setHours(0, 0, 0, 0);

    const q = query(
      collection(db, "expenses"),
      where("date", ">=", Timestamp.fromDate(since)),
      orderBy("date", "desc"),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setExpenses(list);
      },
      (err) => {
        reportError("ERR-ORD-003", "Error al cargar los gastos", {
          firebaseCode: err.code,
        });
      },
    );
    return () => unsub();
  }, [reportError]);

  // ==========================================
  // LISTENER: pagos (últimos 300, antes leía TODOS)
  // ==========================================
  useEffect(() => {
    const q = query(
      collection(db, "payments"),
      orderBy("date", "desc"),
      limit(PAYMENTS_LIMIT),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setPayments(list);
      },
      (err) => {
        reportError("ERR-ORD-004", "Error al cargar los pagos", {
          firebaseCode: err.code,
        });
      },
    );
    return () => unsub();
  }, [reportError]);

  // ==========================================
  // CARGAR MÁS PEDIDOS (10 en 10)
  // ==========================================
  const loadMoreOrders = async () => {
    if (loadingMore) return false;
    if (!lastDocRef.current) return false;
    if (!hasMoreOrders) return false;

    setLoadingMore(true);

    try {
      const q = query(
        collection(db, "orders"),
        orderBy("createdAt", "desc"),
        startAfter(lastDocRef.current),
        limit(MORE_ORDERS_PAGE_SIZE),
      );

      const snap = await getDocs(q);

      if (snap.empty) {
        setHasMoreOrders(false);
        setLoadingMore(false);
        addToast("Ya no hay más pedidos antiguos", "info");
        return false;
      }

      const newOrders = [];
      snap.forEach((d) => newOrders.push({ id: d.id, ...d.data() }));

      setOrders((prev) => {
        const existingIds = new Set(prev.map((o) => o.id));
        const filtered = newOrders.filter((o) => !existingIds.has(o.id));
        return [...prev, ...filtered];
      });

      lastDocRef.current = snap.docs[snap.docs.length - 1];

      if (snap.docs.length < MORE_ORDERS_PAGE_SIZE) {
        setHasMoreOrders(false);
      }

      setLoadingMore(false);
      return true;
    } catch (error) {
      setLoadingMore(false);
      reportError(
        "ERR-ORD-005",
        "No se pudieron cargar más pedidos antiguos",
        { firebaseCode: error.code, firebaseMsg: error.message },
        error,
      );
      return false;
    }
  };

  // ==========================================
  // CONSULTAS POR FECHA
  // ==========================================
  const getOrdersBySellerAndDate = async (
    sellerId,
    startDate,
    endDate = startDate,
  ) => {
    if (!sellerId) return [];
    try {
      const start = getStartOfDay(startDate);
      const end = getEndOfDay(endDate);

      const q = query(
        collection(db, "orders"),
        where("sellerId", "==", sellerId),
        where("createdAt", ">=", Timestamp.fromDate(start)),
        where("createdAt", "<=", Timestamp.fromDate(end)),
        orderBy("createdAt", "desc"),
      );

      const snap = await getDocs(q);
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      return list;
    } catch (error) {
      reportError(
        "ERR-ORD-006",
        "No se pudieron cargar los pedidos del vendedor",
        { firebaseCode: error.code, sellerId },
        error,
      );
      return [];
    }
  };

  const getDeliveredOrdersBySellerAndDate = async (
    sellerId,
    startDate,
    endDate = startDate,
  ) => {
    if (!sellerId) return [];
    try {
      const start = getStartOfDay(startDate);
      const end = getEndOfDay(endDate);

      const q = query(
        collection(db, "orders"),
        where("sellerId", "==", sellerId),
        where("createdAt", ">=", Timestamp.fromDate(start)),
        where("createdAt", "<=", Timestamp.fromDate(end)),
        orderBy("createdAt", "desc"),
      );

      const snap = await getDocs(q);
      const list = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.status === "entregado") {
          list.push({ id: d.id, ...data });
        }
      });
      return list;
    } catch (error) {
      reportError(
        "ERR-ORD-007",
        "No se pudieron cargar los pedidos entregados del vendedor",
        { firebaseCode: error.code, sellerId },
        error,
      );
      return [];
    }
  };

  const getAllOrdersByDateRange = async (startDate, endDate = startDate) => {
    try {
      const start = getStartOfDay(startDate);
      const end = getEndOfDay(endDate);

      const q = query(
        collection(db, "orders"),
        where("createdAt", ">=", Timestamp.fromDate(start)),
        where("createdAt", "<=", Timestamp.fromDate(end)),
        orderBy("createdAt", "desc"),
      );

      const snap = await getDocs(q);
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      return list;
    } catch (error) {
      reportError(
        "ERR-ORD-008",
        "No se pudieron cargar los pedidos del rango de fechas",
        { firebaseCode: error.code },
        error,
      );
      return [];
    }
  };

  const getAuditsByOrder = async (orderId) => {
    try {
      const q = query(
        collection(db, "orderAudits"),
        where("orderId", "==", orderId),
        orderBy("date", "desc"),
      );
      const snap = await getDocs(q);
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      return list;
    } catch (error) {
      reportError(
        "ERR-ORD-009",
        "No se pudo cargar la auditoría del pedido",
        { firebaseCode: error.code, orderId },
        error,
      );
      return [];
    }
  };

  // ==========================================
  // CREAR PEDIDO (SIN DUPLICADOS)
  // El ID del documento es el requestId: el mismo guardado repetido
  // produce UN solo pedido. El número sale de un contador transaccional.
  // ==========================================
  const addOrder = async (order, requestId) => {
    if (!requestId) {
      reportError(
        "ERR-ORD-049",
        "Falta el identificador único del pedido. Recarga la página.",
      );
      return null;
    }

    try {
      const orderRef = doc(db, "orders", requestId);
      const counterRef = doc(db, "counters", "orders");

      let seed = 0;
      const counterSnap = await getDoc(counterRef);
      if (!counterSnap.exists()) {
        seed = await getMaxNumericId();
      }

      const result = await runTransaction(db, async (tx) => {
        const existing = await tx.get(orderRef);
        if (existing.exists()) {
          return { id: orderRef.id, ...existing.data(), duplicated: true };
        }

        const counter = await tx.get(counterRef);
        const last = counter.exists() ? Number(counter.data().last) || 0 : seed;
        const numericId = last + 1;
        const now = new Date();

        const orderData = {
          ...order,
          numericId,
          createdAt: now,
          timestamps: { preparacion: now },
          paymentStatus: "pendiente",
          paymentMethod: null,
          paymentProof: null,
          creditType: null,
          totalPaid: 0,
          requestId,
        };

        tx.set(counterRef, { last: numericId });
        tx.set(orderRef, orderData);

        return { id: orderRef.id, ...orderData, duplicated: false };
      });

      return result;
    } catch (error) {
      reportError(
        "ERR-ORD-010",
        "No se pudo guardar el pedido. Revisa tu conexión y vuelve a pulsar Guardar: no se duplicará.",
        { firebaseCode: error.code, firebaseMsg: error.message },
        error,
      );
      return null;
    }
  };

  // ==========================================
  // Busca el pedido en memoria; si no está, lo trae de Firestore
  // ==========================================
  const findOrder = async (orderId) => {
    const local = orders.find((o) => o.id === orderId);
    if (local) return local;
    try {
      const snap = await getDoc(doc(db, "orders", orderId));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  };

  // ==========================================
  // REGISTRAR PAGO (transacción: pago + pedido + cartera)
  // ==========================================
  const registerPayment = async (
    orderId,
    amount,
    paymentMethod,
    paymentProof,
    comment,
    user,
    requestId = null,
  ) => {
    const lockKey = `pay:${orderId}`;
    const dupKey = `${orderId}|${Number(amount)}|${paymentMethod}`;

    if (locks.current.has(lockKey)) {
      reportError(
        "ERR-ORD-051",
        "Ya se está registrando un pago de este pedido. Espera unos segundos.",
        { orderId },
      );
      return false;
    }

    const lastSame = recentPayments.current.get(dupKey) || 0;
    if (Date.now() - lastSame < 6000) {
      reportError(
        "ERR-ORD-052",
        "Acabas de registrar este mismo pago. Revisa el historial antes de repetirlo.",
        { orderId, amount },
      );
      return false;
    }

    locks.current.add(lockKey);

    try {
      const result = await applyPayment({
        orderId,
        amount,
        method: paymentMethod,
        proof: paymentProof,
        comment,
        user,
        requestId,
      });

      recentPayments.current.set(dupKey, Date.now());

      if (result.duplicated) {
        addToast("✅ Este pago ya estaba registrado. No se duplicó.", "success");
        return true;
      }

      addToast(
        result.fullyPaid
          ? "✅ Pedido pagado completamente"
          : `✅ Abono de $${Number(amount).toLocaleString()} registrado. Saldo: $${result.remainingAfter.toLocaleString()}`,
        "success",
      );
      return true;
    } catch (error) {
      failWith(
        error,
        "ERR-ORD-020",
        "Error de conexión al registrar el pago",
        { orderId },
      );
      return false;
    } finally {
      locks.current.delete(lockKey);
    }
  };

  // ==========================================
  // CONVERTIR A CRÉDITO (transacción: pedido + cuenta por cobrar única)
  // ==========================================
  const convertOrderToCredit = async (orderId, creditType, user) => {
    const lockKey = `credit:${orderId}`;
    if (locks.current.has(lockKey)) {
      reportError(
        "ERR-ORD-051",
        "Este pedido ya se está procesando. Espera unos segundos.",
        { orderId },
      );
      return false;
    }
    locks.current.add(lockKey);

    try {
      const result = await convertToCredit({ orderId, creditType, user });
      addToast(
        `✅ Pedido marcado como crédito ${creditType}. Saldo: $${result.remaining.toLocaleString()}`,
        "success",
      );
      return true;
    } catch (error) {
      failWith(
        error,
        "ERR-ORD-028",
        "Error al marcar el pedido como crédito",
        { orderId, creditType },
      );
      return false;
    } finally {
      locks.current.delete(lockKey);
    }
  };

  // ==========================================
  // EDITAR PEDIDO CON AUDITORÍA
  // ==========================================
  const updateOrderWithAudit = async ({
    orderId,
    user,
    reason,
    newItems,
    newSellerId,
    newSellerName,
    newClientId,
    newClientData,
    newPaymentMethod,
    newTotalPaid,
    productCtx,
    returnStockFromOrder,
  }) => {
    if (!user) {
      reportError("ERR-ORD-029", "Usuario no válido");
      return false;
    }

    if (user.role !== "gerencia" && user.role !== "planta") {
      reportError(
        "ERR-ORD-030",
        "Solo gerencia y planta pueden editar pedidos",
      );
      return false;
    }

    if (!reason || !reason.trim()) {
      reportError(
        "ERR-ORD-031",
        "El motivo de la modificación es obligatorio",
      );
      return false;
    }

    const order = await findOrder(orderId);
    if (!order) {
      reportError("ERR-ORD-032", "Pedido no encontrado");
      return false;
    }

    if (order.status === "cancelado") {
      reportError("ERR-ORD-033", "No se puede editar un pedido cancelado");
      return false;
    }

    try {
      const orderRef = doc(db, "orders", orderId);
      const freshSnap = await getDoc(orderRef);

      if (!freshSnap.exists()) {
        reportError("ERR-ORD-034", "El pedido ya no existe");
        return false;
      }

      const freshOrder = freshSnap.data();
      const updates = {};
      const changes = [];

      if (newItems && Array.isArray(newItems)) {
        const oldItems = freshOrder.items || [];
        const normalizedOld = oldItems.map(normalizeItem);
        const normalizedNew = newItems.map(normalizeItem);

        const oldTotal = freshOrder.total || 0;
        const newTotal = normalizedNew.reduce(
          (acc, i) => acc + i.price * i.qty,
          0,
        );

        if (JSON.stringify(normalizedOld) !== JSON.stringify(normalizedNew)) {
          updates.items = normalizedNew;
          updates.total = newTotal;
          changes.push({
            field: "items",
            before: oldItems,
            after: normalizedNew,
          });
          changes.push({
            field: "total",
            before: oldTotal,
            after: newTotal,
          });

          if (productCtx) {
            if (oldItems.length > 0 && returnStockFromOrder) {
              await returnStockFromOrder(
                oldItems.map((i) => ({ id: i.id, name: i.name, qty: i.qty })),
                user,
              );
            }
            if (normalizedNew.length > 0 && productCtx.reduceStockForOrder) {
              await productCtx.reduceStockForOrder(
                normalizedNew.map((i) => ({
                  id: i.id,
                  name: i.name,
                  qty: i.qty,
                })),
                user,
              );
            }
          }
        }
      }

      if (newSellerId && newSellerId !== freshOrder.sellerId) {
        updates.sellerId = newSellerId;
        updates.sellerName = newSellerName || "—";
        changes.push({
          field: "sellerId",
          before: freshOrder.sellerId,
          after: newSellerId,
        });
        changes.push({
          field: "sellerName",
          before: freshOrder.sellerName,
          after: newSellerName,
        });
      }

      if (newClientId && newClientId !== freshOrder.clientId) {
        updates.clientId = newClientId;
        if (newClientData) {
          updates.clientData = newClientData;
          updates.client = newClientData.name || freshOrder.client;
        }
        changes.push({
          field: "clientId",
          before: freshOrder.clientId,
          after: newClientId,
        });
      }

      if (newPaymentMethod && newPaymentMethod !== freshOrder.paymentMethod) {
        updates.paymentMethod = newPaymentMethod;
        changes.push({
          field: "paymentMethod",
          before: freshOrder.paymentMethod,
          after: newPaymentMethod,
        });
      }

      if (
        newTotalPaid !== undefined &&
        Number(newTotalPaid) !== (freshOrder.totalPaid || 0)
      ) {
        const totalFinal =
          updates.total !== undefined ? updates.total : freshOrder.total || 0;
        const paidFinal = Number(newTotalPaid);
        const statusFinal =
          paidFinal <= 0
            ? "pendiente"
            : paidFinal >= totalFinal
              ? "pagado"
              : "credito";

        updates.totalPaid = paidFinal;
        updates.paymentStatus = statusFinal;
        changes.push({
          field: "totalPaid",
          before: freshOrder.totalPaid || 0,
          after: paidFinal,
        });
        changes.push({
          field: "paymentStatus",
          before: freshOrder.paymentStatus,
          after: statusFinal,
        });
      }

      if (Object.keys(updates).length === 0) {
        reportError("ERR-ORD-035", "No hay cambios para guardar");
        return false;
      }

      await updateDoc(orderRef, updates);

      // Cartera queda alineada con el nuevo total / pagado
      if (updates.total !== undefined || updates.totalPaid !== undefined) {
        try {
          await syncReceivableWithOrder(orderId, {
            total:
              updates.total !== undefined
                ? updates.total
                : freshOrder.total || 0,
            totalPaid:
              updates.totalPaid !== undefined
                ? updates.totalPaid
                : freshOrder.totalPaid || 0,
          });
        } catch (syncError) {
          console.warn("No se pudo alinear la cartera:", syncError);
          addToast(
            "⚠️ El pedido se editó, pero no se pudo actualizar Cartera. Revísala.",
            "warning",
          );
        }
      }

      await writeAudit({
        orderId,
        orderNumericId: freshOrder.numericId,
        user,
        reason: reason.trim(),
        before: {
          items: freshOrder.items,
          total: freshOrder.total,
          sellerId: freshOrder.sellerId,
          sellerName: freshOrder.sellerName,
          clientId: freshOrder.clientId,
          clientData: freshOrder.clientData,
          paymentMethod: freshOrder.paymentMethod,
          totalPaid: freshOrder.totalPaid,
          paymentStatus: freshOrder.paymentStatus,
        },
        after: updates,
        changesSummary: changes,
      });

      addToast("✅ Pedido actualizado y auditado", "success");
      return true;
    } catch (error) {
      reportError(
        "ERR-ORD-036",
        "Error al editar el pedido",
        { firebaseCode: error.code, firebaseMsg: error.message, orderId },
        error,
      );
      return false;
    }
  };

  // ==========================================
  // HELPERS DE PAGOS Y CRÉDITOS
  // ==========================================
  const getPaymentsByOrder = (orderId) => {
    return payments
      .filter((p) => p.orderId === orderId)
      .sort((a, b) => toMillis(b.date) - toMillis(a.date));
  };

  const getActiveCredits = () => {
    return orders
      .filter(
        (o) =>
          o.paymentStatus === "credito" && (o.totalPaid || 0) < (o.total || 0),
      )
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  };

  const getCreditSummaryBySeller = () => {
    const summary = {};
    orders.forEach((order) => {
      if (
        order.paymentStatus === "credito" &&
        (order.totalPaid || 0) < (order.total || 0)
      ) {
        const sellerName = order.sellerName;
        if (!summary[sellerName]) {
          summary[sellerName] = { totalDebt: 0, credits: [] };
        }
        const remaining = (order.total || 0) - (order.totalPaid || 0);
        summary[sellerName].totalDebt += remaining;
        summary[sellerName].credits.push({
          ...order,
          remainingDebt: remaining,
        });
      }
    });
    return summary;
  };

  // ==========================================
  // GASTOS
  // ==========================================
  const addExpense = async (
    sellerId,
    sellerName,
    concept,
    amount,
    category,
    comment,
    receipt,
  ) => {
    if (!concept || !amount || !category) {
      reportError("ERR-ORD-037", "Completa los campos requeridos del gasto");
      return false;
    }

    try {
      const expenseData = {
        sellerId,
        sellerName: sellerName || "Desconocido",
        concept,
        amount: Number(amount),
        category,
        comment: comment || "",
        receipt: receipt || null,
        date: new Date(),
      };

      await addDoc(collection(db, "expenses"), expenseData);
      addToast("✅ Gasto registrado correctamente", "success");
      return true;
    } catch (error) {
      reportError(
        "ERR-ORD-038",
        "Error al registrar el gasto",
        { firebaseCode: error.code, firebaseMsg: error.message },
        error,
      );
      return false;
    }
  };

  const getExpenses = async (filters = {}) => {
    try {
      let q;

      if (filters.sellerId) {
        q = query(
          collection(db, "expenses"),
          where("sellerId", "==", filters.sellerId),
        );
      } else {
        q = query(collection(db, "expenses"), orderBy("date", "desc"));
      }

      if (filters.startDate) {
        q = query(q, where("date", ">=", filters.startDate));
      }
      if (filters.endDate) {
        q = query(q, where("date", "<=", filters.endDate));
      }

      const querySnapshot = await getDocs(q);
      const list = [];
      querySnapshot.forEach((d) => {
        list.push({ id: d.id, ...d.data() });
      });

      if (filters.sellerId) {
        list.sort((a, b) => toMillis(b.date) - toMillis(a.date));
      }

      return list;
    } catch (error) {
      reportError(
        "ERR-ORD-039",
        "Error al obtener los gastos",
        { firebaseCode: error.code },
        error,
      );
      return [];
    }
  };

  const getAllExpensesGrouped = () => {
    const grouped = {};
    expenses.forEach((expense) => {
      if (!grouped[expense.sellerId]) {
        grouped[expense.sellerId] = {
          sellerName: expense.sellerName,
          total: 0,
          expenses: [],
        };
      }
      grouped[expense.sellerId].total += expense.amount || 0;
      grouped[expense.sellerId].expenses.push(expense);
    });
    return grouped;
  };

  // ==========================================
  // UPDATE STATUS (con locks)
  // ==========================================
  const updateStatus = async (id, newStatus, role) => {
    if (locks.current.has(id)) {
      reportError(
        "ERR-ORD-040",
        "Este pedido ya está siendo procesado. Espera 2 segundos e intenta de nuevo.",
      );
      return false;
    }

    locks.current.add(id);

    const timeoutId = setTimeout(() => {
      console.warn("Timeout de seguridad: liberando lock del pedido", id);
      locks.current.delete(id);
    }, 5000);

    try {
      const order = await findOrder(id);
      if (!order) {
        reportError("ERR-ORD-041", "Pedido no encontrado");
        return false;
      }

      const current = order.status;
      const ts = order.timestamps || {};
      let update = {};

      if (current === "preparacion" && newStatus === "reparto") {
        update = {
          status: "reparto",
          timestamps: { ...ts, reparto: new Date() },
        };
      } else if (current === "reparto" && newStatus === "entregado") {
        update = {
          status: "entregado",
          timestamps: { ...ts, entregado: new Date() },
        };
      } else if (role !== "vendedor") {
        if (current === "reparto" && newStatus === "preparacion") {
          // eslint-disable-next-line no-unused-vars
          const { reparto, entregado, ...rest } = ts;
          update = { status: "preparacion", timestamps: rest };
        } else if (current === "entregado" && newStatus === "reparto") {
          // eslint-disable-next-line no-unused-vars
          const { entregado, ...rest } = ts;
          update = { status: "reparto", timestamps: rest };
        }
      }

      if (Object.keys(update).length === 0) {
        reportError(
          "ERR-ORD-042",
          "No se puede aplicar ese cambio de estado al pedido",
        );
        return false;
      }

      await updateDoc(doc(db, "orders", id), update);
      return true;
    } catch (error) {
      reportError(
        "ERR-ORD-043",
        "Error de conexión al cambiar el estado",
        {
          firebaseCode: error.code,
          firebaseMsg: error.message,
          orderId: id,
          newStatus,
        },
        error,
      );
      return false;
    } finally {
      clearTimeout(timeoutId);
      setTimeout(() => locks.current.delete(id), 300);
    }
  };

  // ==========================================
  // CANCELAR PEDIDO
  // (la confirmación ya la pide OrderCard: aquí NO se vuelve a preguntar)
  // ==========================================
  const cancelOrder = async (id, user, productCtx) => {
    try {
      const order = await findOrder(id);
      if (!order) {
        reportError("ERR-ORD-044", "Pedido no encontrado");
        return false;
      }

      if (order.status === "entregado") {
        reportError("ERR-ORD-045", "No se puede cancelar un pedido entregado");
        return false;
      }

      if (order.status === "cancelado") {
        reportError("ERR-ORD-046", "Este pedido ya está cancelado");
        return false;
      }

      const isSellerOrder = !!order.sellerId;

      if (!isSellerOrder && order.items && productCtx) {
        try {
          await productCtx.returnStockFromOrder(order.items, user);
        } catch (stockError) {
          reportError(
            "ERR-ORD-047",
            "No se pudo devolver el stock del pedido cancelado",
            { firebaseCode: stockError.code },
            stockError,
          );
        }
      }

      await updateDoc(doc(db, "orders", id), {
        status: "cancelado",
        timestamps: {
          ...(order.timestamps || {}),
          cancelado: new Date(),
        },
      });

      // Si estaba a crédito, su cuenta por cobrar deja de contar en Cartera
      try {
        await closeReceivableForOrder(id);
      } catch (recError) {
        console.warn("No se pudo cerrar la cuenta por cobrar:", recError);
        addToast(
          "⚠️ El pedido se canceló, pero su cuenta en Cartera sigue abierta. Revísala.",
          "warning",
        );
      }

      addToast(
        isSellerOrder
          ? "✅ Pedido cancelado. Los productos vuelven al tablero."
          : "✅ Pedido cancelado. Stock devuelto.",
        "success",
      );
      return true;
    } catch (error) {
      reportError(
        "ERR-ORD-048",
        "Error al cancelar el pedido",
        { firebaseCode: error.code, firebaseMsg: error.message, orderId: id },
        error,
      );
      return false;
    }
  };

  return (
    <OrderContext.Provider
      value={{
        orders,
        expenses,
        payments,
        audits,
        hasMoreOrders,
        loadingMore,
        loadMoreOrders,
        addOrder,
        updateStatus,
        cancelOrder,
        addExpense,
        getExpenses,
        getAllExpensesGrouped,
        registerPayment,
        convertOrderToCredit,
        updateOrderWithAudit,
        getPaymentsByOrder,
        getActiveCredits,
        getCreditSummaryBySeller,
        getOrdersBySellerAndDate,
        getDeliveredOrdersBySellerAndDate,
        getAllOrdersByDateRange,
        getAuditsByOrder,
        getDateKey,
      }}
    >
      {children}
    </OrderContext.Provider>
  );
}