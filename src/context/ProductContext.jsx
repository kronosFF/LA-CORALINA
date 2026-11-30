import React, { createContext, useState, useEffect } from "react";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  where,
  onSnapshot,
  runTransaction,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { useToast } from "./ToastContext";

export const ProductContext = createContext();

const getTodayKey = (dateObj = new Date()) => {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export function ProductProvider({ children }) {
  const { addToast } = useToast();

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const movementTypes = {
    ENTRADA_PRODUCCION: { label: "🏭 Entrada por producción", type: "entrada" },
    ENTRADA_COMPRA: { label: "📦 Entrada por compra", type: "entrada" },
    ENTRADA_AJUSTE: {
      label: "🔧 Entrada por ajuste (conteo físico)",
      type: "entrada",
    },
    ENTRADA_DEVOLUCION: {
      label: "🔄 Devolución (cancelación)",
      type: "entrada",
    },
    ENTRADA_DEVOLUCION_TABLERO: {
      label: "↩️ Devolución de tablero",
      type: "entrada",
    },
    SALIDA_VENTA: { label: "💰 Salida por venta", type: "salida" },
    SALIDA_DETERIORO: { label: "⚠️ Salida por deterioro", type: "salida" },
    SALIDA_AJUSTE: { label: "🔧 Salida por ajuste", type: "salida" },
    SALIDA_TABLERO: { label: "📋 Asignación a tablero", type: "salida" },
  };

  useEffect(() => {
    const q = query(collection(db, "products"), orderBy("name"));
    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const productsList = [];
      querySnapshot.forEach((d) => {
        productsList.push({ id: d.id, ...d.data() });
      });
      setProducts(productsList);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const addProduct = async (product) => {
    if (!product.name || !product.price) {
      addToast("❌ Completa los datos del producto", "error");
      return false;
    }

    try {
      await addDoc(collection(db, "products"), {
        name: product.name,
        price: Number(product.price),
        stock: 0,
        image: product.image || null,
      });
      addToast("✅ Producto creado", "success");
      return true;
    } catch (error) {
      console.error("Error al crear producto:", error);
      addToast("❌ Error al crear producto", "error");
      return false;
    }
  };

  const updateProduct = async (updatedProduct) => {
    if (!updatedProduct.name || !updatedProduct.price) {
      addToast("❌ Completa los datos del producto", "error");
      return false;
    }

    try {
      const productRef = doc(db, "products", updatedProduct.id);
      await updateDoc(productRef, {
        name: updatedProduct.name,
        price: Number(updatedProduct.price),
        image: updatedProduct.image || null,
      });
      addToast("✅ Producto actualizado", "success");
      return true;
    } catch (error) {
      console.error("Error al actualizar producto:", error);
      addToast("❌ Error al actualizar producto", "error");
      return false;
    }
  };

  const updateProductImage = async (productId, imageUrl) => {
    try {
      const productRef = doc(db, "products", productId);
      await updateDoc(productRef, { image: imageUrl });
      return true;
    } catch (error) {
      console.error("Error al actualizar imagen:", error);
      return false;
    }
  };

  const deleteProduct = async (id) => {
    try {
      await deleteDoc(doc(db, "products", id));
      addToast("✅ Producto eliminado", "success");
      return true;
    } catch (error) {
      console.error("Error al eliminar producto:", error);
      addToast("❌ Error al eliminar producto", "error");
      return false;
    }
  };

  // ==========================================
  // AGREGAR STOCK (transacción: usa el stock REAL de Firestore)
  // ==========================================
  const addStock = async (productId, quantity, movementType, comment, user) => {
    const qty = Number(quantity);
    if (!productId || !qty || qty <= 0) {
      addToast("❌ Cantidad inválida", "error");
      return false;
    }

    const productRef = doc(db, "products", productId);
    const movementRef = doc(collection(db, "stockMovements"));

    try {
      const productName = await runTransaction(db, async (tx) => {
        const snap = await tx.get(productRef);
        if (!snap.exists()) throw new Error("Producto no encontrado");

        const data = snap.data();
        const current = Number(data.stock) || 0;

        tx.update(productRef, { stock: current + qty });
        tx.set(movementRef, {
          productId,
          productName: data.name,
          type: "entrada",
          movementType: movementType || "ENTRADA_PRODUCCION",
          quantity: qty,
          comment: comment || "",
          userName: user?.name || null,
          date: new Date(),
        });

        return data.name;
      });

      addToast(`✅ Se agregaron ${qty} unidades a ${productName}`, "success");
      return true;
    } catch (error) {
      console.error("Error al agregar stock:", error);
      addToast(`❌ ${error.message || "Error al agregar stock"}`, "error");
      return false;
    }
  };

  // ==========================================
  // QUITAR STOCK (transacción: valida contra el stock REAL)
  // ==========================================
  const reduceStock = async (
    productId,
    quantity,
    movementType,
    comment,
    user,
  ) => {
    const qty = Number(quantity);
    if (!productId || !qty || qty <= 0) {
      addToast("❌ Cantidad inválida", "error");
      return false;
    }

    const productRef = doc(db, "products", productId);
    const movementRef = doc(collection(db, "stockMovements"));

    try {
      const productName = await runTransaction(db, async (tx) => {
        const snap = await tx.get(productRef);
        if (!snap.exists()) throw new Error("Producto no encontrado");

        const data = snap.data();
        const current = Number(data.stock) || 0;

        if (current < qty) {
          throw new Error(
            `Stock insuficiente para ${data.name}. Disponible: ${current}`,
          );
        }

        tx.update(productRef, { stock: current - qty });
        tx.set(movementRef, {
          productId,
          productName: data.name,
          type: "salida",
          movementType: movementType || "SALIDA_AJUSTE",
          quantity: qty,
          comment: comment || "",
          userName: user?.name || null,
          date: new Date(),
        });

        return data.name;
      });

      addToast(`✅ Se quitaron ${qty} unidades de ${productName}`, "success");
      return true;
    } catch (error) {
      console.error("Error al quitar stock:", error);
      addToast(`❌ ${error.message || "Error al quitar stock"}`, "error");
      return false;
    }
  };

  // ==========================================
  // ASIGNACIÓN AL TABLERO
  // - Verifica ANTES que el vendedor pueda recibir productos hoy
  // - Descuenta TODOS los productos en UNA sola transacción
  //   (o se descuenta todo, o no se descuenta nada)
  // ==========================================
  const reduceStockForBoard = async (items, seller, user, dailyLoadId) => {
    if (!items || items.length === 0) {
      return { ok: false, error: "Agrega al menos un producto" };
    }
    if (!seller?.id) {
      return { ok: false, error: "Vendedor requerido" };
    }

    // 1) ¿El vendedor ya cerró su jornada de hoy?
    try {
      const snap = await getDocs(
        query(
          collection(db, "dailyLoads"),
          where("date", "==", getTodayKey()),
          where("sellerId", "==", seller.id),
        ),
      );
      const loads = [];
      snap.forEach((d) => loads.push(d.data()));
      const hasOpen = loads.some((l) => l.status === "abierta");
      const hasClosed = loads.some((l) => l.status === "cerrada");

      if (!hasOpen && hasClosed) {
        return {
          ok: false,
          error: `${seller.name} ya cerró su jornada hoy. No se pueden agregar más productos hasta mañana.`,
        };
      }
    } catch (error) {
      console.error("Error verificando jornada del vendedor:", error);
      return {
        ok: false,
        error: "No se pudo verificar la jornada del vendedor. Intenta de nuevo.",
      };
    }

    // 2) Unir productos repetidos
    const merged = new Map();
    items.forEach((item) => {
      const qty = Number(item.assignedQty) || 0;
      if (merged.has(item.productId)) {
        merged.get(item.productId).assignedQty += qty;
      } else {
        merged.set(item.productId, {
          productId: item.productId,
          name: item.name,
          assignedQty: qty,
        });
      }
    });
    const list = Array.from(merged.values());

    for (const item of list) {
      if (!item.assignedQty || item.assignedQty <= 0) {
        return { ok: false, error: `Cantidad inválida para ${item.name}` };
      }
    }

    // 3) Una sola transacción para todos los productos
    try {
      const movementsRef = collection(db, "stockMovements");
      const now = new Date();

      await runTransaction(db, async (tx) => {
        const refs = list.map((i) => doc(db, "products", i.productId));
        const snaps = await Promise.all(refs.map((r) => tx.get(r)));

        // Validar todo antes de escribir nada
        snaps.forEach((snap, idx) => {
          const item = list[idx];
          if (!snap.exists()) {
            throw new Error(`Producto ${item.name} no existe`);
          }
          const current = Number(snap.data().stock) || 0;
          if (current < item.assignedQty) {
            throw new Error(
              `Stock insuficiente para ${item.name}. Disponible: ${current}, solicitado: ${item.assignedQty}`,
            );
          }
        });

        // Escribir
        snaps.forEach((snap, idx) => {
          const item = list[idx];
          const current = Number(snap.data().stock) || 0;

          tx.update(refs[idx], { stock: current - item.assignedQty });
          tx.set(doc(movementsRef), {
            productId: item.productId,
            productName: item.name,
            type: "salida",
            movementType: "SALIDA_TABLERO",
            quantity: item.assignedQty,
            comment: `Asignado a tablero de ${seller.name}`,
            userName: user?.name || null,
            dailyLoadId: dailyLoadId || null,
            tableroSellerId: seller.id,
            tableroSellerName: seller.name,
            date: now,
          });
        });
      });

      return { ok: true };
    } catch (error) {
      console.error("Error reduciendo stock para tablero:", error);
      return { ok: false, error: error.message || "Error al reducir stock" };
    }
  };

  // ==========================================
  // DEVOLUCIÓN DE SOBRANTES AL CERRAR JORNADA
  // - Atómica (todo o nada)
  // - Idempotente: si ya se devolvió para esa carga, no repite
  // ==========================================
  const returnStockFromBoard = async (items, seller, user, dailyLoadId) => {
    try {
      const toReturn = (items || []).filter(
        (i) => Number(i.returnedQty) > 0 && i.productId,
      );
      if (toReturn.length === 0) return true;

      // Evitar devolver dos veces la misma carga
      if (dailyLoadId) {
        const existing = await getDocs(
          query(
            collection(db, "stockMovements"),
            where("dailyLoadId", "==", dailyLoadId),
          ),
        );
        const alreadyReturned = existing.docs.some(
          (d) => d.data().movementType === "ENTRADA_DEVOLUCION_TABLERO",
        );
        if (alreadyReturned) {
          console.warn("La carga ya tenía devolución registrada:", dailyLoadId);
          return true;
        }
      }

      const movementsRef = collection(db, "stockMovements");
      const now = new Date();

      await runTransaction(db, async (tx) => {
        const refs = toReturn.map((i) => doc(db, "products", i.productId));
        const snaps = await Promise.all(refs.map((r) => tx.get(r)));

        snaps.forEach((snap, idx) => {
          if (!snap.exists()) return;
          const item = toReturn[idx];
          const qty = Number(item.returnedQty);
          const current = Number(snap.data().stock) || 0;

          tx.update(refs[idx], { stock: current + qty });
          tx.set(doc(movementsRef), {
            productId: item.productId,
            productName: item.name,
            type: "entrada",
            movementType: "ENTRADA_DEVOLUCION_TABLERO",
            quantity: qty,
            comment: `Devuelto por ${seller.name} desde tablero`,
            userName: user?.name || null,
            dailyLoadId: dailyLoadId || null,
            tableroSellerId: seller.id,
            tableroSellerName: seller.name,
            date: now,
          });
        });
      });

      return true;
    } catch (error) {
      console.error("Error devolviendo stock de tablero:", error);
      addToast(
        "⚠️ La jornada se cerró, pero NO se pudo devolver el stock sobrante. Revisa el inventario.",
        "error",
      );
      return false;
    }
  };

  // ==========================================
  // PEDIDOS: el stock de bodega YA se descontó al asignar el tablero.
  // Crear, editar o cancelar pedidos NO debe mover el stock de bodega
  // (los productos viven en el tablero del vendedor y regresan al
  // cerrar jornada). Se conservan estas funciones para compatibilidad
  // con OrderContext / OrderCard, pero ya no alteran el inventario.
  // ==========================================
  const reduceStockForOrder = async () => true;

  const returnStockFromOrder = async () => { };

  const getStockMovements = async (filters = {}) => {
    try {
      let q;

      if (filters.movementType) {
        q = query(
          collection(db, "stockMovements"),
          where("movementType", "==", filters.movementType),
        );
      } else if (filters.productId) {
        q = query(
          collection(db, "stockMovements"),
          where("productId", "==", filters.productId),
        );
      } else if (filters.tableroSellerId) {
        q = query(
          collection(db, "stockMovements"),
          where("tableroSellerId", "==", filters.tableroSellerId),
        );
      } else {
        q = query(collection(db, "stockMovements"), orderBy("date", "desc"));
      }

      const querySnapshot = await getDocs(q);
      const movements = [];
      querySnapshot.forEach((d) => {
        movements.push({ id: d.id, ...d.data() });
      });

      if (
        filters.movementType ||
        filters.productId ||
        filters.tableroSellerId
      ) {
        movements.sort((a, b) => {
          const dateA = a.date?.toDate ? a.date.toDate() : new Date(a.date);
          const dateB = b.date?.toDate ? b.date.toDate() : new Date(b.date);
          return dateB - dateA;
        });
      }

      return movements;
    } catch (error) {
      console.error("Error al cargar movimientos:", error);
      return [];
    }
  };

  // ==========================================
  // DIAGNÓSTICO / RECÁLCULO DE STOCK
  // - { dryRun: true } solo analiza, NO modifica nada
  // - Sin dryRun aplica los ajustes
  // - legacy: neto de movimientos de "edición de pedidos"
  //   (SALIDA_VENTA y ENTRADA_DEVOLUCION), que NO son movimiento físico
  // ==========================================
  const recalculateStockFromMovements = async (user, options = {}) => {
    const { dryRun = false } = options;

    try {
      const snap = await getDocs(collection(db, "stockMovements"));
      const movements = [];
      snap.forEach((d) => movements.push({ id: d.id, ...d.data() }));

      const balanceByProduct = {};

      movements.forEach((m) => {
        if (!m.productId) return;
        if (!balanceByProduct[m.productId]) {
          balanceByProduct[m.productId] = {
            productName: m.productName || "—",
            entradas: 0,
            salidas: 0,
            balance: 0,
            legacyNet: 0,
          };
        }
        const entry = balanceByProduct[m.productId];
        const qty = Number(m.quantity) || 0;

        if (m.type === "entrada") {
          entry.entradas += qty;
          entry.balance += qty;
          if (m.movementType === "ENTRADA_DEVOLUCION") entry.legacyNet += qty;
        } else if (m.type === "salida") {
          entry.salidas += qty;
          entry.balance -= qty;
          if (m.movementType === "SALIDA_VENTA") entry.legacyNet -= qty;
        }
      });

      const productsSnap = await getDocs(collection(db, "products"));
      const productsList = [];
      productsSnap.forEach((d) => productsList.push({ id: d.id, ...d.data() }));

      const diffs = [];
      const legacy = [];

      productsList.forEach((p) => {
        const balance = balanceByProduct[p.id];
        if (!balance) return;

        if (balance.legacyNet !== 0) {
          legacy.push({ name: p.name, net: balance.legacyNet });
        }

        const stockActual = Number(p.stock) || 0;
        const stockCalculado = balance.balance;

        if (stockActual !== stockCalculado) {
          diffs.push({
            productId: p.id,
            name: p.name,
            antes: stockActual,
            despues: stockCalculado,
            diferencia: stockCalculado - stockActual,
          });
        }
      });

      if (dryRun) {
        return {
          total: productsList.length,
          ajustados: diffs.length,
          diffs,
          legacy,
          dryRun: true,
        };
      }

      await Promise.all(
        diffs.map((d) =>
          updateDoc(doc(db, "products", d.productId), { stock: d.despues }),
        ),
      );

      if (diffs.length > 0) {
        await addDoc(collection(db, "stockMovements"), {
          productId: null,
          productName: "RECÁLCULO DE STOCK",
          type: "ajuste",
          movementType: "SALIDA_AJUSTE",
          quantity: 0,
          comment: `Recálculo manual ejecutado por ${user?.name || "—"}. ${diffs.length} productos ajustados.`,
          userName: user?.name || null,
          date: new Date(),
        });
      }

      return { total: productsList.length, ajustados: diffs.length, diffs, legacy };
    } catch (error) {
      console.error("Error recalculando stock:", error);
      return { total: 0, ajustados: 0, diffs: [], legacy: [], error };
    }
  };

  return (
    <ProductContext.Provider
      value={{
        products,
        loading,
        movementTypes,
        addProduct,
        updateProduct,
        updateProductImage,
        deleteProduct,
        addStock,
        reduceStock,
        reduceStockForOrder,
        returnStockFromOrder,
        reduceStockForBoard,
        returnStockFromBoard,
        getStockMovements,
        recalculateStockFromMovements,
      }}
    >
      {children}
    </ProductContext.Provider>
  );
}