import { useState, useContext } from "react";
import * as XLSX from "xlsx";
import { collection, getDocs, query, where, Timestamp } from "firebase/firestore";
import { db } from "../../config/firebase";
import { AuthContext } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import { purgeTestData } from "../../utils/purgeTestData";
import "./Exports.css";

export default function Exports() {
  const { user, users } = useContext(AuthContext);
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState("clientes");
  const [loading, setLoading] = useState(false);

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [filterSeller, setFilterSeller] = useState("");

  const [purging, setPurging] = useState(false);
  const [purgeStatus, setPurgeStatus] = useState("");

  const sellers = users.filter((u) => u.role === "vendedor");

  const handleTabChange = (tab) => {
    if (loading) return;
    setActiveTab(tab);
    setStartDate("");
    setEndDate("");
    setFilterSeller("");
  };

  const exportToExcel = (data, filename) => {
    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Datos");
    XLSX.writeFile(workbook, `${filename}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExport = async () => {
    if (loading) return;
    setLoading(true);

    try {
      let dataToExport = [];
      let filename = "";

      if (activeTab === "clientes") {
        filename = "Clientes_Coralina";
        const querySnapshot = await getDocs(collection(db, "clients"));

        querySnapshot.forEach((doc) => {
          const c = doc.data();
          dataToExport.push({
            "Nombre": c.name || "",
            "Establecimiento": c.businessName || "",
            "Teléfono": c.phone || "",
            "Dirección": c.address || "",
            "Ubicación": c.location || "",
            "Correo": c.email || "",
            "Notas": c.notes || "",
            "Alerta (días)": c.alertDays || 0,
          });
        });

      } else if (activeTab === "ventas") {
        filename = "Ventas_Coralina";

        let q = query(collection(db, "orders"));

        if (startDate) {
          const start = new Date(startDate);
          start.setHours(0, 0, 0, 0);
          q = query(q, where("createdAt", ">=", Timestamp.fromDate(start)));
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          q = query(q, where("createdAt", "<=", Timestamp.fromDate(end)));
        }
        if (filterSeller) {
          q = query(q, where("sellerId", "==", filterSeller));
        }

        const querySnapshot = await getDocs(q);

        querySnapshot.forEach((doc) => {
          const o = doc.data();
          const dateStr = o.createdAt?.toDate
            ? o.createdAt.toDate().toLocaleString()
            : "Sin fecha";

          dataToExport.push({
            "Pedido #": o.numericId || doc.id.slice(-6),
            "Fecha": dateStr,
            "Cliente": o.clientData?.name || o.client || "—",
            "Vendedor": o.sellerName || "—",
            "Total": o.total || 0,
            "Pagado": o.totalPaid || 0,
            "Saldo": (o.total || 0) - (o.totalPaid || 0),
            "Estado Pago": o.paymentStatus || "—",
            "Método Pago": o.paymentMethod || "—",
            "Estado Pedido": o.status || "—",
          });
        });

        dataToExport.sort((a, b) => {
          const dateA = new Date(a.Fecha.split(',')[0].split('/').reverse().join('-'));
          const dateB = new Date(b.Fecha.split(',')[0].split('/').reverse().join('-'));
          return dateB - dateA;
        });

      } else if (activeTab === "inventario") {
        filename = "Inventario_Coralina";
        const querySnapshot = await getDocs(collection(db, "products"));

        querySnapshot.forEach((doc) => {
          const p = doc.data();
          dataToExport.push({
            "Producto": p.name || "",
            "Precio": p.price || 0,
            "Stock Actual": p.stock || 0,
            "Valor Inventario": (p.price || 0) * (p.stock || 0),
          });
        });
      }

      if (dataToExport.length === 0) {
        addToast("No se encontraron datos con esos filtros", "error");
      } else {
        exportToExcel(dataToExport, filename);
        addToast(`✅ Exportados ${dataToExport.length} registros`, "success");
      }

    } catch (error) {
      console.error("Error exportando:", error);
      addToast("❌ Error al generar el archivo Excel", "error");
    } finally {
      setLoading(false);
    }
  };

  const handlePurge = async () => {
    if (purging) return;

    const typed = window.prompt(
      "⚠️ Esto borrará PERMANENTEMENTE pedidos, cartera, tablero, cuadres, pagos, gastos, movimientos de stock, vacíos, auditoría y notificaciones.\n\n" +
      "Se conservan: usuarios, productos y clientes.\n\n" +
      'Escribe BORRAR para confirmar:',
    );
    if (typed !== "BORRAR") {
      if (typed !== null) addToast("Confirmación incorrecta. No se borró nada.", "error");
      return;
    }

    setPurging(true);
    try {
      const report = await purgeTestData({
        userIds: users.map((u) => u.id),
        onProgress: setPurgeStatus,
      });

      if (report.errors.length > 0) {
        addToast(
          `⚠️ Terminó con errores en: ${report.errors.join(" | ")}`,
          "warning",
          10000,
        );
      } else {
        const total = Object.values(report.deleted).reduce((a, n) => a + n, 0);
        addToast(`✅ Depuración lista. ${total} registros procesados.`, "success");
      }
    } finally {
      setPurging(false);
      setPurgeStatus("");
    }
  };

  if (user?.role !== "gerencia") {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  return (
    <div className="exports-page">
      <div className="exports-header">
        <h1>📊 Exportar Datos</h1>
        <p>Descarga la información del sistema en formato Excel para análisis externo.</p>
      </div>

      <div className="exports-tabs">
        <button
          className={`exports-tab ${activeTab === "clientes" ? "active" : ""}`}
          onClick={() => handleTabChange("clientes")}
          disabled={loading}
        >
          <Icons.Clients size={18} />
          Clientes
        </button>
        <button
          className={`exports-tab ${activeTab === "ventas" ? "active" : ""}`}
          onClick={() => handleTabChange("ventas")}
          disabled={loading}
        >
          <Icons.Money size={18} />
          Ventas
        </button>
        <button
          className={`exports-tab ${activeTab === "inventario" ? "active" : ""}`}
          onClick={() => handleTabChange("inventario")}
          disabled={loading}
        >
          <Icons.Package size={18} />
          Inventario
        </button>
      </div>

      <div className="exports-card">
        {activeTab === "clientes" && (
          <div style={{ textAlign: "center", padding: "20px 0 40px 0", color: "#64748b" }}>
            <Icons.Info size={48} style={{ margin: "0 auto 16px auto", opacity: 0.5 }} />
            <p>Se exportará la base de datos completa de clientes.</p>
            <p style={{ fontSize: "13px" }}>Incluye datos de contacto, ubicación y notas.</p>
          </div>
        )}

        {activeTab === "ventas" && (
          <div className="exports-filters">
            <div className="exports-filter-group">
              <label>Desde</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="exports-input"
                disabled={loading}
              />
            </div>
            <div className="exports-filter-group">
              <label>Hasta</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="exports-input"
                disabled={loading}
              />
            </div>
            <div className="exports-filter-group">
              <label>Vendedor</label>
              <select
                value={filterSeller}
                onChange={(e) => setFilterSeller(e.target.value)}
                className="exports-input"
                disabled={loading}
              >
                <option value="">Todos los vendedores</option>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {activeTab === "inventario" && (
          <div style={{ textAlign: "center", padding: "20px 0 40px 0", color: "#64748b" }}>
            <Icons.Info size={48} style={{ margin: "0 auto 16px auto", opacity: 0.5 }} />
            <p>Se exportará el inventario actual de todos los productos.</p>
            <p style={{ fontSize: "13px" }}>Incluye stock disponible y valor total del inventario.</p>
          </div>
        )}

        <button
          onClick={handleExport}
          className="exports-btn-export"
          disabled={loading}
        >
          <Icons.Upload size={20} />
          {loading ? "Generando Excel..." : "Descargar Excel"}
        </button>
      </div>

      <div
        className="exports-card"
        style={{ marginTop: "24px", border: "2px dashed #ef4444", background: "#fef2f2" }}
      >
        <h3 style={{ color: "#b91c1c", marginBottom: "8px" }}>
          🧹 Depurar datos de prueba (temporal)
        </h3>
        <p style={{ fontSize: "13px", color: "#7f1d1d", marginBottom: "16px" }}>
          Borra pedidos, cartera, tablero, cuadres, pagos, gastos, movimientos de
          stock, vacíos, auditoría y notificaciones. Conserva usuarios, productos y
          clientes.
        </p>
        <button
          onClick={handlePurge}
          disabled={purging}
          className="exports-btn-export"
          style={{ background: "#dc2626" }}
        >
          <Icons.Trash size={20} />
          {purging ? purgeStatus || "Depurando..." : "Depurar todo"}
        </button>
      </div>
    </div>
  );
}