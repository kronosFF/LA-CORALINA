import { useState, useContext, useEffect, useRef, useMemo } from "react";
import { ProductContext } from "../../context/ProductContext";
import { AuthContext } from "../../context/AuthContext";
import { EmptyBottleContext } from "../../context/EmptyBottleContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import { useSearchParams } from "react-router-dom";
import "./Stock.css";

export default function Stock() {
  const { user } = useContext(AuthContext);
  const {
    products,
    addStock,
    reduceStock,
    getStockMovements,
    movementTypes,
    recalculateStockFromMovements,
  } = useContext(ProductContext);
  const {
    addEmptyBottleReport,
    getEmptyBottleRecords,
    getAllDebts,
    bottleLoads,
    emptyBottleRecords,
    refreshBottleLoads,
    loadingBottleLoads,
  } = useContext(EmptyBottleContext);
  const { users } = useContext(AuthContext);
  const { addToast } = useToast();

  const [movements, setMovements] = useState([]);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [bottleHistory, setBottleHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const [productBusy, setProductBusy] = useState(false);
  const [bottleBusy, setBottleBusy] = useState(false);
  const productLock = useRef(false);
  const bottleLock = useRef(false);
  const recalcLock = useRef(false);

  const [movementPage, setMovementPage] = useState(1);
  const MOVEMENTS_PER_PAGE = 9;

  const [bottlePage, setBottlePage] = useState(1);
  const BOTTLE_PER_PAGE = 9;

  const [selectedProduct, setSelectedProduct] = useState("");
  const [quantity, setQuantity] = useState("");
  const [comment, setComment] = useState("");
  const [movementType, setMovementType] = useState("ENTRADA_PRODUCCION");
  const [activeTab, setActiveTab] = useState("entrada");
  const [searchParams] = useSearchParams();
  const [filterProduct, setFilterProduct] = useState(
    searchParams.get("producto") || "",
  );
  const [filterType, setFilterType] = useState("");
  const [selectedSeller, setSelectedSeller] = useState("");
  const [reportedQuantity, setReportedQuantity] = useState("");
  const [bottleComment, setBottleComment] = useState("");
  const [bottleDate, setBottleDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [showBottleHistory, setShowBottleHistory] = useState(false);

  const sellers = users.filter((u) => u.role === "vendedor");
  const entradaTypes = [
    "ENTRADA_PRODUCCION",
    "ENTRADA_COMPRA",
    "ENTRADA_AJUSTE",
  ];
  const salidaTypes = ["SALIDA_DETERIORO", "SALIDA_AJUSTE"];

  // Deudas de vacíos: se recalculan solas cuando cambian las cargas del
  // tablero o los reportes de vacíos
  const debts = useMemo(
    () => getAllDebts(users),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [users, bottleLoads, emptyBottleRecords],
  );

  useEffect(() => {
    loadMovements();
    loadBottleHistory();
    refreshBottleLoads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setMovementPage(1);
    loadMovements();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterProduct, filterType]);
  useEffect(() => {
    if (showBottleHistory) {
      setBottlePage(1);
      loadBottleHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBottleHistory]);

  const loadMovements = async () => {
    setLoadingMovements(true);
    const filters = {};
    if (filterProduct) filters.productId = filterProduct;
    if (filterType) filters.movementType = filterType;
    const data = await getStockMovements(filters);
    setMovements(data);
    setLoadingMovements(false);
  };

  const loadBottleHistory = async () => {
    setLoadingHistory(true);
    try {
      const history = await getEmptyBottleRecords();
      setBottleHistory(history);
    } catch (error) {
      console.error("Error cargando historial:", error);
    }
    setLoadingHistory(false);
  };

  const handleTabChange = (tab) => {
    if (productBusy) return;
    setActiveTab(tab);
    setMovementType(
      tab === "entrada" ? "ENTRADA_PRODUCCION" : "SALIDA_DETERIORO",
    );
  };

  const handleProductSubmit = async (e) => {
    e.preventDefault();
    if (productLock.current) return;

    if (!selectedProduct) {
      addToast("Selecciona un producto", "error");
      return;
    }
    if (!quantity || quantity <= 0) {
      addToast("Ingresa una cantidad válida", "error");
      return;
    }
    if (!comment || !comment.trim()) {
      addToast("El comentario es obligatorio", "error");
      return;
    }

    productLock.current = true;
    setProductBusy(true);

    try {
      let success = false;
      if (activeTab === "entrada")
        success = await addStock(
          selectedProduct,
          Number(quantity),
          movementType,
          comment,
          user,
        );
      else
        success = await reduceStock(
          selectedProduct,
          Number(quantity),
          movementType,
          comment,
          user,
        );

      if (success) {
        setQuantity("");
        setComment("");
        setMovementPage(1);
        await loadMovements();
      }
    } finally {
      productLock.current = false;
      setProductBusy(false);
    }
  };

  const handleBottleSubmit = async (e) => {
    e.preventDefault();
    if (bottleLock.current) return;

    if (!selectedSeller) {
      addToast("Selecciona un vendedor", "error");
      return;
    }
    if (!reportedQuantity || reportedQuantity <= 0) {
      addToast("Ingresa una cantidad válida", "error");
      return;
    }

    const seller = sellers.find((s) => s.id === selectedSeller);
    if (!seller) {
      addToast("Vendedor no encontrado", "error");
      return;
    }

    // Aviso si el vendedor entrega más vacíos de los que debe
    const sellerDebt = debts.find((d) => d.sellerId === seller.id);
    const currentDebt = sellerDebt?.debt || 0;
    if (Number(reportedQuantity) > currentDebt) {
      const okContinue = window.confirm(
        `${seller.name} debe ${currentDebt} vacío(s) y estás registrando ${reportedQuantity}.\n\nQuedará un saldo a favor de ${Number(reportedQuantity) - currentDebt}.\n\n¿Continuar?`,
      );
      if (!okContinue) return;
    }

    bottleLock.current = true;
    setBottleBusy(true);

    try {
      const success = await addEmptyBottleReport(
        seller.id,
        seller.name,
        Number(reportedQuantity),
        new Date(bottleDate),
        bottleComment,
      );
      if (success) {
        setReportedQuantity("");
        setBottleComment("");
        setBottlePage(1);
        await loadBottleHistory();
        await refreshBottleLoads();
      }
    } finally {
      bottleLock.current = false;
      setBottleBusy(false);
    }
  };

  // ==========================================
  // DIAGNÓSTICO / RECÁLCULO (primero muestra, luego aplica)
  // ==========================================
  const handleRecalculate = async () => {
    if (recalcLock.current) return;

    recalcLock.current = true;
    setRecalculating(true);
    addToast("Analizando inventario...", "info");

    try {
      // 1) Solo análisis: NO modifica nada
      const preview = await recalculateStockFromMovements(user, {
        dryRun: true,
      });

      if (preview.error) {
        addToast("❌ Error al analizar el inventario", "error");
        return;
      }

      const legacyText =
        preview.legacy && preview.legacy.length > 0
          ? "\n\n⚠️ Movimientos por EDICIÓN DE PEDIDOS (no son movimiento físico real), neto por producto:\n" +
          preview.legacy
            .map((l) => `${l.name}: ${l.net > 0 ? "+" : ""}${l.net} uds`)
            .join("\n") +
          "\n\nSi tu conteo físico no coincide, compara contra estos valores."
          : "";

      if (preview.diffs.length === 0) {
        addToast(
          "✅ El stock coincide con el historial de movimientos",
          "success",
        );
        if (legacyText) {
          alert(
            "El stock coincide con el historial, pero ojo:" + legacyText,
          );
        }
        return;
      }

      // 2) Mostrar qué cambiaría y pedir confirmación
      const detalles = preview.diffs
        .map(
          (d) =>
            `${d.name}: ${d.antes} → ${d.despues} uds (${d.diferencia > 0 ? "+" : ""}${d.diferencia})`,
        )
        .join("\n");

      const ok = window.confirm(
        "El stock guardado NO coincide con la suma del historial de movimientos:\n\n" +
        detalles +
        legacyText +
        "\n\n¿Aplicar estos ajustes?\n(Si tu stock inicial se cargó sin movimiento, NO apliques; ajusta con conteo físico.)",
      );
      if (!ok) return;

      // 3) Aplicar
      const result = await recalculateStockFromMovements(user);

      if (result.error) {
        addToast("❌ Error al recalcular", "error");
        return;
      }

      addToast(
        `✅ ${result.ajustados} producto(s) ajustado(s) de ${result.total}`,
        "success",
      );
      await loadMovements();
    } finally {
      recalcLock.current = false;
      setRecalculating(false);
    }
  };

  const getMovementLabel = (mov) => {
    if (mov.movementType === "SALIDA_DETERIORO") return "Deterioro";
    if (mov.movementType === "SALIDA_VENTA") return "Venta (edición)";
    if (mov.movementType === "SALIDA_AJUSTE") return "Ajuste";
    if (mov.movementType === "SALIDA_TABLERO") return "Asignado a tablero";
    if (mov.movementType === "ENTRADA_PRODUCCION") return "Producción";
    if (mov.movementType === "ENTRADA_COMPRA") return "Compra";
    if (mov.movementType === "ENTRADA_AJUSTE") return "Ajuste (conteo)";
    if (mov.movementType === "ENTRADA_DEVOLUCION") return "Devolución";
    if (mov.movementType === "ENTRADA_DEVOLUCION_TABLERO")
      return "Devolución tablero";
    return mov.movementType || (mov.type === "entrada" ? "Entrada" : "Salida");
  };

  const esSalida = (mov) => {
    return (
      mov.type === "salida" ||
      mov.movementType === "SALIDA_DETERIORO" ||
      mov.movementType === "SALIDA_VENTA" ||
      mov.movementType === "SALIDA_AJUSTE" ||
      mov.movementType === "SALIDA_TABLERO"
    );
  };

  const displayedMovements = movements.slice(
    0,
    movementPage * MOVEMENTS_PER_PAGE,
  );
  const hasMoreMovements = movements.length > movementPage * MOVEMENTS_PER_PAGE;

  const displayedBottles = bottleHistory.slice(0, bottlePage * BOTTLE_PER_PAGE);
  const hasMoreBottles = bottleHistory.length > bottlePage * BOTTLE_PER_PAGE;

  if (
    user?.role !== "gerencia" &&
    user?.role !== "planta" &&
    user?.role !== "produccion"
  ) {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  return (
    <div className="stock-page">
      <h1>Gestión de Stock</h1>

      <div className="stock-section">
        <h2>
          <Icons.Package size={20} /> Productos
        </h2>
        <div className="stock-tabs">
          <button
            className={`stock-tab ${activeTab === "entrada" ? "active" : ""}`}
            onClick={() => handleTabChange("entrada")}
            disabled={productBusy}
          >
            <Icons.Plus size={16} />
            Agregar stock
          </button>
          <button
            className={`stock-tab ${activeTab === "salida" ? "active" : ""}`}
            onClick={() => handleTabChange("salida")}
            disabled={productBusy}
          >
            <Icons.X size={16} />
            Quitar stock
          </button>
        </div>
        <div className="stock-inner-card">
          <h3>{activeTab === "entrada" ? "Agregar stock" : "Quitar stock"}</h3>
          <form onSubmit={handleProductSubmit} className="stock-form">
            <select
              value={selectedProduct}
              onChange={(e) => setSelectedProduct(e.target.value)}
              className="stock-input"
              required
              disabled={productBusy}
            >
              <option value="">Seleccionar producto</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} - Stock: {p.stock || 0}
                </option>
              ))}
            </select>
            <select
              value={movementType}
              onChange={(e) => setMovementType(e.target.value)}
              className="stock-input"
              required
              disabled={productBusy}
            >
              {activeTab === "entrada"
                ? entradaTypes.map((t) => (
                  <option key={t} value={t}>
                    {movementTypes[t]?.label || t}
                  </option>
                ))
                : salidaTypes.map((t) => (
                  <option key={t} value={t}>
                    {movementTypes[t]?.label || t}
                  </option>
                ))}
            </select>
            <input
              type="number"
              placeholder="Cantidad"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="stock-input"
              required
              min="1"
              disabled={productBusy}
            />
            <textarea
              placeholder="Comentario (obligatorio)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              className="stock-input full-width"
              required
              disabled={productBusy}
            />
            <button
              type="submit"
              className="stock-btn-primary full-width"
              disabled={productBusy}
            >
              {productBusy
                ? "Procesando..."
                : activeTab === "entrada"
                  ? "Agregar stock"
                  : "Quitar stock"}
            </button>
          </form>
        </div>

        <h3>Inventario actual</h3>
        {products.length === 0 ? (
          <EmptyState
            icon={<Icons.Package size={32} />}
            title="Sin productos"
            description="No hay productos registrados en el sistema."
          />
        ) : (
          <div className="stock-grid">
            {products.map((product) => {
              const stock = product.stock || 0;
              let stockColorClass = "stock-high";
              if (stock <= 10) stockColorClass = "stock-low";
              else if (stock <= 20) stockColorClass = "stock-medium";
              return (
                <div key={product.id} className="stock-product-card">
                  <h4>{product.name}</h4>
                  <p className={`stock-qty ${stockColorClass}`}>{stock} uds</p>
                  <p className="stock-price">
                    ${(product.price || 0).toLocaleString()}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="stock-section bottles-section">
        <h2>
          <Icons.Package size={20} /> Control de Botellones Vacíos
        </h2>
        <p
          style={{
            fontSize: "13px",
            color: "#64748b",
            marginTop: "-8px",
            marginBottom: "16px",
            lineHeight: 1.5,
          }}
        >
          Cada botellón asignado al tablero de un vendedor es un vacío que
          debe devolver. Al cerrar jornada, los botellones llenos que sobran
          se descuentan automáticamente de su deuda.
        </p>
        <div className="stock-inner-card">
          <h3>Reportar devolución de vacíos</h3>
          <form onSubmit={handleBottleSubmit} className="stock-form">
            <select
              value={selectedSeller}
              onChange={(e) => setSelectedSeller(e.target.value)}
              className="stock-input"
              required
              disabled={bottleBusy}
            >
              <option value="">Seleccionar vendedor</option>
              {sellers.map((s) => {
                const sellerDebt = debts.find((d) => d.sellerId === s.id);
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} - En calle: {sellerDebt?.netOut || 0} |
                    Reportados: {sellerDebt?.totalReported || 0} | Deuda:{" "}
                    {sellerDebt?.debt || 0}
                  </option>
                );
              })}
            </select>
            <input
              type="number"
              placeholder="Cant. botellones vacíos entregados"
              value={reportedQuantity}
              onChange={(e) => setReportedQuantity(e.target.value)}
              className="stock-input"
              required
              min="1"
              disabled={bottleBusy}
            />
            <input
              type="date"
              value={bottleDate}
              onChange={(e) => setBottleDate(e.target.value)}
              className="stock-input"
              required
              disabled={bottleBusy}
            />
            <textarea
              placeholder="Comentario (opcional)"
              value={bottleComment}
              onChange={(e) => setBottleComment(e.target.value)}
              className="stock-input full-width"
              disabled={bottleBusy}
            />
            <button
              type="submit"
              className="stock-btn-primary full-width"
              disabled={bottleBusy}
            >
              {bottleBusy ? "Registrando..." : "Registrar devolución"}
            </button>
          </form>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <h3>Resumen de deudas por vendedor</h3>
          <button
            onClick={refreshBottleLoads}
            className="stock-btn-secondary"
            disabled={loadingBottleLoads}
          >
            <Icons.Refresh size={16} />
            {loadingBottleLoads ? "Actualizando..." : "Actualizar deudas"}
          </button>
        </div>

        {debts.length === 0 ? (
          <EmptyState
            icon={<Icons.Info size={32} />}
            title="Sin vendedores"
            description="No hay vendedores registrados para calcular botellones adeudados."
          />
        ) : (
          <div className="stock-grid">
            {debts.map((debt) => (
              <div key={debt.sellerId} className="debt-card">
                <h4>{debt.sellerName}</h4>
                <p>
                  Asignados al tablero: <strong>{debt.totalAssigned}</strong>
                </p>
                <p>
                  Devueltos llenos (cierre):{" "}
                  <strong>{debt.totalReturnedFull}</strong>
                </p>
                <p>
                  Vacíos entregados: <strong>{debt.totalReported}</strong>
                </p>
                <p
                  className={`debt-status ${debt.debt > 0 ? "debt-pending" : "debt-clear"}`}
                >
                  {debt.debt > 0
                    ? `Deuda: ${debt.debt}`
                    : debt.surplus > 0
                      ? `A favor: ${debt.surplus}`
                      : "Sin deuda"}
                </p>
              </div>
            ))}
          </div>
        )}

        <div style={{ marginTop: "20px" }}>
          <button
            onClick={() => {
              setShowBottleHistory(!showBottleHistory);
              if (!showBottleHistory) loadBottleHistory();
            }}
            className="stock-btn-secondary"
          >
            {showBottleHistory
              ? "Ocultar historial"
              : "Ver historial de reportes"}
          </button>
        </div>

        {showBottleHistory && (
          <div style={{ marginTop: "20px" }}>
            <h3>Historial de reportes</h3>
            {loadingHistory && (
              <p style={{ color: "#64748b" }}>Cargando historial...</p>
            )}
            {!loadingHistory && bottleHistory.length === 0 && (
              <EmptyState
                icon={<Icons.Info size={32} />}
                title="Sin historial"
                description="Aún no se han reportado botellones."
              />
            )}
            {!loadingHistory && (
              <>
                <div className="history-grid">
                  {displayedBottles.map((record) => (
                    <div
                      key={record.id}
                      className="history-card-glow movement-in"
                    >
                      <div className="history-card-header">
                        <strong>{record.sellerName}</strong>
                        <span className="history-qty-in">
                          {record.reportedQuantity} vacíos
                        </span>
                      </div>
                      {record.comment && (
                        <div className="history-card-comment">
                          {record.comment}
                        </div>
                      )}
                      <div className="history-card-meta">
                        {record.date?.toDate
                          ? record.date.toDate().toLocaleString()
                          : new Date(record.date).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>

                {hasMoreBottles && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "center",
                      marginTop: "24px",
                    }}
                  >
                    <button
                      onClick={() => setBottlePage((prev) => prev + 1)}
                      className="stock-btn-secondary"
                      style={{ padding: "12px 28px", fontSize: "14px" }}
                    >
                      <Icons.Plus size={16} />
                      Ver más (
                      {bottleHistory.length - bottlePage * BOTTLE_PER_PAGE}{" "}
                      restantes)
                    </button>
                  </div>
                )}

                {bottleHistory.length > 0 && !hasMoreBottles && (
                  <div className="history-all-loaded">
                    <Icons.Check size={16} />
                    Todos los reportes cargados ({bottleHistory.length} en
                    total)
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="stock-section history-section">
        <h2>
          <Icons.Clock size={20} /> Historial de movimientos de productos
        </h2>

        <div className="history-counter">
          <span>
            Mostrando <strong>{displayedMovements.length}</strong> de{" "}
            <strong>{movements.length}</strong> movimientos
          </span>
          {movements.length > 0 && (
            <span className="history-page-badge">
              Página {Math.ceil(displayedMovements.length / MOVEMENTS_PER_PAGE)}
            </span>
          )}
        </div>

        <div className="stock-filters">
          <select
            value={filterProduct}
            onChange={(e) => setFilterProduct(e.target.value)}
            className="stock-filter-select"
          >
            <option value="">Todos los productos</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="stock-filter-select"
          >
            <option value="">Todos los tipos</option>
            {Object.entries(movementTypes).map(([key, value]) => (
              <option key={key} value={key}>
                {value.label}
              </option>
            ))}
          </select>
          <button onClick={loadMovements} className="stock-btn-secondary">
            <Icons.Refresh size={16} />
            Actualizar
          </button>
          <button
            onClick={handleRecalculate}
            className="stock-btn-secondary"
            disabled={recalculating}
            style={{ background: "#f59e0b" }}
          >
            <Icons.Refresh size={16} />
            {recalculating ? "Analizando..." : "Diagnosticar stock"}
          </button>
        </div>

        {loadingMovements && (
          <p style={{ color: "#64748b" }}>Cargando movimientos...</p>
        )}
        {!loadingMovements && movements.length === 0 && (
          <EmptyState
            icon={<Icons.Clock size={32} />}
            title="Sin movimientos"
            description="No se han registrado entradas ni salidas."
          />
        )}

        {!loadingMovements && (
          <>
            <div className="history-grid">
              {displayedMovements.map((mov) => {
                const label = getMovementLabel(mov);
                const salida = esSalida(mov);
                return (
                  <div
                    key={mov.id}
                    className={`history-card-glow ${salida ? "movement-out" : "movement-in"}`}
                  >
                    <div className="history-card-header">
                      <div>
                        <span className="history-product-name">
                          {mov.productName}
                        </span>
                        <span
                          className={`history-badge ${salida ? "badge-out" : "badge-in"}`}
                        >
                          {label}
                        </span>
                      </div>
                      <span
                        className={`history-qty ${salida ? "qty-out" : "qty-in"}`}
                      >
                        {salida ? "-" : "+"}
                        {mov.quantity} uds
                      </span>
                    </div>
                    {mov.comment && (
                      <div className="history-card-comment">{mov.comment}</div>
                    )}
                    <div className="history-card-meta">
                      <span>{mov.userName || "Sistema"}</span>
                      <span>
                        {mov.date?.toDate
                          ? mov.date.toDate().toLocaleString()
                          : new Date(mov.date).toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {hasMoreMovements && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  marginTop: "24px",
                }}
              >
                <button
                  onClick={() => setMovementPage((prev) => prev + 1)}
                  className="stock-btn-secondary"
                  style={{ padding: "12px 28px", fontSize: "14px" }}
                >
                  <Icons.Plus size={16} />
                  Ver más (
                  {movements.length - movementPage * MOVEMENTS_PER_PAGE}{" "}
                  restantes)
                </button>
              </div>
            )}

            {movements.length > 0 && !hasMoreMovements && (
              <div className="history-all-loaded">
                <Icons.Check size={16} />
                Todos los movimientos cargados ({movements.length} en total)
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}