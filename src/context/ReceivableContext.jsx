import React, {
  createContext,
  useState,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  collection,
  updateDoc,
  doc,
  query,
  orderBy,
  onSnapshot,
  where,
  limit,
  arrayUnion,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { useToast } from "./ToastContext";
import { reportError } from "../utils/errorReporter";
import { applyPayment, PaymentError } from "../utils/paymentService";

export const ReceivableContext = createContext();

const RECENT_LIMIT = 200;

const toMillis = (value) => {
  if (!value) return 0;
  if (value.toDate) return value.toDate().getTime();
  const t = new Date(value).getTime();
  return isNaN(t) ? 0 : t;
};

const toDate = (value) => (value?.toDate ? value.toDate() : new Date(value));

const daysBetween = (date1, date2) => {
  const d1 = date1 instanceof Date ? date1 : new Date(date1);
  const d2 = date2 instanceof Date ? date2 : new Date(date2);
  return Math.floor((d2 - d1) / (1000 * 60 * 60 * 24));
};

export function ReceivableProvider({ children }) {
  const { addToast } = useToast();

  const [recent, setRecent] = useState([]);
  const [pending, setPending] = useState([]);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [loadingPending, setLoadingPending] = useState(true);

  const inflight = useRef(new Set());

  // ==========================================
  // Dos suscripciones:
  //  - las 200 más recientes (incluye pagadas, para el historial)
  //  - TODAS las que tienen saldo pendiente (para que la cartera nunca
  //    pierda una deuda antigua)
  // ==========================================
  useEffect(() => {
    const q = query(
      collection(db, "receivables"),
      orderBy("createdAt", "desc"),
      limit(RECENT_LIMIT),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setRecent(list);
        setLoadingRecent(false);
      },
      (err) => {
        reportError({
          code: "ERR-REC-010",
          message: "No se pudo cargar la cartera reciente",
          error: err,
        });
        setLoadingRecent(false);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const q = query(collection(db, "receivables"), where("balance", ">", 0));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setPending(list);
        setLoadingPending(false);
      },
      (err) => {
        reportError({
          code: "ERR-REC-011",
          message: "No se pudo cargar la cartera pendiente",
          error: err,
        });
        setLoadingPending(false);
      },
    );
    return () => unsub();
  }, []);

  const receivables = useMemo(() => {
    const map = new Map();
    [...recent, ...pending].forEach((r) => map.set(r.id, r));
    return Array.from(map.values())
      .filter((r) => r.status !== "cancelado")
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  }, [recent, pending]);

  const loading = loadingRecent || loadingPending;

  // ==========================================
  // Registrar abono a una cuenta por cobrar
  // Actualiza TAMBIÉN el pedido y el historial de pagos (transacción)
  // ==========================================
  const registerPaymentOnReceivable = async (
    receivableId,
    amount,
    method,
    user,
    notes = "",
    proof = null,
  ) => {
    const value = Number(amount);
    if (!value || value <= 0) {
      addToast("Monto inválido", "error");
      return false;
    }

    const rec = receivables.find((r) => r.id === receivableId);
    if (!rec) {
      addToast("Cuenta por cobrar no encontrada", "error");
      return false;
    }

    if (value > (rec.balance || 0)) {
      addToast(
        `El abono supera el saldo pendiente ($${(rec.balance || 0).toLocaleString()})`,
        "error",
      );
      return false;
    }

    if (inflight.current.has(receivableId)) {
      addToast("Ya se está registrando un abono. Espera unos segundos.", "error");
      return false;
    }
    inflight.current.add(receivableId);

    try {
      if (rec.orderId) {
        await applyPayment({
          orderId: rec.orderId,
          amount: value,
          method: method || "efectivo",
          proof,
          comment: notes,
          user,
          receivableId,
        });
        return true;
      }

      // Cuenta antigua sin pedido ligado: solo se actualiza la cuenta
      const newPaid = (rec.totalPaid || 0) + value;
      const newBalance = Math.max(0, (rec.totalOriginal || 0) - newPaid);
      await updateDoc(doc(db, "receivables", receivableId), {
        totalPaid: newPaid,
        balance: newBalance,
        status: newBalance <= 0 ? "pagado" : "pendiente",
        paymentHistory: arrayUnion({
          amount: value,
          method: method || "efectivo",
          receivedBy: user?.name || "—",
          receivedById: user?.id || null,
          notes: notes || "",
          date: new Date(),
        }),
        updatedAt: new Date(),
      });
      return true;
    } catch (error) {
      if (error instanceof PaymentError) {
        reportError({ code: error.code, message: error.message });
      } else {
        reportError({
          code: "ERR-REC-004",
          message: "Error al registrar el abono",
          process: "Abonar a cartera",
          error,
          extra: { receivableId, amount: value },
        });
      }
      return false;
    } finally {
      setTimeout(() => inflight.current.delete(receivableId), 1500);
    }
  };

  // ==========================================
  // Abono FIFO: al pedido más antiguo primero.
  // Cada pedido se paga en su propia transacción.
  // Devuelve la lista de pedidos abonados o false si no se pudo abonar nada.
  // ==========================================
  const applyFifoPayment = async (
    clientId,
    amount,
    method,
    user,
    notes = "",
  ) => {
    const value = Number(amount);
    if (!value || value <= 0) {
      addToast("Monto inválido", "error");
      return false;
    }

    const lockKey = `fifo:${clientId}`;
    if (inflight.current.has(lockKey)) {
      addToast("Ya se está registrando un abono. Espera unos segundos.", "error");
      return false;
    }

    const clientReceivables = receivables
      .filter((r) => r.clientId === clientId && (r.balance || 0) > 0)
      .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));

    if (clientReceivables.length === 0) {
      addToast("Este cliente no tiene cuentas pendientes", "error");
      return false;
    }

    inflight.current.add(lockKey);

    let remaining = value;
    const applied = [];

    try {
      for (const rec of clientReceivables) {
        if (remaining <= 0) break;
        const toApply = Math.min(remaining, rec.balance || 0);
        if (toApply <= 0) continue;

        if (!rec.orderId) continue;

        await applyPayment({
          orderId: rec.orderId,
          amount: toApply,
          method: method || "efectivo",
          comment: notes ? `${notes} (FIFO)` : "Abono FIFO",
          user,
          receivableId: rec.id,
        });

        applied.push({ orderNumericId: rec.orderNumericId, amount: toApply });
        remaining -= toApply;
      }
    } catch (error) {
      if (error instanceof PaymentError) {
        reportError({ code: error.code, message: error.message });
      } else {
        reportError({
          code: "ERR-REC-005",
          message: `Error al aplicar el abono FIFO. Se alcanzaron a aplicar $${(value - remaining).toLocaleString()}.`,
          process: "Abono FIFO",
          error,
          extra: { clientId, amount: value },
        });
      }
    } finally {
      setTimeout(() => inflight.current.delete(lockKey), 1500);
    }

    if (applied.length > 0 && remaining > 0) {
      addToast(
        `⚠️ Se aplicaron $${(value - remaining).toLocaleString()}. Sobraron $${remaining.toLocaleString()} que no se pudieron aplicar.`,
        "warning",
      );
    }

    return applied.length > 0 ? applied : false;
  };

  // ==========================================
  // Filtros y agregaciones
  // ==========================================
  const getClientSummary = (clientId) => {
    const clientReceivables = receivables.filter(
      (r) => r.clientId === clientId,
    );

    if (clientReceivables.length === 0) return null;

    const totalOriginal = clientReceivables.reduce(
      (a, r) => a + (r.totalOriginal || 0),
      0,
    );
    const totalPaid = clientReceivables.reduce(
      (a, r) => a + (r.totalPaid || 0),
      0,
    );
    const totalBalance = clientReceivables.reduce(
      (a, r) => a + (r.balance || 0),
      0,
    );

    const today = new Date();
    const overdue = clientReceivables.filter((r) => {
      if ((r.balance || 0) <= 0) return false;
      return toDate(r.dueDate) < today;
    });

    const overdueAmount = overdue.reduce((a, r) => a + (r.balance || 0), 0);

    const oldestPending = clientReceivables
      .filter((r) => (r.balance || 0) > 0)
      .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt))[0];

    const oldestDays = oldestPending
      ? daysBetween(toDate(oldestPending.createdAt), today)
      : 0;

    const sellers = [...new Set(clientReceivables.map((r) => r.sellerName))];
    const first = clientReceivables[0];

    return {
      clientId,
      clientName: first.clientName,
      clientPhone: first.clientPhone,
      totalOriginal,
      totalPaid,
      totalBalance,
      overdueCount: overdue.length,
      overdueAmount,
      oldestDays,
      sellers,
      receivables: clientReceivables,
      hasNovelty: overdue.length > 0,
    };
  };

  const getAllClientsWithBalance = () => {
    const clientMap = {};
    receivables.forEach((r) => {
      if ((r.balance || 0) <= 0) return;
      if (!clientMap[r.clientId]) clientMap[r.clientId] = true;
    });

    return Object.keys(clientMap)
      .map((cid) => getClientSummary(cid))
      .filter(Boolean);
  };

  const getNoveltyClients = () => {
    return getAllClientsWithBalance()
      .filter((c) => c.hasNovelty)
      .sort((a, b) => b.overdueAmount - a.overdueAmount);
  };

  const getReceivablesBySeller = (sellerId) => {
    return receivables.filter(
      (r) => r.sellerId === sellerId && (r.balance || 0) > 0,
    );
  };

  const getTotals = () => {
    const pendingList = receivables.filter((r) => (r.balance || 0) > 0);
    const today = new Date();

    const overdue = pendingList.filter((r) => toDate(r.dueDate) < today);

    return {
      totalOriginal: receivables.reduce(
        (a, r) => a + (r.totalOriginal || 0),
        0,
      ),
      totalPaid: receivables.reduce((a, r) => a + (r.totalPaid || 0), 0),
      totalBalance: pendingList.reduce((a, r) => a + (r.balance || 0), 0),
      overdueCount: overdue.length,
      overdueAmount: overdue.reduce((a, r) => a + (r.balance || 0), 0),
      pendingCount: pendingList.length,
    };
  };

  const getStatusInfo = (receivable) => {
    if ((receivable.balance || 0) <= 0)
      return { label: "Pagado", color: "#16a34a", bg: "#dcfce7" };

    const today = new Date();
    const due = toDate(receivable.dueDate);
    const daysToDue = daysBetween(today, due);

    if (daysToDue < 0)
      return {
        label: `Vencido hace ${Math.abs(daysToDue)}d`,
        color: "#b91c1c",
        bg: "#fee2e2",
      };

    if (daysToDue <= 3)
      return {
        label: `Vence en ${daysToDue}d`,
        color: "#b45309",
        bg: "#fef3c7",
      };

    return {
      label: `Vence en ${daysToDue}d`,
      color: "#0369a1",
      bg: "#e0f2fe",
    };
  };

  return (
    <ReceivableContext.Provider
      value={{
        receivables,
        loading,
        registerPaymentOnReceivable,
        applyFifoPayment,
        getClientSummary,
        getAllClientsWithBalance,
        getNoveltyClients,
        getReceivablesBySeller,
        getTotals,
        getStatusInfo,
        daysBetween,
      }}
    >
      {children}
    </ReceivableContext.Provider>
  );
}