import { useState, useContext, useRef, useEffect } from "react";
import * as XLSX from "xlsx";
import { ClientContext } from "../../context/ClientContext";
import { AuthContext } from "../../context/AuthContext";
import { OrderContext } from "../../context/OrderContext";
import { ProductContext } from "../../context/ProductContext";
import { useToast } from "../../context/ToastContext";
import { useDebounce } from "../../hooks/useDebounce";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import { useSearchParams } from "react-router-dom";
import "./clients.css";

export default function Clients() {
  const { user } = useContext(AuthContext);
  const {
    addClient,
    updateClient,
    deleteClient,
    updateClientPhoto,
    searchClients,
  } = useContext(ClientContext);
  const { orders, registerPayment } = useContext(OrderContext);
  const { products } = useContext(ProductContext);
  const { addToast } = useToast();

  const [form, setForm] = useState({
    id: null,
    name: "",
    businessName: "",
    phone: "",
    address: "",
    location: "",
    notes: "",
    email: "",
    alertDays: "",
    prepMinutes: "15",
    deliveryMinutes: "30",
    photo: null,
    specialPrices: {},
    loyaltyCard: null,
  });
  const [editing, setEditing] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [selectedPhotoName, setSelectedPhotoName] = useState("");
  const fileInputRef = useRef(null);

  const [searchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState(searchParams.get("buscar") || "");
  const debouncedSearch = useDebounce(searchTerm, 350);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [expandedClientId, setExpandedClientId] = useState(null);

  const [payingClient, setPayingClient] = useState(null);
  const [clientPayAmount, setClientPayAmount] = useState("");
  const [clientPayMethod, setClientPayMethod] = useState("efectivo");

  const [showSpecialPrices, setShowSpecialPrices] = useState(false);
  const [newSpecialPrice, setNewSpecialPrice] = useState({
    productId: "",
    price: "",
  });

  const [showLoyaltyConfig, setShowLoyaltyConfig] = useState(false);
  const [newLoyalty, setNewLoyalty] = useState({
    enabled: true,
    productId: "",
    ruleQuantity: 10,
    count: 0,
    freeAvailable: 0,
  });

  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const runSearch = async () => {
      const term = debouncedSearch.trim();
      if (term.length < 2) {
        setResults([]);
        setHasSearched(false);
        setSearching(false);
        return;
      }
      setSearching(true);
      setHasSearched(true);
      const data = await searchClients(term);
      if (!cancelled) {
        setResults(data);
        setSearching(false);
      }
    };

    runSearch();
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, searchClients]);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setSelectedPhotoName(file.name);
    try {
      const compressed = await compressImage(file);
      setSelectedPhoto(compressed);
      setForm((f) => ({ ...f, photo: compressed }));
    } catch (error) {
      reportError({ code: "ERR-IMG-001", message: "No se pudo procesar la imagen", process: "Foto de usuario", error });
    }
  };

  const resetForm = () => {
    setForm({
      id: null,
      name: "",
      businessName: "",
      phone: "",
      address: "",
      location: "",
      notes: "",
      email: "",
      alertDays: "",
      prepMinutes: "15",
      deliveryMinutes: "30",
      photo: null,
      specialPrices: {},
      loyaltyCard: null,
    });
    setSelectedPhoto(null);
    setSelectedPhotoName("");
    setEditing(false);
    setShowSpecialPrices(false);
    setShowLoyaltyConfig(false);
    setNewSpecialPrice({ productId: "", price: "" });
    setNewLoyalty({
      enabled: true,
      productId: "",
      ruleQuantity: 10,
      count: 0,
      freeAvailable: 0,
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleAddSpecialPrice = () => {
    if (!newSpecialPrice.productId) {
      addToast("Selecciona un producto", "error");
      return;
    }
    if (!newSpecialPrice.price || Number(newSpecialPrice.price) <= 0) {
      addToast("Ingresa un precio válido", "error");
      return;
    }

    setForm({
      ...form,
      specialPrices: {
        ...form.specialPrices,
        [newSpecialPrice.productId]: Number(newSpecialPrice.price),
      },
    });

    setNewSpecialPrice({ productId: "", price: "" });
  };

  const handleRemoveSpecialPrice = (productId) => {
    const copy = { ...form.specialPrices };
    delete copy[productId];
    setForm({ ...form, specialPrices: copy });
  };

  const handleSaveLoyalty = () => {
    if (!newLoyalty.productId) {
      addToast("Selecciona el producto de la tarjeta", "error");
      return;
    }
    if (!newLoyalty.ruleQuantity || Number(newLoyalty.ruleQuantity) <= 0) {
      addToast("La cantidad de la regla debe ser mayor a 0", "error");
      return;
    }

    setForm({
      ...form,
      loyaltyCard: {
        enabled: true,
        productId: newLoyalty.productId,
        ruleQuantity: Number(newLoyalty.ruleQuantity),
        count: Number(newLoyalty.count) || 0,
        freeAvailable: Number(newLoyalty.freeAvailable) || 0,
        lastUpdated: new Date(),
      },
    });

    setShowLoyaltyConfig(false);
    addToast("✅ Tarjeta configurada", "success");
  };

  const handleRemoveLoyalty = () => {
    setForm({ ...form, loyaltyCard: null });
    setNewLoyalty({
      enabled: true,
      productId: "",
      ruleQuantity: 10,
      count: 0,
      freeAvailable: 0,
    });
    addToast("Tarjeta eliminada", "success");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name || !form.phone) {
      addToast("Nombre y teléfono son requeridos", "error");
      return;
    }
    let success;
    if (editing) {
      success = await updateClient(form);
      if (success && selectedPhoto && form.id)
        await updateClientPhoto(form.id, selectedPhoto);
    } else {
      success = await addClient(form);
    }
    if (success) {
      resetForm();
      addToast(editing ? "Cliente actualizado" : "Cliente creado", "success");
    }
  };

  const handleEdit = (client) => {
    setForm({
      id: client.id,
      name: client.name,
      businessName: client.businessName || "",
      phone: client.phone,
      address: client.address || "",
      location: client.location || "",
      notes: client.notes || "",
      email: client.email || "",
      alertDays: client.alertDays || "",
      prepMinutes: client.prepMinutes || "15",
      deliveryMinutes: client.deliveryMinutes || "30",
      photo: client.photo || null,
      specialPrices: client.specialPrices || {},
      loyaltyCard: client.loyaltyCard || null,
    });
    setSelectedPhoto(client.photo || null);
    setEditing(true);
    setExpandedClientId(null);
    setNewLoyalty(
      client.loyaltyCard
        ? {
          enabled: true,
          productId: client.loyaltyCard.productId || "",
          ruleQuantity: client.loyaltyCard.ruleQuantity || 10,
          count: client.loyaltyCard.count || 0,
          freeAvailable: client.loyaltyCard.freeAvailable || 0,
        }
        : {
          enabled: true,
          productId: "",
          ruleQuantity: 10,
          count: 0,
          freeAvailable: 0,
        },
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDelete = async (id) => {
    const ok = await deleteClient(id);
    if (ok) {
      addToast("Cliente eliminado", "success");
      setResults((prev) => prev.filter((c) => c.id !== id));
    }
  };

  const getInactiveStatus = (client) => {
    if (!client.alertDays || client.alertDays <= 0) return null;
    if (!client.lastOrderDate) return null;
    let lastDate;
    if (client.lastOrderDate?.toDate) {
      lastDate = client.lastOrderDate.toDate();
    } else {
      lastDate = new Date(client.lastOrderDate);
    }
    const today = new Date();
    const daysDiff = Math.floor((today - lastDate) / (1000 * 60 * 60 * 24));
    if (daysDiff >= client.alertDays) return { daysDiff, isInactive: true };
    return { daysDiff, isInactive: false };
  };

  const getClientDebt = (clientId) => {
    const clientOrders = orders.filter(
      (o) =>
        (o.clientId === clientId || o.clientData?.id === clientId) &&
        (o.paymentStatus === "credito" || o.paymentStatus === "pendiente"),
    );
    return clientOrders.reduce(
      (sum, o) => sum + ((o.total || 0) - (o.totalPaid || 0)),
      0,
    );
  };

  const handleClientPayment = async () => {
    if (!clientPayAmount || clientPayAmount <= 0) {
      addToast("Ingresa un monto válido", "error");
      return;
    }

    const unpaidOrders = orders
      .filter(
        (o) =>
          (o.clientId === payingClient.id ||
            o.clientData?.id === payingClient.id) &&
          (o.paymentStatus === "credito" || o.paymentStatus === "pendiente"),
      )
      .sort((a, b) => {
        let dA = a.createdAt?.toDate
          ? a.createdAt.toDate()
          : new Date(a.createdAt);
        let dB = b.createdAt?.toDate
          ? b.createdAt.toDate()
          : new Date(b.createdAt);
        return dA - dB;
      });

    if (unpaidOrders.length === 0) {
      addToast("Este cliente no tiene deudas", "error");
      return;
    }

    const oldestOrder = unpaidOrders[0];
    const remainingDebt =
      (oldestOrder.total || 0) - (oldestOrder.totalPaid || 0);

    if (Number(clientPayAmount) > remainingDebt) {
      addToast(
        `El monto supera la deuda del pedido #${oldestOrder.numericId || oldestOrder.id.slice(-6)} ($${remainingDebt.toLocaleString()})`,
        "error",
      );
      return;
    }

    const success = await registerPayment(
      oldestOrder.id,
      Number(clientPayAmount),
      clientPayMethod,
      null,
      "Abono rápido desde módulo clientes",
      user,
    );
    if (success) {
      addToast(
        `Abono de $${Number(clientPayAmount).toLocaleString()} registrado`,
        "success",
      );
      setPayingClient(null);
      setClientPayAmount("");
      setClientPayMethod("efectivo");
    }
  };

  const handleExportExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const allClients = await searchClients("");
      const clientsToExport = allClients.length > 0 ? allClients : results;

      if (clientsToExport.length === 0) {
        addToast("No hay clientes para exportar", "error");
        return;
      }

      const dataForExcel = clientsToExport.map((c) => {
        const specialPricesText = Object.entries(c.specialPrices || {})
          .map(([prodId, price]) => {
            const prod = products.find((p) => p.id === prodId);
            return `${prod?.name || prodId}: $${price}`;
          })
          .join(" | ");

        return {
          "Nombre": c.name || "",
          "Establecimiento": c.businessName || "",
          "Teléfono": c.phone || "",
          "Dirección": c.address || "",
          "Ubicación": c.location || "",
          "Correo": c.email || "",
          "Notas": c.notes || "",
          "Precios Especiales": specialPricesText,
          "Días Alerta": c.alertDays || 0,
          "Tiempo Prep (min)": c.prepMinutes || 15,
          "Tiempo Reparto (min)": c.deliveryMinutes || 30,
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(dataForExcel);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Clientes");

      const wscols = [
        { wch: 25 }, { wch: 25 }, { wch: 15 }, { wch: 30 }, { wch: 20 },
        { wch: 25 }, { wch: 30 }, { wch: 35 }, { wch: 12 }, { wch: 15 }, { wch: 15 }
      ];
      worksheet["!cols"] = wscols;

      XLSX.writeFile(workbook, `Clientes_${new Date().toISOString().slice(0, 10)}.xlsx`);
      addToast("✅ Excel exportado correctamente", "success");
    } catch (error) {
      console.error("Error exportando:", error);
      addToast("❌ Error al exportar a Excel", "error");
    } finally {
      setExporting(false);
    }
  };

  if (user?.role !== "gerencia" && user?.role !== "planta") {
    return (
      <div className="clients-page">
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  const paymentMethods = [
    { value: "efectivo", label: "Efectivo" },
    { value: "nequi", label: "Nequi" },
    { value: "llave", label: "Llave" },
    { value: "transferencia", label: "Transferencia" },
  ];

  const toggleExpand = (clientId) => {
    setExpandedClientId(expandedClientId === clientId ? null : clientId);
  };

  const getProductName = (productId) => {
    const p = products.find((x) => x.id === productId);
    return p ? p.name : "Producto eliminado";
  };

  return (
    <div className="clients-page">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "24px", flexWrap: "wrap", gap: "12px" }}>
        <h1 style={{ margin: 0, fontSize: "clamp(24px, 4vw, 32px)", fontWeight: 800 }}>Clientes</h1>
        <button
          onClick={handleExportExcel}
          disabled={exporting}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "12px 24px",
            background: "#16a34a",
            color: "#fff",
            border: "none",
            borderRadius: "12px",
            fontWeight: 700,
            fontSize: "14px",
            cursor: exporting ? "not-allowed" : "pointer",
            opacity: exporting ? 0.6 : 1,
            boxShadow: "0 4px 10px rgba(22, 163, 74, 0.2)"
          }}
        >
          <Icons.Upload size={18} />
          {exporting ? "Exportando..." : "Exportar a Excel"}
        </button>
      </div>

      <div className="clients-form-card">
        <h3>{editing ? "Editar cliente" : "Nuevo cliente"}</h3>
        <form onSubmit={handleSubmit} className="clients-form">
          <input
            name="name"
            placeholder="Nombre del dueño / contacto *"
            value={form.name}
            onChange={handleChange}
            className="clients-input"
          />
          <input
            name="businessName"
            placeholder="Nombre del establecimiento (opcional)"
            value={form.businessName}
            onChange={handleChange}
            className="clients-input"
          />
          <input
            name="phone"
            placeholder="Teléfono *"
            value={form.phone}
            onChange={handleChange}
            className="clients-input"
          />
          <input
            name="address"
            placeholder="Dirección"
            value={form.address}
            onChange={handleChange}
            className="clients-input"
          />
          <input
            name="location"
            placeholder="Referencia / Ubicación"
            value={form.location}
            onChange={handleChange}
            className="clients-input"
          />
          <textarea
            name="notes"
            placeholder="Notas (horario de entrega, indicaciones...)"
            value={form.notes}
            onChange={handleChange}
            className="clients-input"
          />
          <input
            name="email"
            type="email"
            placeholder="Correo electrónico"
            value={form.email}
            onChange={handleChange}
            className="clients-input"
          />
          <div className="clients-row">
            <div className="clients-small-group">
              <input
                name="alertDays"
                type="number"
                placeholder="Días para alerta"
                value={form.alertDays}
                onChange={handleChange}
                className="clients-input"
                min="0"
              />
              <span className="clients-help-text">
                Alerta si no pide en X días
              </span>
            </div>
            <div className="clients-small-group">
              <input
                name="prepMinutes"
                type="number"
                placeholder="Minutos preparación"
                value={form.prepMinutes}
                onChange={handleChange}
                className="clients-input"
                min="1"
                max="180"
              />
              <span className="clients-help-text">Tiempo de preparación</span>
            </div>
            <div className="clients-small-group">
              <input
                name="deliveryMinutes"
                type="number"
                placeholder="Minutos reparto"
                value={form.deliveryMinutes}
                onChange={handleChange}
                className="clients-input"
                min="1"
                max="240"
              />
              <span className="clients-help-text">Tiempo de reparto</span>
            </div>
          </div>

          <div className="clients-special-box prices">
            <div className="clients-special-header">
              <div>
                <strong className="clients-special-title">
                  💰 Precios especiales
                </strong>
                <p className="clients-special-desc">
                  Define precios personalizados para este cliente. Se aplican
                  automáticamente al crear pedidos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSpecialPrices(!showSpecialPrices)}
                className="clients-special-toggle"
              >
                {showSpecialPrices ? "Cerrar" : "Configurar"}
              </button>
            </div>

            {showSpecialPrices && (
              <div className="clients-special-body">
                {Object.entries(form.specialPrices || {}).length > 0 && (
                  <div className="clients-special-list">
                    {Object.entries(form.specialPrices).map(
                      ([productId, price]) => (
                        <div key={productId} className="clients-special-item">
                          <span className="clients-special-item-name">
                            <strong>{getProductName(productId)}</strong>
                          </span>
                          <span className="clients-special-item-price">
                            ${Number(price).toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSpecialPrice(productId)}
                            className="clients-special-remove"
                          >
                            ✖
                          </button>
                        </div>
                      ),
                    )}
                  </div>
                )}

                <div className="clients-special-form">
                  <select
                    value={newSpecialPrice.productId}
                    onChange={(e) =>
                      setNewSpecialPrice({
                        ...newSpecialPrice,
                        productId: e.target.value,
                      })
                    }
                    className="clients-input"
                  >
                    <option value="">Producto...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="Precio especial"
                    value={newSpecialPrice.price}
                    onChange={(e) =>
                      setNewSpecialPrice({
                        ...newSpecialPrice,
                        price: e.target.value,
                      })
                    }
                    className="clients-input"
                    min="1"
                  />
                  <button type="button" onClick={handleAddSpecialPrice}>
                    + Agregar
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="clients-special-box loyalty">
            <div className="clients-special-header">
              <div>
                <strong className="clients-special-title">
                  🎁 Tarjeta de regalo
                </strong>
                <p className="clients-special-desc">
                  Ej: cada 10 comprados, 1 gratis. Se acumula automáticamente.
                </p>
              </div>
              {!form.loyaltyCard && (
                <button
                  type="button"
                  onClick={() => setShowLoyaltyConfig(!showLoyaltyConfig)}
                  className="clients-special-toggle"
                >
                  {showLoyaltyConfig ? "Cerrar" : "Configurar"}
                </button>
              )}
            </div>

            {form.loyaltyCard && (
              <div className="clients-loyalty-card-box">
                <div className="clients-loyalty-card-info">
                  <div>
                    <strong>Producto:</strong>{" "}
                    {getProductName(form.loyaltyCard.productId)}
                  </div>
                  <div>
                    <strong>Regla:</strong> Cada {form.loyaltyCard.ruleQuantity}{" "}
                    → 1 gratis
                  </div>
                  <div>
                    <strong>Progreso:</strong> {form.loyaltyCard.count}/
                    {form.loyaltyCard.ruleQuantity} acumulados
                  </div>
                  {form.loyaltyCard.freeAvailable > 0 && (
                    <div className="clients-loyalty-card-free">
                      🎁 {form.loyaltyCard.freeAvailable} gratis disponible(s)
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleRemoveLoyalty}
                  className="clients-loyalty-remove"
                >
                  Eliminar tarjeta
                </button>
              </div>
            )}

            {showLoyaltyConfig && !form.loyaltyCard && (
              <div className="clients-loyalty-config">
                <select
                  value={newLoyalty.productId}
                  onChange={(e) =>
                    setNewLoyalty({
                      ...newLoyalty,
                      productId: e.target.value,
                    })
                  }
                  className="clients-input"
                >
                  <option value="">Producto de la tarjeta...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <div className="clients-loyalty-grid">
                  <div className="clients-loyalty-field">
                    <label>Cada N comprados</label>
                    <input
                      type="number"
                      value={newLoyalty.ruleQuantity}
                      onChange={(e) =>
                        setNewLoyalty({
                          ...newLoyalty,
                          ruleQuantity: Number(e.target.value),
                        })
                      }
                      className="clients-input"
                      min="1"
                    />
                  </div>
                  <div className="clients-loyalty-field">
                    <label>Contador actual</label>
                    <input
                      type="number"
                      value={newLoyalty.count}
                      onChange={(e) =>
                        setNewLoyalty({
                          ...newLoyalty,
                          count: Number(e.target.value),
                        })
                      }
                      className="clients-input"
                      min="0"
                    />
                  </div>
                  <div className="clients-loyalty-field">
                    <label>Gratis disponibles</label>
                    <input
                      type="number"
                      value={newLoyalty.freeAvailable}
                      onChange={(e) =>
                        setNewLoyalty({
                          ...newLoyalty,
                          freeAvailable: Number(e.target.value),
                        })
                      }
                      className="clients-input"
                      min="0"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveLoyalty}
                  className="clients-loyalty-save"
                >
                  Guardar tarjeta
                </button>
              </div>
            )}
          </div>

          <div className="clients-photo-container">
            <label className="clients-photo-label">
              <Icons.Image size={18} /> Foto de la casa / fachada
            </label>
            <div className="clients-file-wrapper">
              <label className="clients-file-label">
                <Icons.Upload size={16} />
                Seleccionar archivo
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  ref={fileInputRef}
                  className="clients-file-hidden"
                />
              </label>
              {selectedPhotoName && (
                <span className="clients-file-name">{selectedPhotoName}</span>
              )}
            </div>
            {(selectedPhoto || form.photo) && (
              <div className="clients-preview">
                <img
                  src={selectedPhoto || form.photo}
                  alt="Preview"
                  className="clients-preview-image"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPhoto(null);
                    setSelectedPhotoName("");
                    setForm({ ...form, photo: null });
                  }}
                  className="clients-remove-btn"
                >
                  <Icons.X size={14} />
                  Eliminar
                </button>
              </div>
            )}
          </div>

          <div className="clients-btn-group">
            <button type="submit" className="clients-btn-primary">
              {editing ? "Actualizar" : "Crear"}
            </button>
            {editing && (
              <button
                type="button"
                onClick={resetForm}
                className="clients-btn-secondary"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="clients-list-header">
        <h3 className="clients-subtitle">Buscar clientes</h3>
        {hasSearched && (
          <span className="clients-count">{results.length} resultado(s)</span>
        )}
      </div>

      <div className="clients-search-container">
        <div className="clients-search-box">
          <Icons.Search size={18} />
          <input
            type="text"
            placeholder="Buscar por nombre, establecimiento..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="clients-search-input"
            autoFocus
          />
          {searchTerm && (
            <button
              className="clients-search-clear"
              onClick={() => setSearchTerm("")}
            >
              <Icons.X size={16} />
            </button>
          )}
        </div>
        {searching && (
          <p className="clients-search-hint">Buscando en la base de datos...</p>
        )}
      </div>

      {!hasSearched && (
        <EmptyState
          icon={<Icons.Search size={32} />}
          title="Escribe para buscar"
          description="Ingresa al menos 2 letras del nombre del cliente o del establecimiento."
        />
      )}

      {hasSearched && !searching && results.length === 0 && (
        <EmptyState
          icon={<Icons.Clients size={32} />}
          title="Sin resultados"
          description="No se encontraron clientes con ese término. Intenta con otra palabra o crea un nuevo cliente arriba."
        />
      )}

      <div className="clients-grid">
        {results.map((client) => {
          const isExpanded = expandedClientId === client.id;
          const inactiveStatus = getInactiveStatus(client);
          const clientDebt = getClientDebt(client.id);

          return (
            <ClientCard
              key={client.id}
              client={client}
              isExpanded={isExpanded}
              inactiveStatus={inactiveStatus}
              clientDebt={clientDebt}
              onToggleExpand={toggleExpand}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onPay={() => {
                setPayingClient(client);
                setClientPayAmount("");
              }}
              getProductName={getProductName}
            />
          );
        })}
      </div>

      {payingClient && (
        <div className="modal-overlay" onClick={() => setPayingClient(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">
              <Icons.Money size={20} /> Abono a cuenta
            </h3>
            <p className="clients-payment-name">
              <strong>{payingClient.name}</strong>
            </p>
            {payingClient.businessName && (
              <p className="clients-payment-business">
                🏪 {payingClient.businessName}
              </p>
            )}
            <p className="clients-payment-debt">
              Deuda total: ${getClientDebt(payingClient.id).toLocaleString()}
            </p>

            <div className="clients-small-group">
              <label className="clients-help-text">Monto a abonar</label>
              <input
                type="number"
                value={clientPayAmount}
                onChange={(e) => setClientPayAmount(e.target.value)}
                placeholder="Ej: 50000"
                className="clients-input"
              />
            </div>

            <div className="clients-small-group">
              <label className="clients-help-text">Método de pago</label>
              <select
                value={clientPayMethod}
                onChange={(e) => setClientPayMethod(e.target.value)}
                className="clients-input"
              >
                {paymentMethods.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="modal-buttons">
              <button onClick={handleClientPayment} className="btn-save">
                Registrar Abono
              </button>
              <button
                onClick={() => setPayingClient(null)}
                className="btn-cancel"
              >
                Cancelar
              </button>
            </div>
            <p className="clients-payment-hint">
              * Se abonará al pedido más antiguo pendiente de este cliente.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function ClientCard({
  client,
  isExpanded,
  inactiveStatus,
  clientDebt,
  onToggleExpand,
  onEdit,
  onDelete,
  onPay,
  getProductName,
}) {
  const specialPricesCount = Object.keys(client.specialPrices || {}).length;
  const loyalty = client.loyaltyCard;

  return (
    <div
      className={`client-card-elevated ${isExpanded ? "expanded" : ""} ${inactiveStatus?.isInactive ? "inactive" : ""}`}
      onClick={() => onToggleExpand(client.id)}
    >
      <div className="client-compact-view">
        <div className="client-compact-info">
          {client.photo && (
            <img
              src={client.photo}
              alt={client.name}
              className="client-compact-avatar"
            />
          )}
          <div className="client-compact-name">
            <div className="client-compact-name-stack">
              <strong>{client.name}</strong>
              {client.businessName && (
                <span className="client-business-name">
                  🏪 {client.businessName}
                </span>
              )}
            </div>
            {specialPricesCount > 0 && (
              <span className="client-badge clients-badge-blue">
                💰 {specialPricesCount} especial(es)
              </span>
            )}
            {loyalty && loyalty.enabled && (
              <span
                className={`client-badge clients-badge-loyalty ${loyalty.freeAvailable > 0 ? "has-free" : ""}`}
              >
                🎁{" "}
                {loyalty.freeAvailable > 0
                  ? `${loyalty.freeAvailable} gratis`
                  : `${loyalty.count}/${loyalty.ruleQuantity}`}
              </span>
            )}
            {inactiveStatus?.isInactive && (
              <span className="client-badge">
                {inactiveStatus.daysDiff}d sin pedir
              </span>
            )}
            {clientDebt > 0 && (
              <span className="client-badge debt-badge">
                Debe: ${clientDebt.toLocaleString()}
              </span>
            )}
          </div>
        </div>
        <div className="client-compact-actions">
          <button
            className="client-btn-edit"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(client);
            }}
          >
            <Icons.Edit size={16} />
          </button>
          <button
            className="client-btn-delete"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(client.id);
            }}
          >
            <Icons.Trash size={16} />
          </button>
          {clientDebt > 0 && (
            <button
              className="client-btn-pay"
              onClick={(e) => {
                e.stopPropagation();
                onPay();
              }}
            >
              <Icons.Money size={16} />
            </button>
          )}
          <span className="client-expand-icon">
            {isExpanded ? <Icons.Cancel size={16} /> : <Icons.Plus size={16} />}
          </span>
        </div>
      </div>

      {isExpanded && (
        <div
          className="client-expanded-view"
          onClick={(e) => e.stopPropagation()}
        >
          {client.photo && (
            <div className="client-expanded-photo">
              <img
                src={client.photo}
                alt={client.name}
                className="client-expanded-image"
              />
            </div>
          )}

          <div className="client-expanded-details">
            {client.businessName && (
              <div className="client-expanded-row">
                <span>
                  <strong>🏪 Establecimiento:</strong> {client.businessName}
                </span>
              </div>
            )}
            <div className="client-expanded-row">
              <span>
                <strong>Teléfono:</strong> {client.phone}
              </span>
              {client.email && (
                <span>
                  <strong>Email:</strong> {client.email}
                </span>
              )}
            </div>
            {client.address && (
              <div className="client-expanded-row">
                <span>
                  <strong>Dirección:</strong> {client.address}
                </span>
              </div>
            )}
            {client.location && (
              <div className="client-expanded-row">
                <span>
                  <strong>Ubicación:</strong> {client.location}
                </span>
              </div>
            )}
            <div className="client-expanded-row">
              <span>
                <strong>Prep:</strong> {client.prepMinutes || 15} min
              </span>
              <span>
                <strong>Reparto:</strong> {client.deliveryMinutes || 30} min
              </span>
              {client.alertDays > 0 && (
                <span>
                  <strong>Alerta:</strong> cada {client.alertDays} días
                </span>
              )}
            </div>

            {specialPricesCount > 0 && (
              <div className="client-expanded-section prices">
                <strong className="client-expanded-section-title">
                  💰 Precios especiales
                </strong>
                <div className="client-expanded-section-body prices">
                  {Object.entries(client.specialPrices).map(
                    ([productId, price]) => (
                      <div
                        key={productId}
                        className="client-expanded-section-row"
                      >
                        <span>{getProductName(productId)}</span>
                        <strong>${Number(price).toLocaleString()}</strong>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}

            {loyalty && loyalty.enabled && (
              <div className="client-expanded-section loyalty">
                <strong className="client-expanded-section-title">
                  🎁 Tarjeta de regalo
                </strong>
                <div className="client-expanded-section-body">
                  <div>Producto: {getProductName(loyalty.productId)}</div>
                  <div>
                    Regla: cada {loyalty.ruleQuantity} → 1 gratis
                  </div>
                  <div>
                    Progreso: {loyalty.count}/{loyalty.ruleQuantity}
                  </div>
                  {loyalty.freeAvailable > 0 && (
                    <div className="client-expanded-section-free">
                      🎁 {loyalty.freeAvailable} disponible(s)
                    </div>
                  )}
                </div>
              </div>
            )}

            {client.notes && (
              <div className="client-expanded-row client-expanded-notes">
                <span>
                  <strong>Notas:</strong> {client.notes}
                </span>
              </div>
            )}
            {client.lastOrderDate && (
              <div className="client-expanded-row client-expanded-last-order">
                <span>
                  <strong>Último pedido:</strong>{" "}
                  {client.lastOrderDate?.toDate
                    ? client.lastOrderDate.toDate().toLocaleDateString()
                    : new Date(client.lastOrderDate).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}