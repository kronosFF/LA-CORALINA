import { useEffect, useState } from "react";

// Barra fija abajo: avisa cuando se pierde la señal para que el usuario
// no pulse varias veces un botón que está esperando conexión.
export default function OfflineBanner() {
  const [online, setOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [justBack, setJustBack] = useState(false);

  useEffect(() => {
    let timer;

    const goOnline = () => {
      setOnline(true);
      setJustBack(true);
      timer = setTimeout(() => setJustBack(false), 3000);
    };
    const goOffline = () => {
      setOnline(false);
      setJustBack(false);
    };

    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      clearTimeout(timer);
    };
  }, []);

  if (online && !justBack) return null;

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 9000,
        padding: "10px 16px",
        textAlign: "center",
        fontWeight: 700,
        fontSize: "13px",
        color: "#fff",
        background: online ? "#16a34a" : "#b91c1c",
      }}
    >
      {online
        ? "✅ Conexión recuperada"
        : "📵 Sin conexión. Pedidos y pagos necesitan señal: espera y NO pulses varias veces."}
    </div>
  );
}