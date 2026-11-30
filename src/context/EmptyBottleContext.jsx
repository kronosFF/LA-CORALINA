import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
} from "react";
import {
  collection,
  getDocs,
  addDoc,
  query,
  orderBy,
  where,
  onSnapshot,
} from "firebase/firestore";
import { db } from "../config/firebase";

export const EmptyBottleContext = createContext();

export function EmptyBottleProvider({ children }) {
  // Reportes de vacíos devueltos por el vendedor (en vivo)
  const [emptyBottleRecords, setEmptyBottleRecords] = useState([]);
  const [loading, setLoading] = useState(true);

  // Cargas del tablero (todas las fechas). Se cargan bajo demanda
  // con refreshBottleLoads() para no gastar lecturas en cada sesión.
  const [bottleLoads, setBottleLoads] = useState([]);
  const [loadingBottleLoads, setLoadingBottleLoads] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db, "emptyBottleRecords"),
      orderBy("date", "desc"),
    );

    const unsubscribe = onSnapshot(
      q,
      (querySnapshot) => {
        const records = [];
        querySnapshot.forEach((d) => {
          records.push({ id: d.id, ...d.data() });
        });
        setEmptyBottleRecords(records);
        setLoading(false);
      },
      (error) => {
        console.error("Error al cargar reportes:", error);
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, []);

  // ==========================================
  // Cargar todas las cargas del tablero
  // ==========================================
  const refreshBottleLoads = useCallback(async () => {
    setLoadingBottleLoads(true);
    try {
      const snap = await getDocs(collection(db, "dailyLoads"));
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setBottleLoads(list);
      return list;
    } catch (error) {
      console.error("Error al cargar cargas del tablero:", error);
      return [];
    } finally {
      setLoadingBottleLoads(false);
    }
  }, []);

  // ==========================================
  // Registrar vacíos entregados por el vendedor
  // ==========================================
  const addEmptyBottleReport = async (
    sellerId,
    sellerName,
    reportedQuantity,
    date,
    comment,
  ) => {
    if (
      reportedQuantity === undefined ||
      reportedQuantity === null ||
      Number(reportedQuantity) <= 0
    ) {
      alert("❌ La cantidad debe ser mayor a 0");
      return false;
    }

    try {
      await addDoc(collection(db, "emptyBottleRecords"), {
        sellerId: sellerId || null,
        sellerName: sellerName,
        reportedQuantity: Number(reportedQuantity),
        date: date || new Date(),
        comment: comment || "",
        createdAt: new Date(),
      });
      alert(
        `✅ Reporte de ${sellerName} guardado: ${reportedQuantity} botellones vacíos`,
      );
      return true;
    } catch (error) {
      console.error("Error al guardar reporte:", error);
      alert("❌ Error al guardar reporte");
      return false;
    }
  };

  const getEmptyBottleRecords = async (filters = {}) => {
    try {
      let q = query(
        collection(db, "emptyBottleRecords"),
        orderBy("date", "desc"),
      );

      if (filters.sellerId) {
        q = query(q, where("sellerId", "==", filters.sellerId));
      }
      if (filters.sellerName) {
        q = query(q, where("sellerName", "==", filters.sellerName));
      }

      const querySnapshot = await getDocs(q);
      const records = [];
      querySnapshot.forEach((d) => {
        records.push({ id: d.id, ...d.data() });
      });
      return records;
    } catch (error) {
      console.error("Error al obtener reportes:", error);
      return [];
    }
  };

  // ¿Es un producto de tipo botellón retornable?
  const isBottleProduct = (productName) => {
    const name = (productName || "").toLowerCase();
    return (
      name.includes("botellón") ||
      name.includes("botellon") ||
      name.includes("20l") ||
      name.includes("20 l") ||
      name.includes("retornable")
    );
  };

  // ==========================================
  // DEUDA DE VACÍOS POR VENDEDOR
  //
  // Debe = botellones asignados al tablero
  //        − botellones devueltos llenos al cerrar jornada
  //        − vacíos reportados por el vendedor
  // ==========================================
  const getDebtBySeller = (seller) => {
    const sellerId = seller.id;
    const sellerName = seller.name;

    let totalAssigned = 0;
    let totalReturnedFull = 0;

    bottleLoads
      .filter((l) => l.sellerId === sellerId)
      .forEach((load) => {
        (load.items || []).forEach((item) => {
          if (!isBottleProduct(item.name)) return;
          totalAssigned += Number(item.assignedQty) || 0;
          // returnedQty solo tiene valor cuando se cerró la jornada
          totalReturnedFull += Number(item.returnedQty) || 0;
        });
      });

    const netOut = totalAssigned - totalReturnedFull;

    const totalReported = emptyBottleRecords
      .filter((r) => r.sellerId === sellerId || (!r.sellerId && r.sellerName === sellerName))
      .reduce((acc, r) => acc + (Number(r.reportedQuantity) || 0), 0);

    const balance = netOut - totalReported;

    return {
      sellerId,
      sellerName,
      totalAssigned,
      totalReturnedFull,
      netOut,
      totalSold: netOut, // compatibilidad con código anterior
      totalReported,
      debt: balance > 0 ? balance : 0,
      surplus: balance < 0 ? Math.abs(balance) : 0,
    };
  };

  const getAllDebts = (users) => {
    const sellers = (users || []).filter((u) => u.role === "vendedor");
    return sellers.map((seller) => getDebtBySeller(seller));
  };

  return (
    <EmptyBottleContext.Provider
      value={{
        emptyBottleRecords,
        loading,
        bottleLoads,
        loadingBottleLoads,
        refreshBottleLoads,
        addEmptyBottleReport,
        getEmptyBottleRecords,
        getDebtBySeller,
        getAllDebts,
        isBottleProduct,
      }}
    >
      {children}
    </EmptyBottleContext.Provider>
  );
}