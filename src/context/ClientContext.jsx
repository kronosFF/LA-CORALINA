import React, { createContext, useState, useRef } from "react";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  limit,
  startAt,
  endAt,
  where,
} from "firebase/firestore";
import { db } from "../config/firebase";

export const ClientContext = createContext();

const buildSearchIndex = (name, businessName) => {
  const normalize = (str) =>
    (str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const terms = new Set();

  const addPrefixes = (text) => {
    if (!text) return;
    const compact = text.replace(/\s+/g, "");
    for (let i = 2; i <= Math.min(compact.length, 20); i++) {
      terms.add(compact.substring(0, i));
    }
    const words = text.split(/\s+/);
    words.forEach((word) => {
      if (word.length < 2) return;
      for (let i = 2; i <= Math.min(word.length, 20); i++) {
        terms.add(word.substring(0, i));
      }
    });
  };

  addPrefixes(normalize(name));
  addPrefixes(normalize(businessName));

  return Array.from(terms);
};

const normalizeTerm = (term) =>
  (term || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function ClientProvider({ children }) {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(false);

  const initialized = useRef(false);

  const migrateSearchIndex = async () => {
    try {
      const snap = await getDocs(collection(db, "clients"));
      let updated = 0;
      const promises = [];

      snap.forEach((d) => {
        const data = d.data();
        if (!data.searchIndex || data.searchIndex.length === 0) {
          const newIndex = buildSearchIndex(data.name, data.businessName);
          promises.push(
            updateDoc(doc(db, "clients", d.id), { searchIndex: newIndex }),
          );
          updated++;
        }
      });

      await Promise.all(promises);
      return { total: snap.size, updated };
    } catch (error) {
      console.error("Error en migración:", error);
      return { total: 0, updated: 0, error };
    }
  };

  if (typeof window !== "undefined") {
    window.__migrateClientSearchIndex = migrateSearchIndex;
  }

  const searchClients = async (rawTerm) => {
    const term = normalizeTerm(rawTerm);
    if (term.length < 2) return [];

    const words = term.split(" ").filter((w) => w.length >= 2);
    const end = term + "\uf8ff";

    try {
      const queries = [];

      queries.push(
        getDocs(
          query(
            collection(db, "clients"),
            orderBy("name"),
            startAt(term),
            endAt(end),
            limit(10),
          ),
        ).catch(() => ({ forEach: () => { } })),
      );

      queries.push(
        getDocs(
          query(
            collection(db, "clients"),
            orderBy("businessName"),
            startAt(term),
            endAt(end),
            limit(10),
          ),
        ).catch(() => ({ forEach: () => { } })),
      );

      queries.push(
        getDocs(
          query(
            collection(db, "clients"),
            where("searchIndex", "array-contains", term.replace(/\s+/g, "")),
            limit(10),
          ),
        ).catch(() => ({ forEach: () => { } })),
      );

      words.slice(0, 3).forEach((word) => {
        queries.push(
          getDocs(
            query(
              collection(db, "clients"),
              where("searchIndex", "array-contains", word),
              limit(10),
            ),
          ).catch(() => ({ forEach: () => { } })),
        );
      });

      const snaps = await Promise.all(queries);

      const map = new Map();
      snaps.forEach((snap) => {
        snap.forEach((d) => {
          if (!map.has(d.id)) {
            map.set(d.id, { id: d.id, ...d.data() });
          }
        });
      });

      return Array.from(map.values()).sort((a, b) =>
        (a.name || "").localeCompare(b.name || ""),
      );
    } catch (error) {
      console.error("Error buscando clientes:", error);
      return [];
    }
  };

  const updateLastOrderDate = async (clientId, orderDate) => {
    if (!clientId) return;
    try {
      const clientRef = doc(db, "clients", clientId);
      await updateDoc(clientRef, {
        lastOrderDate: orderDate || new Date(),
      });
    } catch (error) {
      console.error("Error al actualizar última fecha de pedido:", error);
    }
  };

  const addClient = async (newClient) => {
    if (!newClient.name || !newClient.phone) {
      alert("❌ Nombre y teléfono son requeridos");
      return false;
    }

    try {
      const dupSnap = await getDocs(
        query(
          collection(db, "clients"),
          where("phone", "==", newClient.phone),
          limit(1),
        ),
      );
      if (!dupSnap.empty) {
        alert("❌ Ya existe un cliente con ese teléfono");
        return false;
      }
    } catch (error) {
      console.warn("No se pudo verificar duplicado:", error);
    }

    try {
      const clientData = {
        name: newClient.name,
        businessName: newClient.businessName || "",
        phone: newClient.phone,
        address: newClient.address || "",
        location: newClient.location || "",
        notes: newClient.notes || "",
        email: newClient.email || "",
        photo: newClient.photo || null,
        alertDays: Number(newClient.alertDays) || 0,
        prepMinutes: Number(newClient.prepMinutes) || 15,
        deliveryMinutes: Number(newClient.deliveryMinutes) || 30,
        lastOrderDate: null,
        searchIndex: buildSearchIndex(newClient.name, newClient.businessName),
        specialPrices: newClient.specialPrices || {},
        loyaltyCard: newClient.loyaltyCard || null,
      };
      const docRef = await addDoc(collection(db, "clients"), clientData);

      alert("✅ Cliente creado");
      return { id: docRef.id, ...clientData };
    } catch (error) {
      console.error("Error al crear cliente:", error);
      alert("❌ Error al crear cliente");
      return false;
    }
  };

  const updateClient = async (updatedClient) => {
    if (!updatedClient.name || !updatedClient.phone) {
      alert("❌ Nombre y teléfono son requeridos");
      return false;
    }

    try {
      const clientRef = doc(db, "clients", updatedClient.id);
      const updatedData = {
        name: updatedClient.name,
        businessName: updatedClient.businessName || "",
        phone: updatedClient.phone,
        address: updatedClient.address || "",
        location: updatedClient.location || "",
        notes: updatedClient.notes || "",
        email: updatedClient.email || "",
        photo: updatedClient.photo || null,
        alertDays: Number(updatedClient.alertDays) || 0,
        prepMinutes: Number(updatedClient.prepMinutes) || 15,
        deliveryMinutes: Number(updatedClient.deliveryMinutes) || 30,
        searchIndex: buildSearchIndex(
          updatedClient.name,
          updatedClient.businessName,
        ),
        specialPrices: updatedClient.specialPrices || {},
        loyaltyCard: updatedClient.loyaltyCard || null,
      };

      await updateDoc(clientRef, updatedData);

      alert("✅ Cliente actualizado");
      return true;
    } catch (error) {
      console.error("Error al actualizar cliente:", error);
      alert("❌ Error al actualizar cliente");
      return false;
    }
  };

  const updateClientPhoto = async (clientId, photoUrl) => {
    try {
      const clientRef = doc(db, "clients", clientId);
      await updateDoc(clientRef, { photo: photoUrl });
      return true;
    } catch (error) {
      console.error("Error al actualizar foto:", error);
      return false;
    }
  };

  const updateClientLoyalty = async (clientId, loyaltyCard) => {
    try {
      const clientRef = doc(db, "clients", clientId);
      await updateDoc(clientRef, { loyaltyCard });
      return true;
    } catch (error) {
      console.error("Error al actualizar tarjeta de fidelidad:", error);
      return false;
    }
  };

  const deleteClient = async (id) => {
    if (
      !confirm(
        "¿Eliminar este cliente? Se eliminarán también sus pedidos asociados.",
      )
    )
      return false;

    try {
      await deleteDoc(doc(db, "clients", id));
      alert("✅ Cliente eliminado");
      return true;
    } catch (error) {
      console.error("Error al eliminar cliente:", error);
      alert("❌ Error al eliminar cliente");
      return false;
    }
  };

  const getInactiveClients = () => [];

  const applyLoyaltyAfterOrder = async (clientId, items) => {
    if (!clientId || !items || items.length === 0) return null;

    try {
      const clientRef = doc(db, "clients", clientId);
      const clientSnap = await getDocs(
        query(collection(db, "clients"), where("__name__", "==", clientId)),
      );
      if (clientSnap.empty) return null;

      const client = clientSnap.docs[0].data();
      const loyalty = client.loyaltyCard;

      if (!loyalty || !loyalty.enabled || !loyalty.productId) return null;

      const ruleQty = Number(loyalty.ruleQuantity) || 10;
      const boughtItem = items.find((i) => i.id === loyalty.productId);

      if (!boughtItem) return null;

      const paidQty = boughtItem.qty || 0;
      const currentCount = Number(loyalty.count) || 0;
      const currentFree = Number(loyalty.freeAvailable) || 0;

      const newCount = currentCount + paidQty;
      const totalFree = currentFree + Math.floor(newCount / ruleQty);
      const remainingCount = newCount % ruleQty;

      const updatedLoyalty = {
        ...loyalty,
        count: remainingCount,
        freeAvailable: totalFree,
        lastUpdated: new Date(),
      };

      await updateDoc(clientRef, { loyaltyCard: updatedLoyalty });

      return {
        loyalty: updatedLoyalty,
        gainedFree: totalFree - currentFree,
      };
    } catch (error) {
      console.error("Error aplicando tarjeta de fidelidad:", error);
      return null;
    }
  };

  const consumeLoyaltyFree = async (clientId, quantity) => {
    if (!clientId || !quantity || quantity <= 0) return null;

    try {
      const clientSnap = await getDocs(
        query(collection(db, "clients"), where("__name__", "==", clientId)),
      );
      if (clientSnap.empty) return null;

      const clientRef = doc(db, "clients", clientId);
      const client = clientSnap.docs[0].data();
      const loyalty = client.loyaltyCard;

      if (!loyalty || !loyalty.enabled) return null;

      const currentFree = Number(loyalty.freeAvailable) || 0;
      const toConsume = Math.min(quantity, currentFree);

      if (toConsume <= 0) return null;

      const updatedLoyalty = {
        ...loyalty,
        freeAvailable: currentFree - toConsume,
        lastUpdated: new Date(),
      };

      await updateDoc(clientRef, { loyaltyCard: updatedLoyalty });

      return updatedLoyalty;
    } catch (error) {
      console.error("Error consumiendo gratis:", error);
      return null;
    }
  };

  return (
    <ClientContext.Provider
      value={{
        clients,
        loading,
        addClient,
        updateClient,
        deleteClient,
        updateClientPhoto,
        updateClientLoyalty,
        updateLastOrderDate,
        getInactiveClients,
        searchClients,
        buildSearchIndex,
        applyLoyaltyAfterOrder,
        consumeLoyaltyFree,
      }}
    >
      {children}
    </ClientContext.Provider>
  );
}