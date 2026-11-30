import {
  createContext,
  useState,
  useContext,
  useCallback,
  useEffect,
} from "react";
import { registerToast } from "../utils/errorReporter";

const ToastContext = createContext();

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((message, type = "success", duration) => {
    const id = Date.now() + Math.random();

    setToasts((prev) => [...prev, { id, message, type }]);

    // Los errores NO se cierran solos: se quedan hasta que el usuario los cierre.
    if (type === "error") return;

    const finalDuration = duration || (type === "info" ? 5000 : 4000);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, finalDuration);
  }, []);

  // El reporte central de errores usa este mismo toast
  useEffect(() => {
    registerToast(addToast);
  }, [addToast]);

  const copyReport = useCallback(
    (toast) => {
      navigator.clipboard?.writeText(toast.message).then(() => {
        addToast("📋 Reporte copiado al portapapeles", "success", 2000);
      });
    },
    [addToast],
  );

  return (
    <ToastContext.Provider value={{ addToast, removeToast }}>
      {children}

      <div
        style={{
          position: "fixed",
          top: "20px",
          right: "20px",
          zIndex: 9999,
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          maxWidth: "min(420px, 90vw)",
          pointerEvents: "none",
        }}
      >
        {toasts.map((toast) => {
          const bgColor =
            toast.type === "success"
              ? "#16a34a"
              : toast.type === "error"
                ? "#ef4444"
                : toast.type === "warning"
                  ? "#f59e0b"
                  : "#2563eb";

          return (
            <div
              key={toast.id}
              style={{
                padding: "14px 18px",
                borderRadius: "12px",
                color: "#fff",
                fontFamily: "inherit",
                fontWeight: 600,
                fontSize: "13px",
                boxShadow: "0 8px 20px rgba(0,0,0,0.25)",
                animation: "slideDown 0.3s ease-out",
                backgroundColor: bgColor,
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
                pointerEvents: "auto",
                lineHeight: 1.4,
              }}
            >
              <span style={{ flex: 1 }}>{toast.message}</span>
              {toast.type === "error" && (
                <button
                  onClick={() => copyReport(toast)}
                  title="Copiar reporte"
                  style={{
                    background: "rgba(255,255,255,0.25)",
                    border: "none",
                    borderRadius: "6px",
                    color: "#fff",
                    cursor: "pointer",
                    padding: "4px 8px",
                    fontSize: "11px",
                    fontWeight: 700,
                  }}
                >
                  📋
                </button>
              )}
              <button
                onClick={() => removeToast(toast.id)}
                title="Cerrar"
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#fff",
                  cursor: "pointer",
                  fontSize: "16px",
                  lineHeight: 1,
                  padding: 0,
                  opacity: 0.8,
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>

      <style>{`
        @keyframes slideDown {
          from { transform: translateY(-100%); opacity: 0; }
          to   { transform: translateY(0); opacity: 1; }
        }
      `}</style>
    </ToastContext.Provider>
  );
}