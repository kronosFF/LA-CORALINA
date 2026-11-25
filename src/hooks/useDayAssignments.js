import { useEffect, useState } from "react";
import {
  collection,
  onSnapshot,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "../config/firebase";

const BOARD_TYPES = ["SALIDA_TABLERO", "ENTRADA_DEVOLUCION_TABLERO"];

// Movimientos de tablero (asignaciones y devoluciones) de UN día ("YYYY-MM-DD").
// Filtra por fecha en Firestore y por tipo en el cliente (evita índices compuestos).
export function useDayAssignments(dateKey, enabled = true) {
  const [dayAssignments, setDayAssignments] = useState([]);
  const [loadingAssignments, setLoadingAssignments] = useState(true);

  useEffect(() => {
    if (!enabled || !dateKey) {
      setDayAssignments([]);
      setLoadingAssignments(false);
      return;
    }

    const [y, m, d] = dateKey.split("-").map(Number);
    const start = new Date(y, m - 1, d, 0, 0, 0, 0);
    const end = new Date(y, m - 1, d, 23, 59, 59, 999);

    setLoadingAssignments(true);

    const q = query(
      collection(db, "stockMovements"),
      where("date", ">=", Timestamp.fromDate(start)),
      where("date", "<=", Timestamp.fromDate(end)),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (!BOARD_TYPES.includes(data.movementType)) return;
          const dateObj = data.date?.toDate
            ? data.date.toDate()
            : new Date(data.date);
          list.push({
            id: docSnap.id,
            ...data,
            time: isNaN(dateObj.getTime()) ? 0 : dateObj.getTime(),
          });
        });
        list.sort((a, b) => a.time - b.time);
        setDayAssignments(list);
        setLoadingAssignments(false);
      },
      (error) => {
        console.error("Error cargando historial de asignaciones:", error);
        setLoadingAssignments(false);
      },
    );

    return () => unsub();
  }, [dateKey, enabled]);

  return { dayAssignments, loadingAssignments };
}