import { useEffect, useState } from "react";
import {
  collection,
  onSnapshot,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "../config/firebase";

// Pedidos de UN día (dateKey = "YYYY-MM-DD"), en tiempo real y sin el límite de 30.
export function useDayOrders(dateKey, enabled = true) {
  const [dayOrders, setDayOrders] = useState([]);
  const [loadingDayOrders, setLoadingDayOrders] = useState(true);

  useEffect(() => {
    if (!enabled || !dateKey) {
      setDayOrders([]);
      setLoadingDayOrders(false);
      return;
    }

    const [y, m, d] = dateKey.split("-").map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0);
    const end = new Date(y, m - 1, d, 23, 59, 59, 999);

    setLoadingDayOrders(true);

    const q = query(
      collection(db, "orders"),
      where("createdAt", ">=", Timestamp.fromDate(start)),
      where("createdAt", "<=", Timestamp.fromDate(end)),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((doc) => list.push({ id: doc.id, ...doc.data() }));
        setDayOrders(list);
        setLoadingDayOrders(false);
      },
      (error) => {
        console.error("Error cargando pedidos del día:", error);
        setLoadingDayOrders(false);
      },
    );

    return () => unsub();
  }, [dateKey, enabled]);

  return { dayOrders, loadingDayOrders };
}
