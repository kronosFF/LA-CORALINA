// 📁 src/components/ErrorBoundary.jsx
// Si una pantalla se rompe al dibujarse, en vez de quedar en blanco
// se muestra un aviso y se reporta el error.

import { Component } from "react";
import { reportError } from "../utils/errorReporter";

export default class ErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    reportError({
      code: "ERR-GLB-003",
      message: "Una pantalla se rompió y no se pudo mostrar",
      error,
      extra: { componentStack: info?.componentStack?.slice(0, 800) },
    });
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "12px",
          padding: "24px",
          textAlign: "center",
          fontFamily: "inherit",
        }}
      >
        <div style={{ fontSize: "48px" }}>⚠️</div>
        <h2 style={{ margin: 0 }}>Algo salió mal</h2>
        <p style={{ color: "#64748b", maxWidth: "380px", margin: 0 }}>
          El error ya fue reportado automáticamente. Pulsa el botón para
          volver a cargar la página.
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: "12px 24px",
            background: "#2563eb",
            color: "#fff",
            border: "none",
            borderRadius: "12px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Recargar
        </button>
      </div>
    );
  }
}