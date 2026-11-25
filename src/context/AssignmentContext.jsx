import React, { createContext, useState, useEffect, useRef } from "react";
import {
  collection,
  addDoc,
  doc,
  query,
  where,
  onSnapshot,
  getDocs,
  runTransaction,
} from "firebase/firestore";
import { db } from "../config/firebase";

export const AssignmentContext = createContext();

const getTodayKey = (dateObj = new Date()) => {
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

const sortNewestFirst = (list) =>
  list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

const emptyProduct = (src) => ({
  productId: src.productId,
  name: src.name,
  price: src.price,
  assigned: 0,
  returned: 0,
  sold: 0, // solo pedidos entregados
  committed: 0, // todos los pedidos no cancelados
});

// Suma asignado y devuelto por producto de varias cargas
const aggregateItems = (loads) => {
  const map = new Map();
  loads.forEach((load) => {
    (load.items || []).forEach((item) => {
      if (!map.has(item.productId)) {
        map.set(item.productId, {
          productId: item.productId,
          name: item.name,
          price: item.price,
          assignedQty: 0,
          returnedQty: 0,
        });
      }
      const current = map.get(item.productId);
      current.assignedQty += item.assignedQty || 0;
      current.returnedQty += item.returnedQty || 0;
    });
  });
  return Array.from(map.values());
};

export function AssignmentProvider({ children }) {
  const [activeDate, setActiveDate] = useState(getTodayKey());
  const [todayKey, setTodayKey] = useState(getTodayKey());

  // Cargas de HOY: siempre en vivo, sin importar qué fecha esté viendo el tablero
  const [todayLoads, setTodayLoads] = useState([]);
  const [todayLoading, setTodayLoading] = useState(true);

  // Cargas de otra fecha (cuando el tablero está viendo un día pasado)
  const [pastLoads, setPastLoads] = useState([]);
  const [pastLoading, setPastLoading] = useState(false);

  const addLoadLock = useRef(false);
  const closeLoadLock = useRef(false);

  // Detecta el cambio de día (medianoche) para re-suscribir "hoy"
  useEffect(() => {
    const interval = setInterval(() => {
      const k = getTodayKey();
      setTodayKey((prev) => (prev === k ? prev : k));
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // Listener permanente de hoy
  useEffect(() => {
    setTodayLoading(true);

    const q = query(collection(db, "dailyLoads"), where("date", "==", todayKey));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setTodayLoads(sortNewestFirst(list));
        setTodayLoading(false);
      },
      (error) => {
        console.error("Error suscribiendo dailyLoads de hoy:", error);
        setTodayLoading(false);
      },
    );

    return () => unsub();
  }, [todayKey]);

  // Listener de la fecha activa SOLO si no es hoy (siempre en vivo, sin caché congelada)
  useEffect(() => {
    if (activeDate === todayKey) {
      setPastLoads([]);
      setPastLoading(false);
      return;
    }

    setPastLoads([]);
    setPastLoading(true);

    const q = query(
      collection(db, "dailyLoads"),
      where("date", "==", activeDate),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        setPastLoads(sortNewestFirst(list));
        setPastLoading(false);
      },
      (error) => {
        console.error("Error suscribiendo dailyLoads:", error);
        setPastLoading(false);
      },
    );

    return () => unsub();
  }, [activeDate, todayKey]);

  const dailyLoads = activeDate === todayKey ? todayLoads : pastLoads;
  const loading = activeDate === todayKey ? todayLoading : pastLoading;

  // Cargas de una fecha concreta (hoy y la fecha activa están en vivo)
  const getLoadsForKey = (key) => {
    if (key === todayKey) return todayLoads;
    if (key === activeDate) return pastLoads;
    return [];
  };

  const changeActiveDate = (dateKey) => {
    if (dateKey && dateKey !== activeDate) {
      setActiveDate(dateKey);
    }
  };

  // Los listeners ya están en vivo; se deja por compatibilidad
  const refreshActiveDate = () => {};

  // Devuelve la carga abierta del vendedor. Si por algún motivo hay varias cargas
  // en el día, junta los productos de TODAS (igual que el Tablero) para que la
  // disponibilidad coincida.
  const getOpenLoadBySeller = (sellerId, dateKey = null) => {
    const key = dateKey || activeDate;
    const sellerLoads = getLoadsForKey(key).filter(
      (l) => l.sellerId === sellerId,
    );
    const openLoads = sellerLoads.filter((l) => l.status === "abierta");

    if (openLoads.length === 0) return undefined;
    if (sellerLoads.length === 1) return openLoads[0];

    return {
      ...openLoads[0],
      items: aggregateItems(sellerLoads),
    };
  };

  const mergeItems = (existingItems, newItems) => {
    const map = new Map();

    existingItems.forEach((item) => {
      map.set(item.productId, {
        productId: item.productId,
        name: item.name,
        price: item.price,
        assignedQty: item.assignedQty || 0,
        returnedQty: item.returnedQty || 0,
      });
    });

    newItems.forEach((item) => {
      if (map.has(item.productId)) {
        const current = map.get(item.productId);
        current.assignedQty += item.assignedQty || 0;
      } else {
        map.set(item.productId, {
          productId: item.productId,
          name: item.name,
          price: item.price,
          assignedQty: item.assignedQty || 0,
          returnedQty: 0,
        });
      }
    });

    return Array.from(map.values());
  };

  const addItemsToDailyLoad = async (seller, items) => {
    if (addLoadLock.current) {
      return { error: "Ya hay una asignación en proceso. Por favor, espera." };
    }
    addLoadLock.current = true;

    try {
      if (!seller || !seller.id) {
        return { error: "Vendedor requerido" };
      }
      if (!items || items.length === 0) {
        return { error: "Agrega al menos un producto" };
      }

      for (const item of items) {
        if (!item.assignedQty || item.assignedQty <= 0) {
          return { error: `Cantidad inválida para ${item.name}` };
        }
      }

      const currentTodayKey = getTodayKey();

      // Se consulta Firestore directamente (no la caché) para NO crear una
      // segunda carga cuando ya existe una abierta.
      const freshSnap = await getDocs(
        query(
          collection(db, "dailyLoads"),
          where("date", "==", currentTodayKey),
          where("sellerId", "==", seller.id),
        ),
      );
      const sellerLoadsToday = [];
      freshSnap.forEach((d) => sellerLoadsToday.push({ id: d.id, ...d.data() }));
      sortNewestFirst(sellerLoadsToday);

      const openLoad = sellerLoadsToday.find((l) => l.status === "abierta");
      const closedLoad = sellerLoadsToday.find((l) => l.status === "cerrada");

      if (!openLoad && closedLoad) {
        return {
          blocked: true,
          error: `${seller.name} ya cerró su jornada hoy. No se pueden agregar más productos hasta mañana.`,
        };
      }

      const normalizedNewItems = items.map((i) => ({
        productId: i.productId,
        name: i.name,
        price: i.price,
        assignedQty: Number(i.assignedQty),
        returnedQty: 0,
      }));

      if (openLoad) {
        const loadRef = doc(db, "dailyLoads", openLoad.id);
        let finalItems = [];

        await runTransaction(db, async (transaction) => {
          const loadDoc = await transaction.get(loadRef);
          if (!loadDoc.exists()) {
            throw new Error("La carga ya no existe");
          }

          const data = loadDoc.data();
          if (data.status !== "abierta") {
            throw new Error("La carga ya fue cerrada");
          }

          // Se mezcla con los datos más recientes de Firestore
          finalItems = mergeItems(data.items || [], normalizedNewItems);
          const totalAssignedValue = finalItems.reduce(
            (acc, i) => acc + (i.price || 0) * i.assignedQty,
            0,
          );

          transaction.update(loadRef, {
            items: finalItems,
            totalAssignedValue,
            updatedAt: new Date(),
          });
        });

        return { ...openLoad, id: openLoad.id, items: finalItems };
      }

      const totalAssignedValue = normalizedNewItems.reduce(
        (acc, i) => acc + (i.price || 0) * i.assignedQty,
        0,
      );

      const dailyLoadData = {
        sellerId: seller.id,
        sellerName: seller.name,
        date: currentTodayKey,
        status: "abierta",
        items: normalizedNewItems,
        totalAssignedValue,
        totalSoldValue: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        closedAt: null,
        closedBy: null,
      };

      const docRef = await addDoc(collection(db, "dailyLoads"), dailyLoadData);
      return { id: docRef.id, ...dailyLoadData };
    } catch (error) {
      console.error("Error al agregar productos:", error);
      return { error: "Error al asignar productos. Intenta de nuevo." };
    } finally {
      setTimeout(() => {
        addLoadLock.current = false;
      }, 500);
    }
  };

  const closeDailyLoad = async (dailyLoadId, returnedItems, user) => {
    if (closeLoadLock.current) {
      return { error: "Ya hay un cierre en proceso." };
    }
    closeLoadLock.current = true;

    try {
      const load = dailyLoads.find((l) => l.id === dailyLoadId);
      if (!load) {
        return { error: "Asignación no encontrada" };
      }

      if (load.status === "cerrada") {
        return { error: "Esta asignación ya está cerrada" };
      }

      const updatedItems = load.items.map((item) => {
        const returned = returnedItems.find(
          (r) => r.productId === item.productId,
        );
        return {
          ...item,
          returnedQty: returned ? Number(returned.returnedQty) || 0 : 0,
        };
      });

      for (const item of updatedItems) {
        if (item.returnedQty > item.assignedQty) {
          return {
            error: `${item.name}: no puedes devolver más de lo asignado (${item.assignedQty})`,
          };
        }
      }

      const totalSoldValue = updatedItems.reduce(
        (acc, i) => acc + (i.price || 0) * (i.assignedQty - i.returnedQty),
        0,
      );

      const loadRef = doc(db, "dailyLoads", dailyLoadId);

      await runTransaction(db, async (transaction) => {
        const loadDoc = await transaction.get(loadRef);
        if (!loadDoc.exists()) throw new Error("La carga ya no existe");
        transaction.update(loadRef, {
          status: "cerrada",
          items: updatedItems,
          totalSoldValue,
          closedAt: new Date(),
          closedBy: user ? { id: user.id, name: user.name } : null,
        });
      });

      return {
        ...load,
        items: updatedItems,
        totalSoldValue,
        status: "cerrada",
      };
    } catch (error) {
      console.error("Error al cerrar asignación:", error);
      return { error: "Error al cerrar asignación" };
    } finally {
      setTimeout(() => {
        closeLoadLock.current = false;
      }, 500);
    }
  };

  const getLoadsBySeller = (sellerId, dateKey = null) => {
    const key = dateKey || activeDate;
    return getLoadsForKey(key).filter((l) => l.sellerId === sellerId);
  };

  // Devuelve por producto: soldQty (solo entregados) y committedQty (todos los no cancelados)
  const calcSoldFromOrders = (sellerId, orders, dateKey) => {
    if (!orders || !sellerId) return {};

    const map = {};

    orders.forEach((order) => {
      if (!order) return;
      if (order.sellerId !== sellerId) return;
      if (order.status === "cancelado") return;

      const orderDate = order.createdAt?.toDate
        ? order.createdAt.toDate()
        : new Date(order.createdAt);
      if (isNaN(orderDate.getTime())) return;

      const orderKey = getTodayKey(orderDate);
      if (dateKey && orderKey !== dateKey) return;

      const isDelivered = order.status === "entregado";

      (order.items || []).forEach((item) => {
        if (!map[item.id]) {
          map[item.id] = {
            productId: item.id,
            name: item.name,
            price: item.price,
            soldQty: 0,
            committedQty: 0,
          };
        }
        map[item.id].committedQty += item.qty || 0;
        if (isDelivered) map[item.id].soldQty += item.qty || 0;
      });
    });

    return map;
  };

  const getDailySummaryBySeller = (sellerId, orders = [], dateKey = null) => {
    const key = dateKey || activeDate;
    const loads = getLoadsBySeller(sellerId, key);

    const productSummary = {};

    loads.forEach((load) => {
      load.items.forEach((item) => {
        if (!productSummary[item.productId]) {
          productSummary[item.productId] = emptyProduct(item);
        }
        productSummary[item.productId].assigned += item.assignedQty || 0;
        productSummary[item.productId].returned += item.returnedQty || 0;
      });
    });

    const soldFromOrders = calcSoldFromOrders(sellerId, orders, key);

    Object.values(soldFromOrders).forEach((s) => {
      if (!productSummary[s.productId]) {
        productSummary[s.productId] = emptyProduct(s);
      }
      productSummary[s.productId].sold = s.soldQty;
      productSummary[s.productId].committed = s.committedQty;
    });

    return Object.values(productSummary).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  };

  const getGlobalDailySummary = (orders = [], dateKey = null) => {
    const key = dateKey || activeDate;
    const loadsToday = getLoadsForKey(key);

    const bySeller = {};

    loadsToday.forEach((load) => {
      if (!bySeller[load.sellerId]) {
        bySeller[load.sellerId] = {
          sellerId: load.sellerId,
          sellerName: load.sellerName,
          products: {},
          totalSoldValue: 0,
          hasOpenLoad: false,
          hasClosedLoad: false,
          openLoadId: null,
        };
      }

      if (load.status === "abierta") {
        bySeller[load.sellerId].hasOpenLoad = true;
        bySeller[load.sellerId].openLoadId = load.id;
      } else if (load.status === "cerrada") {
        bySeller[load.sellerId].hasClosedLoad = true;
      }

      load.items.forEach((item) => {
        if (!bySeller[load.sellerId].products[item.productId]) {
          bySeller[load.sellerId].products[item.productId] =
            emptyProduct(item);
        }
        const p = bySeller[load.sellerId].products[item.productId];
        p.assigned += item.assignedQty || 0;
        p.returned += item.returnedQty || 0;
      });
    });

    Object.values(bySeller).forEach((seller) => {
      const soldFromOrders = calcSoldFromOrders(seller.sellerId, orders, key);

      Object.values(soldFromOrders).forEach((s) => {
        if (!seller.products[s.productId]) {
          seller.products[s.productId] = emptyProduct(s);
        }
        seller.products[s.productId].sold = s.soldQty;
        seller.products[s.productId].committed = s.committedQty;
      });

      let totalValue = 0;
      Object.values(seller.products).forEach((p) => {
        totalValue += p.sold * (p.price || 0);
      });
      seller.products = Object.values(seller.products).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      seller.totalSoldValue = totalValue;
    });

    return Object.values(bySeller).sort((a, b) =>
      a.sellerName.localeCompare(b.sellerName),
    );
  };

  const getDailySummaryCounts = (orders = [], dateKey = null) => {
    const summary = getGlobalDailySummary(orders, dateKey);
    const openCount = summary.filter((s) => s.hasOpenLoad).length;
    const closedCount = summary.filter(
      (s) => !s.hasOpenLoad && s.hasClosedLoad,
    ).length;
    return { total: summary.length, openCount, closedCount };
  };

  return (
    <AssignmentContext.Provider
      value={{
        dailyLoads,
        loading,
        activeDate,
        changeActiveDate,
        refreshActiveDate,
        addItemsToDailyLoad,
        closeDailyLoad,
        getOpenLoadBySeller,
        getLoadsBySeller,
        getDailySummaryBySeller,
        getGlobalDailySummary,
        getDailySummaryCounts,
        getTodayKey,
      }}
    >
      {children}
    </AssignmentContext.Provider>
  );
}
