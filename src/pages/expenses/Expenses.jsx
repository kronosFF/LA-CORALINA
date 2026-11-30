import { useState, useContext, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { OrderContext } from "../../context/OrderContext";
import { AuthContext } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./Expenses.css";

// "YYYY-MM-DD" -> Date en hora LOCAL (evita el desfase de UTC)
const parseLocalDate = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export default function Expenses() {
  const { user, users } = useContext(AuthContext);
  const { addExpense, getExpenses } = useContext(OrderContext);
  const { addToast } = useToast();

  // ==========================================
  // LINKS DESDE EL DASHBOARD:
  // /gastos?vendedor=ID&fecha=YYYY-MM-DD&gasto=ID
  // ==========================================
  const [searchParams] = useSearchParams();
  const paramSeller = searchParams.get("vendedor");
  const paramDate = searchParams.get("fecha");
  const paramExpense = searchParams.get("gasto");

  const isAdminViewer = user?.role === "gerencia" || user?.role === "planta";
  const viewingOther = isAdminViewer && !!paramSeller && paramSeller !== user?.id;
  const targetSellerId = viewingOther ? paramSeller : user?.id;
  const targetSellerName = viewingOther
    ? users?.find((u) => u.id === paramSeller)?.name || "vendedor"
    : null;

  const [concept, setConcept] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [comment, setComment] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [receiptName, setReceiptName] = useState("");
  const [expensesList, setExpensesList] = useState([]);
  const [totalExpenses, setTotalExpenses] = useState(0);
  const [loading, setLoading] = useState(false);
  const [filterDate, setFilterDate] = useState(paramDate || "");

  const categories = [
    { value: "gasolina", label: "Gasolina", icon: "⛽" },
    { value: "reparacion", label: "Reparación", icon: "🔧" },
    { value: "alimentacion", label: "Alimentación", icon: "🍔" },
    { value: "peajes", label: "Peajes", icon: "🛣️" },
    { value: "otros", label: "Otros", icon: "📌" },
  ];

  const getCategoryLabel = (cat) =>
    categories.find((c) => c.value === cat)?.label || cat;
  const getCategoryIcon = (cat) =>
    categories.find((c) => c.value === cat)?.icon || "📌";

  const handleReceiptUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setReceiptName(file.name);
    try {
      setReceipt(await compressImage(file));
    } catch (error) {
      reportError({ code: "ERR-IMG-001", message: "No se pudo procesar la imagen", process: "Comprobante de gasto", error });
    }
  };

  const loadExpenses = async () => {
    if (!targetSellerId) return;
    try {
      const filters = { sellerId: targetSellerId };
      if (filterDate) {
        const start = parseLocalDate(filterDate);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        filters.startDate = start;
        filters.endDate = end;
      }
      const data = await getExpenses(filters);
      setExpensesList(data);
      setTotalExpenses(data.reduce((acc, e) => acc + (e.amount || 0), 0));
    } catch (error) {
      console.error("Error cargando gastos:", error);
    }
  };

  // Si el link cambia (otro vendedor / otra fecha), sincroniza el filtro
  useEffect(() => {
    setFilterDate(paramDate || "");
  }, [paramDate, paramSeller]);

  useEffect(() => {
    loadExpenses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterDate, targetSellerId]);

  // Resalta y centra el gasto al que apunta el link
  useEffect(() => {
    if (!paramExpense || expensesList.length === 0) return;
    const t = setTimeout(() => {
      document
        .getElementById(`expense-${paramExpense}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 300);
    return () => clearTimeout(t);
  }, [paramExpense, expensesList]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!concept || !amount || !category) {
      addToast("❌ Completa los campos requeridos", "error");
      return;
    }
    setLoading(true);
    const success = await addExpense(
      user.id,
      user.name,
      concept,
      amount,
      category,
      comment,
      receipt,
    );
    setLoading(false);
    if (success) {
      setConcept("");
      setAmount("");
      setCategory("");
      setComment("");
      setReceipt(null);
      setReceiptName("");
      await loadExpenses();
      addToast("✅ Gasto registrado correctamente", "success");
    }
  };

  const expensesByCategory = {};
  expensesList.forEach((exp) => {
    if (!expensesByCategory[exp.category])
      expensesByCategory[exp.category] = {
        total: 0,
        count: 0,
        label: getCategoryLabel(exp.category),
        icon: getCategoryIcon(exp.category),
      };
    expensesByCategory[exp.category].total += exp.amount || 0;
    expensesByCategory[exp.category].count++;
  });

  // 🎭 Roles permitidos: gerencia, planta, vendedor (NO produccion)
  if (
    user?.role !== "gerencia" &&
    user?.role !== "planta" &&
    user?.role !== "vendedor"
  ) {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>🚫 No tienes acceso a esta sección</p>
      </div>
    );
  }

  return (
    <div className="expenses-page">
      <h1>{viewingOther ? `💰 Gastos de ${targetSellerName}` : "💰 Mis Gastos"}</h1>

      {viewingOther && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
            padding: "12px 16px",
            marginBottom: "20px",
            background: "#eff6ff",
            border: "1.5px solid #bfdbfe",
            borderRadius: "12px",
            color: "#1e40af",
            fontWeight: 600,
            fontSize: "14px",
          }}
        >
          <span>🔗 Estás viendo los gastos de {targetSellerName}</span>
          <Link
            to="/gastos"
            style={{ color: "#2563eb", fontWeight: 700, textDecoration: "underline" }}
          >
            Ir a mis gastos
          </Link>
        </div>
      )}

      <div className="expenses-summary">
        <h3>📊 Resumen del período</h3>
        <div className="expenses-stats">
          <div className="expense-stat-item">
            <span className="expense-stat-label">Total gastos:</span>
            <span className="expense-stat-value">
              ${totalExpenses.toLocaleString()}
            </span>
          </div>
          <div className="expense-stat-item">
            <span className="expense-stat-label">Número de gastos:</span>
            <span className="expense-stat-value">{expensesList.length}</span>
          </div>
        </div>
        {Object.keys(expensesByCategory).length > 0 && (
          <div className="expenses-category-summary">
            <div className="expenses-category-title">Por categoría:</div>
            <div className="expenses-category-list">
              {Object.entries(expensesByCategory).map(([cat, data]) => (
                <div key={cat} className="expenses-category-pill">
                  <span>
                    {data.icon} {data.label}
                  </span>
                  <strong>${data.total.toLocaleString()}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="expenses-filters">
        <span className="expenses-filter-label">📅 Filtrar por fecha:</span>
        <input
          type="date"
          value={filterDate}
          onChange={(e) => setFilterDate(e.target.value)}
          className="expenses-date-input"
        />
        {filterDate && (
          <button
            onClick={() => setFilterDate("")}
            className="expenses-clear-btn"
          >
            Limpiar filtro
          </button>
        )}
      </div>

      {/* El formulario solo aplica a los gastos propios */}
      {!viewingOther && (
        <div className="expenses-card">
          <h3>➕ Registrar nuevo gasto</h3>
          <form onSubmit={handleSubmit} className="expenses-form">
            <input
              placeholder="Concepto (ej: Combustible...)"
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              className="expenses-input"
              required
            />
            <input
              type="number"
              placeholder="Valor del gasto"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="expenses-input"
              required
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="expenses-input"
              required
            >
              <option value="">Seleccionar categoría</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.icon} {c.label}
                </option>
              ))}
            </select>
            <textarea
              placeholder="Comentario o detalle (opcional)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              className="expenses-input"
            />
            <div className="receipt-container full-width">
              <label className="receipt-label">📎 Comprobante (opcional)</label>
              <div className="file-upload-wrapper">
                <label className="file-upload-label">
                  📎 Seleccionar archivo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleReceiptUpload}
                    className="file-input-hidden"
                  />
                </label>
                {receiptName && (
                  <span className="file-name">{receiptName}</span>
                )}
              </div>
              {receipt && (
                <div className="receipt-preview">
                  <img
                    src={receipt}
                    alt="Comprobante"
                    className="receipt-preview-img"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      setReceiptName("");
                    }}
                    className="btn-remove-receipt"
                  >
                    ✖ Eliminar
                  </button>
                </div>
              )}
            </div>
            <button
              type="submit"
              className="btn-save-expense full-width"
              disabled={loading}
            >
              {loading ? "Registrando..." : "🚀 Registrar gasto"}
            </button>
          </form>
        </div>
      )}

      <div className="expenses-card">
        <div className="expenses-list-header">
          <h3>📋 Historial de gastos</h3>
          <button onClick={loadExpenses} className="btn-refresh">
            🔄 Actualizar
          </button>
        </div>
        {expensesList.length === 0 && (
          <EmptyState
            icon="💰"
            title="Sin gastos registrados"
            description={
              filterDate
                ? `No hay gastos para el ${parseLocalDate(filterDate).toLocaleDateString()}`
                : "Registra tu primer gasto usando el formulario."
            }
          />
        )}
        {expensesList.map((exp) => {
          const highlighted = exp.id === paramExpense;
          return (
            <div
              key={exp.id}
              id={`expense-${exp.id}`}
              className="expense-item"
              style={
                highlighted
                  ? {
                    background: "#eff6ff",
                    border: "2px solid #2563eb",
                    borderRadius: "14px",
                    padding: "16px 12px",
                  }
                  : undefined
              }
            >
              <div className="expense-icon-box">
                {getCategoryIcon(exp.category)}
              </div>
              <div className="expense-info">
                <div className="expense-concept">
                  <strong>{exp.concept}</strong>
                  <span className="expense-category-badge">
                    {getCategoryLabel(exp.category)}
                  </span>
                </div>
                {exp.comment && (
                  <div className="expense-comment">📝 {exp.comment}</div>
                )}
                <div className="expense-date">
                  📅{" "}
                  {exp.date?.toDate?.().toLocaleString() ||
                    new Date(exp.date).toLocaleString()}
                </div>
              </div>
              <div className="expense-amount">
                -${exp.amount?.toLocaleString()}
              </div>
              {exp.receipt && (
                <div
                  className="expense-receipt-indicator"
                  title="Tiene comprobante"
                >
                  📎
                </div>
              )}
            </div>
          );
        })}
        {expensesList.length > 0 && (
          <div className="expenses-total-box">
            <strong>Total gastos:</strong>{" "}
            <span className="expenses-total-amount">
              ${totalExpenses.toLocaleString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
