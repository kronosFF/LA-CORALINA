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

export function ProductProvider({ children }) {
  const { addToast } = useToast();

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const movementTypes = {
    ENTRADA_PRODUCCION: { label: "🏭 Entrada por producción", type: "entrada" },
    ENTRADA_COMPRA: { label: "📦 Entrada por compra", type: "entrada" },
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
      querySnapshot.forEach((doc) => {
        productsList.push({ id: doc.id, ...doc.data() });
      });

      if (productsList.length === 0) {
        const initialProducts = [
          { name: "Botellón 20L", price: 8000, stock: 50, image: null },
          { name: "Paca x20", price: 12000, stock: 30, image: null },
          { name: "Botella 1L", price: 2000, stock: 100, image: null },
          { name: "Galón 5L", price: 4000, stock: 40, image: null },
        ];

        const addInitialProducts = async () => {
          for (const product of initialProducts) {
            await addDoc(collection(db, "products"), product);
          }
        };
        addInitialProducts();
      }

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

  // La confirmación ahora la pide la interfaz (modal en Products.jsx)
  // antes de llamar a esta función.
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

  const addStock = async (productId, quantity, movementType, comment, user) => {
    const product = products.find((p) => p.id === productId);
    if (!product) return false;

    try {
      const productRef = doc(db, "products", productId);
      await updateDoc(productRef, {
        stock: (product.stock || 0) + Number(quantity),
      });

      await addDoc(collection(db, "stockMovements"), {
        productId,
        productName: product.name,
        type: "entrada",
        movementType: movementType,
        quantity: Number(quantity),
        comment: comment,
        userName: user?.name,
        date: new Date(),
      });

      addToast(
        `✅ Se agregaron ${quantity} unidades a ${product.name}`,
        "success",
      );
      return true;
    } catch (error) {
      console.error("Error al agregar stock:", error);
      addToast("❌ Error al agregar stock", "error");
      return false;
    }
  };

  const reduceStock = async (
    productId,
    quantity,
    movementType,
    comment,
    user,
  ) => {
    const product = products.find((p) => p.id === productId);
    if (!product) {
      console.error("Producto no encontrado:", productId);
      return false;
    }

    if (product.stock < quantity) {
      addToast(
        `❌ Stock insuficiente para ${product.name}. Disponible: ${product.stock}`,
        "error",
      );
      return false;
    }

    try {
      const productRef = doc(db, "products", productId);
      await updateDoc(productRef, { stock: product.stock - Number(quantity) });

      const finalMovementType = movementType || "SALIDA_AJUSTE";

      await addDoc(collection(db, "stockMovements"), {
        productId,
        productName: product.name,
        type: "salida",
        movementType: finalMovementType,
        quantity: Number(quantity),
        comment: comment,
        userName: user?.name,
        date: new Date(),
      });

      addToast(
        `✅ Se quitaron ${quantity} unidades de ${product.name}`,
        "success",
      );
      return true;
    } catch (error) {
      console.error("Error al quitar stock:", error);
      addToast("❌ Error al quitar stock", "error");
      return false;
    }
  };

  const reduceStockForBoard = async (items, seller, user, dailyLoadId) => {
    for (const item of items) {
      const product = products.find((p) => p.id === item.productId);
      if (!product) {
        return {
          ok: false,
          error: `Producto ${item.name} no encontrado`,
        };
      }
      if ((product.stock || 0) < item.assignedQty) {
        return {
          ok: false,
          error: `Stock insuficiente para ${item.name}. Disponible: ${product.stock}, solicitado: ${item.assignedQty}`,
        };
      }
    }

    try {
      const movementsRef = collection(db, "stockMovements");

      for (const item of items) {
        const productRef = doc(db, "products", item.productId);

        await runTransaction(db, async (transaction) => {
          const productDoc = await transaction.get(productRef);
          if (!productDoc.exists()) {
            throw new Error(`Producto ${item.name} no existe`);
          }

          const currentStock = productDoc.data().stock || 0;
          if (currentStock < item.assignedQty) {
            throw new Error(
              `Stock insuficiente para ${item.name}. Disponible: ${currentStock}`,
            );
          }

          transaction.update(productRef, {
            stock: currentStock - item.assignedQty,
          });

          const newMovementRef = doc(movementsRef);
          transaction.set(newMovementRef, {
            productId: item.productId,
            productName: item.name,
            type: "salida",
            movementType: "SALIDA_TABLERO",
            quantity: item.assignedQty,
            comment: `Asignado a tablero de ${seller.name}`,
            userName: user?.name,
            dailyLoadId: dailyLoadId,
            tableroSellerId: seller.id,
            tableroSellerName: seller.name,
            date: new Date(),
          });
        });
      }

      return { ok: true };
    } catch (error) {
      console.error("Error reduciendo stock para tablero:", error);
      return { ok: false, error: error.message || "Error al reducir stock" };
    }
  };

  const returnStockFromBoard = async (items, seller, user, dailyLoadId) => {
    try {
      const movementsRef = collection(db, "stockMovements");

      for (const item of items) {
        if (!item.returnedQty || item.returnedQty <= 0) continue;

        const productRef = doc(db, "products", item.productId);

        await runTransaction(db, async (transaction) => {
          const productDoc = await transaction.get(productRef);
          if (!productDoc.exists()) return;

          const currentStock = productDoc.data().stock || 0;
          transaction.update(productRef, {
            stock: currentStock + item.returnedQty,
          });

          const newMovementRef = doc(movementsRef);
          transaction.set(newMovementRef, {
            productId: item.productId,
            productName: item.name,
            type: "entrada",
            movementType: "ENTRADA_DEVOLUCION_TABLERO",
            quantity: item.returnedQty,
            comment: `Devuelto por ${seller.name} desde tablero`,
            userName: user?.name,
            dailyLoadId: dailyLoadId,
            tableroSellerId: seller.id,
            tableroSellerName: seller.name,
            date: new Date(),
          });
        });
      }

      return true;
    } catch (error) {
      console.error("Error devolviendo stock de tablero:", error);
      return false;
    }
  };

  const reduceStockForOrder = async (items, user) => {
    for (const item of items) {
      const product = products.find((p) => p.id === item.id);
      if (!product || product.stock < item.qty) {
        addToast(`❌ Stock insuficiente para ${item.name}`, "error");
        return false;
      }
    }

    try {
      for (const item of items) {
        const productRef = doc(db, "products", item.id);
        await runTransaction(db, async (transaction) => {
          const productDoc = await transaction.get(productRef);
          const currentStock = productDoc.data().stock || 0;
          if (currentStock < item.qty) {
            throw new Error(`Stock insuficiente para ${item.name}`);
          }
          transaction.update(productRef, {
            stock: currentStock - item.qty,
          });

          const newMovementRef = doc(collection(db, "stockMovements"));
          transaction.set(newMovementRef, {
            productId: item.id,
            productName: item.name,
            type: "salida",
            movementType: "SALIDA_VENTA",
            quantity: item.qty,
            comment: `Venta - ${item.name} x${item.qty}`,
            userName: user?.name,
            date: new Date(),
          });
        });
      }
      return true;
    } catch (error) {
      console.error("Error al procesar la salida de stock:", error);
      addToast(`❌ ${error.message}`, "error");
      return false;
    }
  };

  const returnStockFromOrder = async (items, user) => {
    try {
      for (const item of items) {
        const productRef = doc(db, "products", item.id);
        await runTransaction(db, async (transaction) => {
          const productDoc = await transaction.get(productRef);
          if (!productDoc.exists()) return;
          const currentStock = productDoc.data().stock || 0;

          transaction.update(productRef, {
            stock: currentStock + item.qty,
          });

          const newMovementRef = doc(collection(db, "stockMovements"));
          transaction.set(newMovementRef, {
            productId: item.id,
            productName: item.name,
            type: "entrada",
            movementType: "ENTRADA_DEVOLUCION",
            quantity: item.qty,
            comment: "Devolución por cancelación",
            userName: user?.name,
            date: new Date(),
          });
        });
      }
    } catch (error) {
      console.error("Error al devolver stock de pedido:", error);
    }
  };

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
      querySnapshot.forEach((doc) => {
        movements.push({ id: doc.id, ...doc.data() });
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

  const recalculateStockFromMovements = async (user) => {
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
          };
        }
        const entry = balanceByProduct[m.productId];
        const qty = Number(m.quantity) || 0;

        if (m.type === "entrada") {
          entry.entradas += qty;
          entry.balance += qty;
        } else if (m.type === "salida") {
          entry.salidas += qty;
          entry.balance -= qty;
        }
      });

      const productsSnap = await getDocs(collection(db, "products"));
      const productsList = [];
      productsSnap.forEach((d) =>
        productsList.push({ id: d.id, ...d.data() }),
      );

      const diffs = [];
      const promises = [];

      productsList.forEach((p) => {
        const balance = balanceByProduct[p.id];
        if (!balance) return;

        const stockActual = p.stock || 0;
        const stockCalculado = balance.balance;

        if (stockActual !== stockCalculado) {
          diffs.push({
            productId: p.id,
            name: p.name,
            antes: stockActual,
            despues: stockCalculado,
            diferencia: stockCalculado - stockActual,
          });

          const productRef = doc(db, "products", p.id);
          promises.push(updateDoc(productRef, { stock: stockCalculado }));
        }
      });

      await Promise.all(promises);

      if (diffs.length > 0) {
        await addDoc(collection(db, "stockMovements"), {
          productId: null,
          productName: "RECÁLCULO DE STOCK",
          type: "ajuste",
          movementType: "SALIDA_AJUSTE",
          quantity: 0,
          comment: `Recálculo manual ejecutado por ${user?.name || "—"}. ${diffs.length} productos ajustados.`,
          userName: user?.name,
          date: new Date(),
        });
      }

      return { total: productsList.length, ajustados: diffs.length, diffs };
    } catch (error) {
      console.error("Error recalculando stock:", error);
      return { total: 0, ajustados: 0, diffs: [], error };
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
