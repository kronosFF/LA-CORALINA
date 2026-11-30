import { useState, useContext, useEffect, useRef } from "react";
import { OrderContext } from "../../context/OrderContext";
import { ProductContext } from "../../context/ProductContext";
import { AuthContext } from "../../context/AuthContext";
import { ClientContext } from "../../context/ClientContext";
import { AssignmentContext } from "../../context/AssignmentContext";
import { useToast } from "../../context/ToastContext";
import { useDebounce } from "../../hooks/useDebounce";
import { doc, updateDoc, getDoc } from "firebase/firestore";
import { db } from "../../config/firebase";
import Icons from "../../components/icons/Icons";
import "./CreateOrder.css";

// Identificador único de UN pedido. Se crea al abrir el formulario y se
// conserva hasta que el pedido se guarda bien. Si el guardado se repite
// (doble clic, mala señal), el sistema reconoce que es el mismo pedido.
const newRequestId = () => {
  const random =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `ord_${random}`;
};

const EMPTY_CLIENT = {
  id: null,
  name: "",
  businessName: "",
  phone: "",
  address: "",
  location: "",
  notes: "",
  prepMinutes: 15,
  deliveryMinutes: 30,
  specialPrices: {},
  loyaltyCard: null,
};

const EMPTY_NEW_CLIENT = {
  name: "",
  businessName: "",
  phone: "",
  address: "",
  location: "",
  notes: "",
};

export default function CreateOrder() {
  const { addOrder, getOrdersBySellerAndDate } = useContext(OrderContext);
  const { products } = useContext(ProductContext);
  const { user, users, sendNotification } = useContext(AuthContext);
  const {
    addClient,
    updateLastOrderDate,
    searchClients,
    applyLoyaltyAfterOrder,
  } = useContext(ClientContext);
  const { getOpenLoadBySeller, getTodayKey } = useContext(AssignmentContext);
  const { addToast } = useToast();

  const isVendedor = user?.role === "vendedor";

  const [clientSearch, setClientSearch] = useState("");
  const [client, setClient] = useState(EMPTY_CLIENT);

  const debouncedClientSearch = useDebounce(clientSearch, 400);
  const [clientResults, setClientResults] = useState([]);
  const [searchingClients, setSearchingClients] = useState(false);
  const [hasSearchedClients, setHasSearchedClients] = useState(false);

  const [showNewClientForm, setShowNewClientForm] = useState(false);
  const [newClient, setNewClient] = useState(EMPTY_NEW_CLIENT);
  const [savingNewClient, setSavingNewClient] = useState(false);
  const newClientLock = useRef(false);

  const [search, setSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [qty, setQty] = useState(1);
  const [items, setItems] = useState([]);

  const [selectedSellerId, setSelectedSellerId] = useState("");
  const [sellerOrdersToday, setSellerOrdersToday] = useState([]);
  const [loadingSellerOrders, setLoadingSellerOrders] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);

  // Identificador único del pedido que se está armando
  const requestIdRef = useRef(newRequestId());

  const sellers = users.filter(
    (u) => u.role === "vendedor" && u.active !== false,
  );

  const debouncedProductSearch = useDebounce(search, 300);

  const targetSellerId = isVendedor ? user?.id : selectedSellerId;

  const openLoad = (() => {
    if (!targetSellerId) return null;
    return getOpenLoadBySeller(targetSellerId, getTodayKey());
  })();

  useEffect(() => {
    let cancelled = false;

    const loadSellerOrders = async () => {
      if (!targetSellerId) {
        setSellerOrdersToday([]);
        return;
      }

      setLoadingSellerOrders(true);

      try {
        const today = new Date();
        const data = await getOrdersBySellerAndDate(
          targetSellerId,
          today,
          today,
        );
        if (!cancelled) {
          setSellerOrdersToday(data || []);
        }
      } catch (error) {
        console.error("Error cargando pedidos del vendedor:", error);
        if (!cancelled) setSellerOrdersToday([]);
      }

      if (!cancelled) setLoadingSellerOrders(false);
    };

    loadSellerOrders();
    return () => {
      cancelled = true;
    };
  }, [targetSellerId, getOrdersBySellerAndDate]);

  const getCommittedFromOrders = (sellerId, ordersList) => {
    const committed = {};
    if (!sellerId || !ordersList || !Array.isArray(ordersList))
      return committed;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    ordersList.forEach((order) => {
      if (!order) return;
      if (order.sellerId !== sellerId) return;
      if (order.status === "cancelado") return;

      const orderDate = order.createdAt?.toDate
        ? order.createdAt.toDate()
        : new Date(order.createdAt);
      if (isNaN(orderDate.getTime())) return;

      const dayStart = new Date(orderDate);
      dayStart.setHours(0, 0, 0, 0);
      if (dayStart.getTime() !== today.getTime()) return;

      (order.items || []).forEach((item) => {
        if (!item || !item.id) return;
        if (!committed[item.id]) committed[item.id] = 0;
        committed[item.id] += item.qty || 0;
      });
    });

    return committed;
  };

  const committedToday = getCommittedFromOrders(
    targetSellerId,
    sellerOrdersToday,
  );

  const boardAvailability = (() => {
    if (!openLoad) return {};
    const map = {};
    openLoad.items.forEach((item) => {
      const assigned = item.assignedQty || 0;
      const returned = item.returnedQty || 0;
      const committed = committedToday[item.productId] || 0;
      map[item.productId] = {
        assigned,
        returned,
        committed,
        available: assigned - returned - committed,
      };
    });
    return map;
  })();

  const availableProducts = (() => {
    if (!openLoad) return [];
    return openLoad.items
      .map((item) => {
        const productData = products.find((p) => p.id === item.productId);
        if (!productData) return null;
        const info = boardAvailability[item.productId] || {
          assigned: 0,
          returned: 0,
          committed: 0,
          available: 0,
        };
        return {
          ...productData,
          stock: info.available,
          boardAssigned: info.assigned,
          boardCommitted: info.committed,
          boardAvailable: info.available,
        };
      })
      .filter((p) => p !== null);
  })();

  const getPriceForClient = (product, clientData) => {
    if (!clientData?.specialPrices) return product.price;
    const special = clientData.specialPrices[product.id];
    if (special && Number(special) > 0) return Number(special);
    return product.price;
  };

  useEffect(() => {
    let cancelled = false;
    const runSearch = async () => {
      const term = debouncedClientSearch.trim();
      if (term.length < 2) {
        setClientResults([]);
        setHasSearchedClients(false);
        return;
      }
      setSearchingClients(true);
      setHasSearchedClients(true);
      const results = await searchClients(term);
      if (!cancelled) {
        setClientResults(results);
        setSearchingClients(false);
      }
    };
    runSearch();
    return () => {
      cancelled = true;
    };
  }, [debouncedClientSearch, searchClients]);

  const selectClient = (c) => {
    setClient({
      id: c.id || null,
      name: c.name || "",
      businessName: c.businessName || "",
      phone: c.phone || "",
      address: c.address || "",
      location: c.location || "",
      notes: c.notes || "",
      prepMinutes: c.prepMinutes || 15,
      deliveryMinutes: c.deliveryMinutes || 30,
      specialPrices: c.specialPrices || {},
      loyaltyCard: c.loyaltyCard || null,
    });
    setClientSearch(
      c.businessName
        ? `${c.name} - ${c.businessName} - ${c.phone}`
        : `${c.name} - ${c.phone}`,
    );
    setClientResults([]);
    setHasSearchedClients(false);
    setShowNewClientForm(false);
  };

  const openNewClientForm = () => {
    setNewClient({
      name: clientSearch.trim(),
      businessName: "",
      phone: "",
      address: "",
      location: "",
      notes: "",
    });
    setShowNewClientForm(true);
    setClientResults([]);
  };

  const handleSaveNewClient = async () => {
    if (newClientLock.current) return;

    if (!newClient.name.trim()) {
      addToast("El nombre del cliente es obligatorio", "error");
      return;
    }
    if (!newClient.phone.trim()) {
      addToast("El teléfono es obligatorio", "error");
      return;
    }
    if (!newClient.address.trim()) {
      addToast("La dirección es obligatoria", "error");
      return;
    }

    newClientLock.current = true;
    setSavingNewClient(true);

    try {
      const result = await addClient({
        name: newClient.name.trim(),
        businessName: newClient.businessName.trim(),
        phone: newClient.phone.trim(),
        address: newClient.address.trim(),
        location: newClient.location.trim(),
        notes: newClient.notes.trim(),
        email: "",
        alertDays: 0,
        prepMinutes: 15,
        deliveryMinutes: 30,
        specialPrices: {},
        loyaltyCard: null,
      });

      if (result && result.id) {
        setClient({
          id: result.id,
          name: result.name,
          businessName: result.businessName || "",
          phone: result.phone,
          address: result.address || "",
          location: result.location || "",
          notes: result.notes || "",
          prepMinutes: result.prepMinutes || 15,
          deliveryMinutes: result.deliveryMinutes || 30,
          specialPrices: {},
          loyaltyCard: null,
        });
        setClientSearch(
          result.businessName
            ? `${result.name} - ${result.businessName} - ${result.phone}`
            : `${result.name} - ${result.phone}`,
        );
        setShowNewClientForm(false);
        addToast("✅ Cliente creado y seleccionado", "success");
      } else {
        addToast("❌ No se pudo crear el cliente", "error");
      }
    } finally {
      newClientLock.current = false;
      setSavingNewClient(false);
    }
  };

  const handleCancelNewClient = () => {
    if (savingNewClient) return;
    setShowNewClientForm(false);
    setNewClient(EMPTY_NEW_CLIENT);
  };

  const filteredProducts = availableProducts.filter((p) =>
    p.name.toLowerCase().includes(debouncedProductSearch.toLowerCase()),
  );

  const selectProduct = (p) => {
    if ((p.boardAvailable || 0) <= 0) {
      addToast(
        `${p.name}: no hay disponible en el tablero. ${p.boardAssigned} asignados, ${p.boardCommitted} ya comprometidos en pedidos activos.`,
        "error",
      );
      return;
    }
    setSelectedProduct(p);
    setSearch(p.name);
  };

  const addItem = () => {
    if (!selectedProduct) return;

    const alreadyInCart = items
      .filter((i) => i.id === selectedProduct.id)
      .reduce((acc, i) => acc + i.qty, 0);

    const availableForThis = selectedProduct.stock - alreadyInCart;

    if (qty > availableForThis) {
      addToast(
        `Solo tienes ${availableForThis} disponibles en el tablero (ya en carrito: ${alreadyInCart})`,
        "error",
      );
      return;
    }

    const finalPrice = getPriceForClient(selectedProduct, client);
    const isSpecial = client.specialPrices?.[selectedProduct.id];

    setItems([
      ...items,
      {
        ...selectedProduct,
        price: finalPrice,
        qty,
        isSpecialPrice: !!isSpecial,
        isFree: false,
      },
    ]);
    setSelectedProduct(null);
    setSearch("");
    setQty(1);
  };

  const addLoyaltyFree = () => {
    if (!client.loyaltyCard?.enabled) {
      addToast("Este cliente no tiene tarjeta de regalo activa", "error");
      return;
    }

    const freeAvailable = Number(client.loyaltyCard.freeAvailable) || 0;
    if (freeAvailable <= 0) {
      addToast("No hay productos gratis disponibles", "error");
      return;
    }

    const productId = client.loyaltyCard.productId;
    const productData = products.find((p) => p.id === productId);
    if (!productData) {
      addToast("Producto de tarjeta no encontrado", "error");
      return;
    }

    const freeInCart = items
      .filter((i) => i.id === productId && i.isFree)
      .reduce((acc, i) => acc + i.qty, 0);

    if (freeInCart >= freeAvailable) {
      addToast(
        `Ya agregaste los ${freeAvailable} gratis disponibles al carrito`,
        "error",
      );
      return;
    }

    if (openLoad) {
      const info = boardAvailability[productId] || {
        assigned: 0,
        returned: 0,
        committed: 0,
        available: 0,
      };
      const alreadyInCart = items
        .filter((i) => i.id === productId)
        .reduce((acc, i) => acc + i.qty, 0);

      if (alreadyInCart + 1 > info.available) {
        addToast(
          `No hay suficiente disponible en tablero para agregar el gratis (disponible: ${info.available})`,
          "error",
        );
        return;
      }
    }

    const existing = items.find((i) => i.id === productId && i.isFree);

    if (existing) {
      setItems(
        items.map((i) =>
          i.id === productId && i.isFree ? { ...i, qty: i.qty + 1 } : i,
        ),
      );
    } else {
      setItems([
        ...items,
        {
          ...productData,
          price: 0,
          qty: 1,
          isSpecialPrice: false,
          isFree: true,
        },
      ]);
    }

    addToast(`🎁 Producto gratis agregado al carrito`, "success");
  };

  const removeItem = (i) => {
    const copy = [...items];
    copy.splice(i, 1);
    setItems(copy);
  };

  const consumeLoyaltyFree = async (clientId, quantity) => {
    try {
      const clientRef = doc(db, "clients", clientId);
      const snap = await getDoc(clientRef);
      if (!snap.exists()) return;
      const data = snap.data();
      if (!data.loyaltyCard) return;
      const currentFree = Number(data.loyaltyCard.freeAvailable) || 0;
      const newFree = Math.max(0, currentFree - quantity);
      await updateDoc(clientRef, {
        loyaltyCard: {
          ...data.loyaltyCard,
          freeAvailable: newFree,
          lastUpdated: new Date(),
        },
      });
    } catch (error) {
      console.error("Error actualizando gratis consumidos:", error);
    }
  };

  // Vacía el formulario y prepara un identificador NUEVO para el próximo pedido
  const resetForm = () => {
    setClient(EMPTY_CLIENT);
    setClientSearch("");
    setClientResults([]);
    setHasSearchedClients(false);
    setShowNewClientForm(false);
    setNewClient(EMPTY_NEW_CLIENT);
    setItems([]);
    setSelectedSellerId("");
    requestIdRef.current = newRequestId();
  };

  const handleSubmit = async () => {
    if (submitLock.current) return;

    if (!client.id) {
      addToast("Selecciona o crea un cliente", "error");
      return;
    }
    if (items.length === 0) {
      addToast("Agrega productos al pedido", "error");
      return;
    }

    let sellerId, sellerName;
    let sellerOpenLoad;

    if (isVendedor) {
      sellerId = user.id;
      sellerName = user.name;
      sellerOpenLoad = openLoad;

      if (!sellerOpenLoad) {
        addToast(
          "No tienes tablero abierto. Pídele a planta que te asigne productos antes de crear pedidos.",
          "error",
        );
        return;
      }
    } else {
      if (!selectedSellerId) {
        addToast("Debes seleccionar un vendedor", "error");
        return;
      }
      const selectedSeller = users.find((s) => s.id === selectedSellerId);
      if (!selectedSeller) {
        addToast("Vendedor no válido", "error");
        return;
      }

      sellerOpenLoad = getOpenLoadBySeller(selectedSeller.id, getTodayKey());
      if (!sellerOpenLoad) {
        addToast(
          `${selectedSeller.name} no tiene tablero abierto. Asígnale productos primero.`,
          "error",
        );
        return;
      }

      sellerId = selectedSeller.id;
      sellerName = selectedSeller.name;
    }

    // Se bloquea al instante para que un segundo clic no haga nada
    submitLock.current = true;
    setSubmitting(true);

    try {
      // 0) ¿Este pedido ya se guardó en un intento anterior?
      //    (por ejemplo, el guardado funcionó pero la respuesta no llegó por la mala señal)
      let alreadySaved = false;
      try {
        const savedSnap = await getDoc(doc(db, "orders", requestIdRef.current));
        alreadySaved = savedSnap.exists();
      } catch (error) {
        console.warn("No se pudo verificar si el pedido ya existía:", error);
      }

      if (alreadySaved) {
        addToast("✅ Este pedido ya estaba guardado. No se duplicó.", "success");
        resetForm();
        return;
      }

      const today = new Date();
      let freshOrders = [];
      try {
        freshOrders = await getOrdersBySellerAndDate(sellerId, today, today);
      } catch (error) {
        console.error("Error releyendo pedidos antes de guardar:", error);
        addToast(
          "❌ Error al verificar disponibilidad. Intenta de nuevo.",
          "error",
        );
        return;
      }

      const freshCommitted = getCommittedFromOrders(sellerId, freshOrders);

      const freshAvailability = {};
      sellerOpenLoad.items.forEach((item) => {
        const assigned = item.assignedQty || 0;
        const returned = item.returnedQty || 0;
        const committed = freshCommitted[item.productId] || 0;
        freshAvailability[item.productId] = assigned - returned - committed;
      });

      for (const item of items) {
        const available = freshAvailability[item.id] || 0;
        const alreadyInCart = items
          .filter((i) => i.id === item.id)
          .reduce((acc, i) => acc + i.qty, 0);

        if (alreadyInCart > available) {
          addToast(
            `Stock insuficiente de ${item.name}. Disponible: ${available} (ya en carrito: ${alreadyInCart})`,
            "error",
          );
          return;
        }
      }

      const total = items.reduce((acc, i) => acc + i.price * i.qty, 0);

      const itemsToSave = items.map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        qty: item.qty,
        isFree: item.isFree || false,
        isSpecialPrice: item.isSpecialPrice || false,
      }));

      // 1) Guardar el pedido con su identificador único
      const created = await addOrder(
        {
          client: client.name,
          clientData: {
            id: client.id,
            name: client.name || "",
            businessName: client.businessName || "",
            phone: client.phone || "",
            address: client.address || "",
            location: client.location || "",
            notes: client.notes || "",
            prepMinutes: client.prepMinutes || 15,
            deliveryMinutes: client.deliveryMinutes || 30,
          },
          clientId: client.id,
          sellerName: sellerName,
          sellerId: sellerId,
          items: itemsToSave,
          total: total,
          status: "preparacion",
        },
        requestIdRef.current,
      );

      // Si NO se pudo guardar: se conserva todo el formulario y el mismo
      // identificador, para que al volver a pulsar Guardar no se duplique.
      if (!created) {
        addToast(
          "No se guardó el pedido. Tus datos siguen aquí: revisa la señal y vuelve a pulsar Guardar.",
          "error",
        );
        return;
      }

      // El pedido ya existía (se guardó en un intento anterior): no se
      // repiten los efectos secundarios (tarjeta de regalo, notificación...)
      if (created.duplicated) {
        addToast("✅ Este pedido ya estaba guardado. No se duplicó.", "success");
        resetForm();
        return;
      }

      // 2) Efectos secundarios (solo cuando el pedido se creó AHORA)
      if (client.id) {
        await updateLastOrderDate(client.id, new Date());

        const paidItems = items.filter((i) => !i.isFree);
        const loyaltyResult = await applyLoyaltyAfterOrder(
          client.id,
          paidItems,
        );

        const freeItems = items.filter((i) => i.isFree);
        if (freeItems.length > 0) {
          const totalFree = freeItems.reduce((acc, i) => acc + i.qty, 0);
          await consumeLoyaltyFree(client.id, totalFree);
        }

        if (loyaltyResult && loyaltyResult.gainedFree > 0) {
          addToast(
            `🎁 ¡${client.name} ganó ${loyaltyResult.gainedFree} producto(s) gratis!`,
            "success",
          );
        }
      }

      if (!isVendedor && sellerId) {
        await sendNotification(
          sellerId,
          "Nuevo pedido asignado",
          `Tienes un nuevo pedido para ${client.name} por $${total.toLocaleString()}`,
          created.id,
        );
      }

      addToast(
        `Pedido #${created.numericId} creado. Vendedor: ${sellerName}. Método de pago se define al cobrar.`,
        "success",
      );

      resetForm();
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  if (isVendedor && !openLoad) {
    return (
      <div className="create-order-page">
        <h1>Crear Pedido</h1>
        <div className="co-card co-no-board-notice">
          <div className="co-no-board-icon">📦</div>
          <h2 className="co-no-board-title">No tienes tablero abierto</h2>
          <p className="co-no-board-text">
            Para crear pedidos necesitas que planta o gerencia te asigne
            productos al tablero. Contacta a tu supervisor.
          </p>
        </div>
      </div>
    );
  }

  const totalFinal = items.reduce((acc, i) => acc + i.price * i.qty, 0);

  return (
    <div className="create-order-page">
      <h1>Crear Pedido</h1>
      <div className="create-order-layout">
        <>
          {!isVendedor && (
            <div className="co-card">
              <h3>
                <Icons.User size={18} /> Asignar a vendedor
              </h3>
              <select
                value={selectedSellerId}
                onChange={(e) => setSelectedSellerId(e.target.value)}
                className="co-input"
                required
                disabled={submitting}
              >
                <option value="">Seleccionar vendedor</option>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="co-card">
            <h3>
              <Icons.Clients size={18} /> Cliente
            </h3>

            {!client.id && !showNewClientForm && (
              <>
                <input
                  placeholder="Buscar cliente por nombre, establecimiento o teléfono..."
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  className="co-input"
                  disabled={submitting}
                />

                {searchingClients && (
                  <p className="co-search-hint">Buscando...</p>
                )}

                {!searchingClients &&
                  hasSearchedClients &&
                  clientResults.length > 0 && (
                    <div className="co-dropdown">
                      {clientResults.map((c) => (
                        <div
                          key={c.id}
                          className="co-dropdown-item"
                          onClick={() => selectClient(c)}
                        >
                          <span>
                            {c.name}
                            {c.businessName ? ` — ${c.businessName}` : ""}
                          </span>
                          <span className="co-dropdown-meta">
                            {c.specialPrices &&
                            Object.keys(c.specialPrices).length > 0
                              ? "💰 "
                              : ""}
                            {c.loyaltyCard?.enabled ? "🎁 " : ""}
                            📞 {c.phone}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                {!searchingClients &&
                  hasSearchedClients &&
                  clientResults.length === 0 && (
                    <div className="co-no-results-box">
                      <p className="co-no-results-text">
                        No se encontró ningún cliente con "{clientSearch}"
                      </p>
                      <button
                        onClick={openNewClientForm}
                        className="co-no-results-btn"
                      >
                        <Icons.Plus size={16} />
                        Crear cliente nuevo
                      </button>
                    </div>
                  )}
              </>
            )}

            {showNewClientForm && (
              <div className="co-newclient-box">
                <h4 className="co-newclient-title">
                  <Icons.Plus size={16} /> Nuevo cliente
                </h4>

                <div className="co-newclient-fields">
                  <input
                    placeholder="Nombre del dueño / contacto *"
                    value={newClient.name}
                    onChange={(e) =>
                      setNewClient({ ...newClient, name: e.target.value })
                    }
                    className="co-input"
                    disabled={savingNewClient}
                  />
                  <input
                    placeholder="Nombre del establecimiento (opcional)"
                    value={newClient.businessName}
                    onChange={(e) =>
                      setNewClient({
                        ...newClient,
                        businessName: e.target.value,
                      })
                    }
                    className="co-input"
                    disabled={savingNewClient}
                  />
                  <input
                    placeholder="Teléfono *"
                    value={newClient.phone}
                    onChange={(e) =>
                      setNewClient({ ...newClient, phone: e.target.value })
                    }
                    className="co-input"
                    type="tel"
                    disabled={savingNewClient}
                  />
                  <input
                    placeholder="Dirección *"
                    value={newClient.address}
                    onChange={(e) =>
                      setNewClient({ ...newClient, address: e.target.value })
                    }
                    className="co-input"
                    disabled={savingNewClient}
                  />
                  <input
                    placeholder="Referencia / Ubicación (opcional)"
                    value={newClient.location}
                    onChange={(e) =>
                      setNewClient({ ...newClient, location: e.target.value })
                    }
                    className="co-input"
                    disabled={savingNewClient}
                  />
                  <textarea
                    placeholder="Notas (opcional)"
                    value={newClient.notes}
                    onChange={(e) =>
                      setNewClient({ ...newClient, notes: e.target.value })
                    }
                    className="co-input"
                    disabled={savingNewClient}
                  />
                </div>

                <p className="co-newclient-help">* Campos obligatorios</p>

                <div className="co-newclient-actions">
                  <button
                    onClick={handleSaveNewClient}
                    disabled={savingNewClient}
                    className="co-newclient-save"
                  >
                    {savingNewClient ? "Guardando..." : "Guardar y usar"}
                  </button>
                  <button
                    onClick={handleCancelNewClient}
                    disabled={savingNewClient}
                    className="co-newclient-cancel"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {client.id && (
              <div className="co-client-box">
                <strong>{client.name}</strong>
                {client.businessName && <div>🏪 {client.businessName}</div>}
                <div>📞 {client.phone}</div>
                {client.address && <div>📍 {client.address}</div>}
                {client.location && <div>🗺️ {client.location}</div>}
                {client.notes && (
                  <div className="co-client-notes">📝 {client.notes}</div>
                )}
                {Object.keys(client.specialPrices || {}).length > 0 && (
                  <div className="co-special-prices-notice">
                    💰 Este cliente tiene precios especiales
                  </div>
                )}
                {client.loyaltyCard?.enabled && (
                  <div className="co-loyalty-notice">
                    🎁 Tarjeta activa: {client.loyaltyCard.count}/
                    {client.loyaltyCard.ruleQuantity} acumulados
                    {client.loyaltyCard.freeAvailable > 0 && (
                      <span className="co-loyalty-free">
                        ¡Tienes {client.loyaltyCard.freeAvailable} gratis
                        disponible(s)!
                      </span>
                    )}
                  </div>
                )}
                <div className="co-client-meta">
                  Prep: {client.prepMinutes || 15} min • Rep:{" "}
                  {client.deliveryMinutes || 30} min
                </div>
                <button
                  onClick={() => {
                    setClient(EMPTY_CLIENT);
                    setClientSearch("");
                  }}
                  className="co-change-client-btn"
                  disabled={submitting}
                >
                  Cambiar cliente
                </button>
              </div>
            )}
          </div>
        </>

        <>
          <div className="co-card">
            <h3>
              <Icons.Package size={18} /> Productos
            </h3>
            <input
              placeholder="Buscar producto..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="co-input"
              disabled={submitting}
            />
            {debouncedProductSearch && !selectedProduct && (
              <div className="co-dropdown">
                {filteredProducts.length === 0 ? (
                  <div className="co-dropdown-item co-dropdown-empty">
                    No hay productos en el tablero
                  </div>
                ) : (
                  filteredProducts.map((p) => {
                    const priceForClient = getPriceForClient(p, client);
                    const isSpecial = priceForClient !== p.price;
                    const isAvailable = (p.boardAvailable || 0) > 0;

                    return (
                      <div
                        key={p.id}
                        className={`co-dropdown-item ${
                          !isAvailable ? "co-dropdown-item-disabled" : ""
                        }`}
                        onClick={() => selectProduct(p)}
                      >
                        <span>
                          {p.name} -{" "}
                          <span
                            className={
                              isSpecial ? "co-price-special" : "co-price-normal"
                            }
                          >
                            ${priceForClient.toLocaleString()}
                            {isSpecial && " (especial)"}
                          </span>
                        </span>
                        <span
                          className={`co-dropdown-meta ${
                            !isAvailable ? "co-meta-disabled" : ""
                          }`}
                        >
                          {isAvailable
                            ? `Tablero: ${p.boardAvailable}`
                            : `Tablero: 0 (${p.boardAssigned} asignados, ${p.boardCommitted} en pedidos)`}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            )}
            {selectedProduct && (
              <div className="co-product-add-row">
                <span className="co-selected-name">
                  {selectedProduct.name}
                </span>
                <input
                  type="number"
                  value={qty}
                  min={1}
                  max={selectedProduct.stock}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="co-input co-qty-input"
                  disabled={submitting}
                />
                <button
                  onClick={addItem}
                  className="co-btn-add"
                  disabled={submitting}
                >
                  Agregar
                </button>
              </div>
            )}

            {client.loyaltyCard?.enabled &&
              client.loyaltyCard.freeAvailable > 0 && (
                <div className="co-loyalty-widget">
                  <div className="co-loyalty-widget-title">
                    🎁 Tarjeta de regalo: {client.loyaltyCard.freeAvailable}{" "}
                    disponible(s)
                  </div>
                  <button
                    onClick={addLoyaltyFree}
                    className="co-loyalty-widget-btn"
                    disabled={submitting}
                  >
                    + Agregar gratis al carrito
                  </button>
                </div>
              )}

            <div className="co-items-list">
              {items.map((item, i) => (
                <div
                  key={i}
                  className={`co-item ${
                    item.isFree
                      ? "co-item-free"
                      : item.isSpecialPrice
                        ? "co-item-special"
                        : "co-item-normal"
                  }`}
                >
                  <span>
                    {item.name} <strong>x{item.qty}</strong>
                    {item.isFree && (
                      <span className="co-item-badge free">🎁 GRATIS</span>
                    )}
                    {item.isSpecialPrice && !item.isFree && (
                      <span className="co-item-badge special">ESPECIAL</span>
                    )}
                  </span>
                  <span className="co-item-price">
                    ${(item.price * item.qty).toLocaleString()}
                  </span>
                  <button
                    onClick={() => removeItem(i)}
                    className="co-btn-remove"
                    disabled={submitting}
                  >
                    ✖
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="co-card co-summary-card co-col-summary">
            <h3>Total: ${totalFinal.toLocaleString()}</h3>
            <p className="co-summary-note">
              💡 El método de pago se define al cobrar el pedido.
            </p>
            {submitting && (
              <p className="co-summary-note">
                ⏳ Guardando el pedido... con señal débil puede tardar. No
                pulses de nuevo.
              </p>
            )}
            <button
              onClick={handleSubmit}
              className="co-btn-submit"
              disabled={submitting}
            >
              {submitting ? "Guardando..." : "Guardar Pedido"}
            </button>
          </div>
        </>
      </div>
    </div>
  );
}