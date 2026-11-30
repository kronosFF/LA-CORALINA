import React, { createContext, useState, useEffect } from "react";
import {
  collection,
  addDoc,
  updateDoc,
  doc,
  query,
  where,
  onSnapshot,
  getDocs,
  getDoc,
  orderBy,
  limit,
  runTransaction,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { reportError } from "../utils/errorReporter";

export const CashClosingContext = createContext();

const getDateKey = (dateObj = new Date()) => {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export function CashClosingProvider({ children }) {
  const [pendingClosings, setPendingClosings] = useState([]);
  const [recentClosings, setRecentClosings] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const q = query(
      collection(db, "cashClosings"),
      where("status", "==", "pendiente_aprobacion"),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => {
          const da = a.submittedAt?.toDate
            ? a.submittedAt.toDate()
            : new Date(a.submittedAt || 0);
          const db_ = b.submittedAt?.toDate
            ? b.submittedAt.toDate()
            : new Date(b.submittedAt || 0);
          return db_ - da;
        });
        setPendingClosings(list);
        setLoading(false);
      },
      (err) => {
        console.warn("Error suscribiendo cuadres pendientes:", err);
        setLoading(false);
      },
    );

    return () => unsub();
  }, []);

  useEffect(() => {
    const q = query(
      collection(db, "cashClosings"),
      orderBy("submittedAt", "desc"),
      limit(50),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setRecentClosings(list);
      },
      (err) => {
        console.warn("Error suscribiendo cuadres recientes:", err);
        const fallbackQ = query(collection(db, "cashClosings"), limit(50));
        onSnapshot(fallbackQ, (snap) => {
          const list = [];
          snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
          list.sort((a, b) => {
            const da = a.submittedAt?.toDate
              ? a.submittedAt.toDate()
              : new Date(a.submittedAt || 0);
            const db_ = b.submittedAt?.toDate
              ? b.submittedAt.toDate()
              : new Date(b.submittedAt || 0);
            return db_ - da;
          });
          setRecentClosings(list);
        });
      },
    );

    return () => unsub();
  }, []);

  const computeClosingPreview = (
    seller,
    orders,
    dailyLoads,
    returnedQtys = {},
  ) => {
    if (!seller || !seller.id) return null;

    const todayKey = getDateKey();
    const sellerOrdersToday = (orders || []).filter((o) => {
      if (o.sellerId !== seller.id) return false;
      if (o.status !== "entregado") return false;
      return true;
    });

    const soldByProduct = {};
    sellerOrdersToday.forEach((o) => {
      (o.items || []).forEach((item) => {
        if (!soldByProduct[item.id]) {
          soldByProduct[item.id] = {
            productId: item.id,
            name: item.name,
            qty: 0,
          };
        }
        soldByProduct[item.id].qty += item.qty || 0;
      });
    });

    const sellerLoadsToday = (dailyLoads || []).filter(
      (l) => l.sellerId === seller.id && l.date === todayKey,
    );

    const productMap = {};

    sellerLoadsToday.forEach((load) => {
      load.items.forEach((item) => {
        if (!productMap[item.productId]) {
          productMap[item.productId] = {
            productId: item.productId,
            name: item.name,
            assignedQty: 0,
            soldQty: 0,
            returnedQty: 0,
            difference: 0,
          };
        }
        productMap[item.productId].assignedQty += item.assignedQty || 0;
        productMap[item.productId].returnedQty += item.returnedQty || 0;
      });
    });

    Object.values(soldByProduct).forEach((p) => {
      if (!productMap[p.productId]) {
        productMap[p.productId] = {
          productId: p.productId,
          name: p.name,
          assignedQty: 0,
          soldQty: 0,
          returnedQty: 0,
          difference: 0,
        };
      }
      productMap[p.productId].soldQty = p.qty;
    });

    const products = Object.values(productMap).map((p) => ({
      ...p,
      difference: p.assignedQty - p.soldQty - p.returnedQty,
    }));

    const productsValid = products.every((p) => p.difference === 0);

    let cashExpected = 0;
    let transferExpected = 0;
    let creditSeller = 0;
    let creditBoss = 0;
    let otherExpected = 0;
    let totalSales = 0;

    sellerOrdersToday.forEach((o) => {
      const total = o.total || 0;
      const paid = o.totalPaid || 0;
      const remaining = total - paid;

      totalSales += total;

      const method = o.paymentMethod || "otros";

      if (o.paymentStatus === "pagado") {
        if (method === "efectivo") cashExpected += total;
        else if (["nequi", "llave", "transferencia"].includes(method))
          transferExpected += total;
        else otherExpected += total;
      } else if (o.paymentStatus === "credito") {
        if (paid > 0) {
          if (method === "efectivo") cashExpected += paid;
          else if (["nequi", "llave", "transferencia"].includes(method))
            transferExpected += paid;
          else otherExpected += paid;
        }
        if (o.creditType === "empresa") creditBoss += remaining;
        else creditSeller += remaining;
      }
    });

    const clientMap = {};
    sellerOrdersToday.forEach((o) => {
      const cid = o.clientId || o.clientData?.id || o.clientData?.name;
      if (!cid) return;
      if (!clientMap[cid]) {
        clientMap[cid] = {
          clientId: o.clientId || null,
          clientName: o.clientData?.name || o.client || "—",
          total: 0,
          paymentType: o.paymentMethod || "otros",
          ordersCount: 0,
        };
      }
      clientMap[cid].total += o.total || 0;
      clientMap[cid].ordersCount += 1;
    });

    return {
      date: todayKey,
      sellerId: seller.id,
      sellerName: seller.name,
      products,
      productsValid,
      cashExpected,
      transferExpected,
      creditSeller,
      creditBoss,
      otherExpected,
      totalSales,
      ordersCount: sellerOrdersToday.length,
      ordersIncluded: sellerOrdersToday.map((o) => o.id),
      clientBreakdown: Object.values(clientMap),
    };
  };

  const createClosing = async (
    preview,
    seller,
    cashDelivered,
    sellerNotes,
    differenceReason,
  ) => {
    if (!preview || !seller) {
      return false;
    }

    if (preview.ordersCount === 0) {
      return false;
    }

    const difference = Number(cashDelivered) - preview.cashExpected;

    const closingData = {
      ...preview,
      cashDelivered: Number(cashDelivered),
      cashDifference: difference,
      sellerNotes: sellerNotes || "",
      sellerDifferenceReason: differenceReason || "",
      status: "pendiente_aprobacion",
      submittedAt: new Date(),
      submittedBy: { id: seller.id, name: seller.name },
      rejectedAt: null,
      rejectedBy: null,
      rejectReason: "",
      approvedAt: null,
      approvedBy: null,
      approvedComment: "",
      adjustments: [],
    };

    try {
      const docRef = await addDoc(collection(db, "cashClosings"), closingData);
      return { id: docRef.id, ...closingData };
    } catch (error) {
      console.error("Error al crear cuadre:", error);
      return false;
    }
  };

  const createClosingFromBoard = async (preview, seller, user, dateKey) => {
    if (!preview || !seller) return false;
    if (preview.ordersCount === 0) return false;

    try {
      const q = query(
        collection(db, "cashClosings"),
        where("sellerId", "==", seller.id),
        where("date", "==", dateKey)
      );
      const existingSnap = await getDocs(q);

      if (!existingSnap.empty) {
        return true;
      }

      const closingData = {
        ...preview,
        date: dateKey,
        cashDelivered: preview.cashExpected,
        cashDifference: 0,
        sellerNotes: "Cierre automático desde Tablero",
        sellerDifferenceReason: "",
        status: "pendiente_aprobacion",
        submittedAt: new Date(),
        submittedBy: { id: seller.id, name: seller.name },
        rejectedAt: null,
        rejectedBy: null,
        rejectReason: "",
        approvedAt: null,
        approvedBy: null,
        approvedComment: "",
        adjustments: [],
        createdByManager: { id: user?.id, name: user?.name },
      };

      const docRef = await addDoc(collection(db, "cashClosings"), closingData);
      return { id: docRef.id, ...closingData };
    } catch (error) {
      console.error("Error al crear cuadre desde tablero:", error);
      return false;
    }
  };

  // Cambia el estado SOLO si sigue pendiente (dos personas a la vez no se pisan)
  const transitionClosing = async (closingId, updates) => {
    const ref = doc(db, "cashClosings", closingId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("CLOSING_NOT_FOUND");
      if (snap.data().status !== "pendiente_aprobacion") {
        throw new Error("CLOSING_ALREADY_PROCESSED");
      }
      tx.update(ref, updates);
    });
  };

  const reportClosingError = (error, code, fallbackMessage) => {
    if (error?.message === "CLOSING_NOT_FOUND") {
      return reportError({ code: "ERR-CLO-001", message: "El cuadre ya no existe" });
    }
    if (error?.message === "CLOSING_ALREADY_PROCESSED") {
      return reportError({
        code: "ERR-CLO-002",
        message: "Este cuadre ya fue procesado por otra persona. Recarga la página.",
      });
    }
    return reportError({ code, message: fallbackMessage, error });
  };

  const approveClosing = async (closingId, user, comment = "") => {
    try {
      await transitionClosing(closingId, {
        status: "aprobado",
        approvedAt: new Date(),
        approvedBy: { id: user.id, name: user.name },
        approvedComment: comment || "",
      });
      return true;
    } catch (error) {
      reportClosingError(error, "ERR-CLO-003", "No se pudo aprobar el cuadre");
      return false;
    }
  };

  const rejectClosing = async (closingId, user, reason) => {
    if (!reason || !reason.trim()) {
      reportError({
        code: "ERR-CLO-004",
        message: "El motivo del rechazo es obligatorio",
      });
      return false;
    }

    try {
      await transitionClosing(closingId, {
        status: "rechazado",
        rejectedAt: new Date(),
        rejectedBy: { id: user.id, name: user.name },
        rejectReason: reason.trim(),
      });
      return true;
    } catch (error) {
      reportClosingError(error, "ERR-CLO-005", "No se pudo rechazar el cuadre");
      return false;
    }
  };

  const editClosing = async (closingId, changes, reason, user) => {
    if (!reason || !reason.trim()) {
      reportError({
        code: "ERR-CLO-004",
        message: "El motivo del ajuste es obligatorio",
      });
      return false;
    }

    try {
      const ref = doc(db, "cashClosings", closingId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error("CLOSING_NOT_FOUND");
        const closing = snap.data();
        if (closing.status !== "pendiente_aprobacion") {
          throw new Error("CLOSING_ALREADY_PROCESSED");
        }

        const adjustments = [...(closing.adjustments || [])];
        Object.entries(changes).forEach(([field, newValue]) => {
          const originalValue = closing[field];
          if (originalValue !== newValue) {
            adjustments.push({
              field,
              originalValue: originalValue ?? null,
              newValue,
              reason: reason.trim(),
              adjustedBy: { id: user.id, name: user.name },
              adjustedAt: new Date(),
            });
          }
        });

        tx.update(ref, { ...changes, adjustments });
      });
      return true;
    } catch (error) {
      reportClosingError(error, "ERR-CLO-006", "No se pudo editar el cuadre");
      return false;
    }
  };

  const getClosingsBySeller = async (sellerId, dateKey = null) => {
    try {
      let q;
      if (dateKey) {
        q = query(
          collection(db, "cashClosings"),
          where("sellerId", "==", sellerId),
          where("date", "==", dateKey),
        );
      } else {
        q = query(
          collection(db, "cashClosings"),
          where("sellerId", "==", sellerId),
        );
      }

      const snap = await getDocs(q);
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));

      list.sort((a, b) => {
        const da = a.submittedAt?.toDate
          ? a.submittedAt.toDate()
          : new Date(a.submittedAt || 0);
        const db_ = b.submittedAt?.toDate
          ? b.submittedAt.toDate()
          : new Date(b.submittedAt || 0);
        return db_ - da;
      });

      return list;
    } catch (error) {
      console.error("Error al obtener cuadres del vendedor:", error);
      return [];
    }
  };

  const hasClosedToday = (sellerId) => {
    const todayKey = getDateKey();
    return recentClosings.some(
      (c) => c.sellerId === sellerId && c.date === todayKey,
    );
  };

  return (
    <CashClosingContext.Provider
      value={{
        pendingClosings,
        recentClosings,
        loading,
        computeClosingPreview,
        createClosing,
        createClosingFromBoard,
        approveClosing,
        rejectClosing,
        editClosing,
        getClosingsBySeller,
        hasClosedToday,
        getDateKey,
      }}
    >
      {children}
    </CashClosingContext.Provider>
  );
}