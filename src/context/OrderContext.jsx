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
  arrayUnion,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { useToast } from "./ToastContext";

export const OrderContext = createContext();

const INITIAL_ORDERS_LIMIT = 30;
const MORE_ORDERS_PAGE_SIZE = 10;

// ==========================================
// UTILIDADES
// ==========================================

// Convierte "YYYY-MM-DD" a fecha LOCAL (no UTC) y deja pasar Date/Timestamp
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

// Normaliza un item de pedido para comparar/guardar de forma consistente
const normalizeItem = (i) => ({
  id: i.id,
  name: i.name,
  price: Number(i.price) || 0,
  qty: Number(i.qty) || 0,
  isFree: i.isFree || false,
  isSpecialPrice: i.isSpecialPrice || false,
});

// ==========================================
// HELPER: Emitir error reportable
// ==========================================
const buildError = (code, message, extra = {}) => ({
  code,
  message,
  extra,
  timestamp: new Date().toISOString(),
});

// ==========================================
// CREAR RECEIVABLE (cuenta por cobrar)
// ==========================================
const createReceivable = async (order, seller, creditType, balance) => {
  if (!balance || balance <= 0) return null;

  const now = new Date();
  const dueDate = new Date(now);
  dueDate.setDate(dueDate.getDate() + 30);

  const createdAt = order.createdAt?.toDate
    ? order.createdAt.toDate()
    : order.createdAt || now;

  const data = {
    clientId: order.clientId || order.clientData?.id || null,
    clientName: order.clientData?.name || order.client || "—",
    clientPhone: order.clientData?.phone || "",
    sellerId: seller?.id || order.sellerId || null,
    sellerName: seller?.name || order.sellerName || "—",
    origin: creditType === "empresa" ? "gerencia" : "vendedor",
    orderId: order.id || null,
    orderNumericId: order.numericId || null,
    orderDate: getDateKey(createdAt),
    totalOriginal: order.total || 0,
    totalPaid: order.totalPaid || 0,
    balance: balance,
    status: "pendiente",
    dueDate: dueDate,
    dueDateKey: getDateKey(dueDate),
    paymentHistory: [],
    createdAt: now,
    updatedAt: now,
  };

  const ref = await addDoc(collection(db, "receivables"), data);
  return { id: ref.id, ...data };
};

// ==========================================
// SIGUIENTE ID NUMÉRICO
// ==========================================
const getNextNumericId = async () => {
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
  return max + 1;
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

  // ==========================================
  // Helper para emitir errores como Toast
  // ==========================================
  const reportError = useCallback(
    (code, message, extra = {}) => {
      const err = buildError(code, message, extra);
      console.error(`[${code}] ${message}`, extra);
      addToast(`❌ ${message} (Código: ${code})`, "error");
      return err;
    },
    [addToast],
  );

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ==========================================
  // LISTENER: gastos
  // ==========================================
  useEffect(() => {
    const q = query(collection(db, "expenses"), orderBy("date", "desc"));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ==========================================
  // LISTENER: pagos
  // ==========================================
  useEffect(() => {
    const q = query(collection(db, "payments"), orderBy("date", "desc"));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ==========================================
  // ⭐ CARGAR MÁS PEDIDOS (10 en 10 desde Firestore)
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
      reportError("ERR-ORD-009", "No se pudo cargar la auditoría del pedido", {
        firebaseCode: error.code,
        orderId,
      });
      return [];
    }
  };

  // ==========================================
  // CREAR PEDIDO
  // ==========================================
  const addOrder = async (order) => {
    try {
      const numericId = await getNextNumericId();

      const orderData = {
        ...order,
        numericId,
        createdAt: new Date(),
        timestamps: { preparacion: new Date() },
        paymentStatus: "pendiente",
        paymentMethod: null,
        paymentProof: null,
        creditType: null,
        totalPaid: 0,
      };

      const docRef = await addDoc(collection(db, "orders"), orderData);
      return { id: docRef.id, ...orderData };
    } catch (error) {
      reportError("ERR-ORD-010", "No se pudo crear el pedido", {
        firebaseCode: error.code,
      });
      return null;
    }
  };

  // ==========================================
  // Busca el pedido en memoria; si no está
  // (más de 30 pedidos atrás), lo trae de Firestore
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
  // REGISTRAR PAGO
  // ==========================================
  const registerPayment = async (
    orderId,
    amount,
    paymentMethod,
    paymentProof,
    comment,
    user,
  ) => {
    if (!amount || amount <= 0) {
      reportError("ERR-ORD-011", "El monto ingresado no es válido");
      return false;
    }

    if (!user) {
      reportError("ERR-ORD-012", "Usuario no válido para registrar el pago");
      return false;
    }

    const order = await findOrder(orderId);
    if (!order) {
      reportError("ERR-ORD-013", "Pedido no encontrado");
      return false;
    }

    const isOwner = user.role === "vendedor" && order.sellerId === user.id;
    const isAdmin = user.role === "gerencia" || user.role === "planta";
    if (!isOwner && !isAdmin) {
      reportError(
        "ERR-ORD-014",
        "Solo el vendedor del pedido o gerencia/planta pueden registrar pagos",
      );
      return false;
    }

    const localRemaining = (order.total || 0) - (order.totalPaid || 0);
    if (localRemaining <= 0) {
      reportError("ERR-ORD-015", "Este pedido ya está pagado completamente");
      return false;
    }
    if (amount > localRemaining) {
      reportError(
        "ERR-ORD-016",
        `El monto ($${amount.toLocaleString()}) supera el saldo pendiente ($${localRemaining.toLocaleString()})`,
      );
      return false;
    }

    try {
      const orderRef = doc(db, "orders", orderId);
      const freshSnap = await getDoc(orderRef);

      if (!freshSnap.exists()) {
        reportError(
          "ERR-ORD-017",
          "El pedido ya no existe en la base de datos",
        );
        return false;
      }

      const freshOrder = freshSnap.data();
      const freshTotal = freshOrder.total || 0;
      const freshTotalPaid = freshOrder.totalPaid || 0;
      const freshRemaining = freshTotal - freshTotalPaid;

      if (freshRemaining <= 0) {
        reportError(
          "ERR-ORD-018",
          "Este pedido ya fue pagado completamente por otro usuario. Recarga la página.",
        );
        return false;
      }

      if (amount > freshRemaining) {
        reportError(
          "ERR-ORD-019",
          `El saldo cambió mientras registrabas el pago. Saldo actual: $${freshRemaining.toLocaleString()}`,
        );
        return false;
      }

      const newTotalPaid = freshTotalPaid + amount;
      const isFullyPaid = newTotalPaid >= freshTotal;
      const remainingAfter = freshTotal - newTotalPaid;

      // 1) Registro del pago
      await addDoc(collection(db, "payments"), {
        orderId,
        orderNumericId: freshOrder.numericId,
        amount: Number(amount),
        paymentMethod,
        paymentProof: paymentProof || null,
        comment: comment || "",
        date: new Date(),
        previousTotalPaid: freshTotalPaid,
        newTotalPaid,
        registeredBy: { id: user.id, name: user.name, role: user.role },
      });

      // 2) Actualizar el pedido
      await updateDoc(orderRef, {
        totalPaid: newTotalPaid,
        paymentStatus: isFullyPaid ? "pagado" : "credito",
        paymentMethod,
        lastPaymentDate: new Date(),
        creditType: !isFullyPaid
          ? freshOrder.creditType || "vendedor"
          : freshOrder.creditType || null,
      });

      // 3) Sincronizar cartera SIN duplicar
      try {
        const recSnap = await getDocs(
          query(
            collection(db, "receivables"),
            where("orderId", "==", orderId),
            limit(1),
          ),
        );

        if (!recSnap.empty) {
          const recDoc = recSnap.docs[0];
          const rec = recDoc.data();
          const recPaidBefore = rec.totalPaid || 0;
          const newBalance = Math.max(0, freshTotal - newTotalPaid);

          const recUpdates = {
            totalPaid: newTotalPaid,
            balance: newBalance,
            status: newBalance <= 0 ? "pagado" : "pendiente",
            updatedAt: new Date(),
          };

          // Solo agrega historial si la cartera aún no reflejaba este abono
          const diff = newTotalPaid - recPaidBefore;
          if (diff > 0) {
            recUpdates.paymentHistory = arrayUnion({
              amount: Number(diff),
              method: paymentMethod || "efectivo",
              receivedBy: user.name || "—",
              receivedById: user.id || null,
              notes: comment || "",
              date: new Date(),
            });
          }

          await updateDoc(recDoc.ref, recUpdates);
        } else if (!isFullyPaid && remainingAfter > 0) {
          const existingCreditType = freshOrder.creditType || "vendedor";
          await createReceivable(
            { ...freshOrder, id: orderId, totalPaid: newTotalPaid },
            { id: freshOrder.sellerId, name: freshOrder.sellerName },
            existingCreditType,
            remainingAfter,
          );
        }
      } catch (recError) {
        console.error("Error sincronizando cartera:", recError);
        addToast(
          "⚠️ El pago se registró, pero no se pudo sincronizar la cartera",
          "error",
        );
      }

      addToast(
        isFullyPaid
          ? "✅ Pedido pagado completamente"
          : `✅ Abono de $${amount.toLocaleString()} registrado. Saldo: $${remainingAfter.toLocaleString()}`,
        "success",
      );
      return true;
    } catch (error) {
      reportError("ERR-ORD-020", "Error de conexión al registrar el pago", {
        firebaseCode: error.code,
        firebaseMsg: error.message,
        orderId,
      });
      return false;
    }
  };

  // ==========================================
  // CONVERTIR A CRÉDITO
  // ==========================================
  const convertOrderToCredit = async (orderId, creditType, user) => {
    if (!creditType) {
      reportError(
        "ERR-ORD-021",
        "Debes seleccionar un tipo de crédito (vendedor o empresa)",
      );
      return false;
    }

    const order = await findOrder(orderId);
    if (!order) {
      reportError("ERR-ORD-022", "Pedido no encontrado");
      return false;
    }

    if (!user) {
      reportError("ERR-ORD-023", "Usuario no válido");
      return false;
    }

    const isOwner = user.role === "vendedor" && order.sellerId === user.id;
    const isAdmin = user.role === "gerencia" || user.role === "planta";
    if (!isOwner && !isAdmin) {
      reportError(
        "ERR-ORD-024",
        "Solo el vendedor del pedido o gerencia/planta pueden hacer esta acción",
      );
      return false;
    }

    try {
      const orderRef = doc(db, "orders", orderId);
      const freshSnap = await getDoc(orderRef);

      if (!freshSnap.exists()) {
        reportError("ERR-ORD-025", "El pedido ya no existe");
        return false;
      }

      const freshOrder = freshSnap.data();
      const freshTotalPaid = freshOrder.totalPaid || 0;
      const freshRemaining = (freshOrder.total || 0) - freshTotalPaid;

      if (freshRemaining <= 0) {
        reportError(
          "ERR-ORD-026",
          "Este pedido ya está pagado completamente. No se puede marcar como crédito.",
        );
        return false;
      }

      if (freshOrder.paymentStatus === "credito") {
        reportError("ERR-ORD-027", "Este pedido ya está marcado como crédito");
        return false;
      }

      await updateDoc(orderRef, {
        paymentStatus: "credito",
        creditType,
        lastPaymentDate: new Date(),
      });

      await createReceivable(
        { ...freshOrder, id: orderId },
        { id: freshOrder.sellerId, name: freshOrder.sellerName },
        creditType,
        freshRemaining,
      );

      addToast(
        `✅ Pedido marcado como crédito ${creditType}. Saldo: $${freshRemaining.toLocaleString()}`,
        "success",
      );
      return true;
    } catch (error) {
      reportError("ERR-ORD-028", "Error al marcar el pedido como crédito", {
        firebaseCode: error.code,
        orderId,
        creditType,
      });
      return false;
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

        // Se normalizan AMBAS listas (mismos campos, mismo orden de llaves)
        // para que la comparación sea justa y se conserven isFree / isSpecialPrice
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
            if (oldItems.length > 0) {
              const returnItems = oldItems.map((i) => ({
                id: i.id,
                name: i.name,
                qty: i.qty,
              }));
              if (returnStockFromOrder) {
                await returnStockFromOrder(returnItems, user);
              }
            }

            if (normalizedNew.length > 0) {
              const reduceItems = normalizedNew.map((i) => ({
                id: i.id,
                name: i.name,
                qty: i.qty,
              }));
              if (productCtx.reduceStockForOrder) {
                await productCtx.reduceStockForOrder(reduceItems, user);
              }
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
      reportError("ERR-ORD-036", "Error al editar el pedido", {
        firebaseCode: error.code,
        firebaseMsg: error.message,
        orderId,
      });
      return false;
    }
  };

  // ==========================================
  // HELPERS DE PAGOS Y CRÉDITOS
  // ==========================================
  const getPaymentsByOrder = (orderId) => {
    return payments
      .filter((p) => p.orderId === orderId)
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  };

  const getActiveCredits = () => {
    return orders
      .filter(
        (o) =>
          o.paymentStatus === "credito" && (o.totalPaid || 0) < (o.total || 0),
      )
      .sort(
        (a, b) =>
          (b.createdAt?.toDate?.() || new Date(b.createdAt)) -
          (a.createdAt?.toDate?.() || new Date(a.createdAt)),
      );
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
      reportError("ERR-ORD-038", "Error al registrar el gasto", {
        firebaseCode: error.code,
        firebaseMsg: error.message,
      });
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
        list.sort((a, b) => {
          const dateA = a.date?.toDate ? a.date.toDate() : new Date(a.date);
          const dateB = b.date?.toDate ? b.date.toDate() : new Date(b.date);
          return dateB - dateA;
        });
      }

      return list;
    } catch (error) {
      reportError("ERR-ORD-039", "Error al obtener los gastos", {
        firebaseCode: error.code,
      });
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
  // ⭐ UPDATE STATUS (con locks y Toasts)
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
      reportError("ERR-ORD-043", "Error de conexión al cambiar el estado", {
        firebaseCode: error.code,
        firebaseMsg: error.message,
        orderId: id,
        newStatus,
      });
      return false;
    } finally {
      clearTimeout(timeoutId);
      setTimeout(() => locks.current.delete(id), 300);
    }
  };

  // ==========================================
  // CANCELAR PEDIDO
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

      const confirmCancel = window.confirm(
        `¿Cancelar pedido #${order.numericId || order.id.slice(-6)}?`,
      );
      if (!confirmCancel) return false;

      const isSellerOrder = !!order.sellerId;

      if (!isSellerOrder && order.items && productCtx) {
        try {
          await productCtx.returnStockFromOrder(order.items, user);
        } catch (stockError) {
          console.error("Error devolviendo stock:", stockError);
          reportError(
            "ERR-ORD-047",
            "No se pudo devolver el stock del pedido cancelado",
            { firebaseCode: stockError.code },
          );
        }
      }

      const orderRef = doc(db, "orders", id);
      await updateDoc(orderRef, {
        status: "cancelado",
        timestamps: {
          ...(order.timestamps || {}),
          cancelado: new Date(),
        },
      });

      addToast(
        isSellerOrder
          ? "✅ Pedido cancelado. Los productos vuelven al tablero."
          : "✅ Pedido cancelado. Stock devuelto.",
        "success",
      );
      return true;
    } catch (error) {
      reportError("ERR-ORD-048", "Error al cancelar el pedido", {
        firebaseCode: error.code,
        firebaseMsg: error.message,
        orderId: id,
      });
      return false;
    }
  };

  // ==========================================
  // EXPORT
  // ==========================================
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