// 📁 src/utils/errorReporter.js
// ÚNICO punto de reporte de errores de la app:
//   1) muestra el toast en pantalla (siempre)
//   2) guarda el error en Firestore (colección "errorLogs")
//   3) si no hay señal, lo deja en cola en el celular y lo envía al volver
// Una Cloud Function toma cada documento de "errorLogs" y envía el correo.

import { doc, setDoc } from "firebase/firestore";
import { db } from "../config/firebase";
import { lookupError } from "./errorCatalog";

const QUEUE_KEY = "coralina_error_queue";
const APP_VERSION = "1.0.0";

let toastHandler = null;
let currentUser = null;
const recentToasts = new Map();

// ToastContext se registra aquí al montarse
export const registerToast = (fn) => {
  toastHandler = fn;
};

// App.jsx informa quién tiene la sesión (solo datos NO sensibles)
export const setErrorUser = (user) => {
  currentUser = user
    ? { id: user.id, name: user.name, role: user.role, username: user.username || null }
    : null;
};

// ---------- Limpieza: nunca se envían contraseñas, fotos ni comprobantes ----------
const SENSITIVE_KEY = /password|contraseña|photo|foto|image|imagen|receipt|proof|comprobante|base64/i;

const sanitize = (value, depth = 0) => {
  if (value == null) return value;
  if (typeof value === "string") {
    if (value.startsWith("data:")) return "[archivo omitido]";
    return value.length > 500 ? value.slice(0, 500) + "…" : value;
  }
  if (typeof value !== "object") return value;
  if (depth > 3) return "[objeto omitido]";
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  const out = {};
  Object.keys(value).slice(0, 30).forEach((k) => {
    out[k] = SENSITIVE_KEY.test(k) ? "[omitido]" : sanitize(value[k], depth + 1);
  });
  return out;
};

const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// ---------- Cola local (para cuando no hay señal) ----------
const readQueue = () => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
  } catch {
    return [];
  }
};
const writeQueue = (list) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-50)));
  } catch {
    /* sin espacio: se ignora */
  }
};

const sendToFirestore = async (report) => {
  try {
    await setDoc(doc(db, "errorLogs", report.id), report);
    writeQueue(readQueue().filter((r) => r.id !== report.id));
    return true;
  } catch (err) {
    // permission-denied / already-exists: reintentar no sirve, se descarta
    if (err?.code === "permission-denied" || err?.code === "already-exists") {
      writeQueue(readQueue().filter((r) => r.id !== report.id));
    }
    console.warn("No se pudo registrar el error en errorLogs:", err?.code || err);
    return false;
  }
};

export const flushPendingErrors = () => {
  readQueue().forEach((r) => {
    sendToFirestore(r);
  });
};

// ---------- API principal ----------
// reportError({ code, message, process?, error?, extra?, showToast? })
export const reportError = ({
  code = "ERR-GEN-001",
  message = "Ocurrió un error",
  process,
  error,
  extra = {},
  showToast = true,
} = {}) => {
  const firebaseCode = error?.code || extra?.firebaseCode || null;
  const technical = error?.message || extra?.firebaseMsg || null;
  const info = lookupError(code, firebaseCode);
  const processName = process || info.process || "Proceso sin identificar";

  const report = {
    id: newId(),
    code,
    message,
    process: processName,
    cause: info.cause,
    fix: info.fix,
    firebaseCode,
    technical: technical ? String(technical).slice(0, 800) : null,
    stack: error?.stack ? String(error.stack).slice(0, 1500) : null,
    extra: sanitize(extra),
    user: currentUser,
    screen:
      typeof window !== "undefined"
        ? window.location.pathname + window.location.search
        : null,
    online: typeof navigator !== "undefined" ? navigator.onLine : null,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 200) : null,
    appVersion: APP_VERSION,
    fingerprint: `${code}|${firebaseCode || "-"}|${processName}`,
    createdAt: new Date().toISOString(),
  };

  // 1) Toast (sin repetir el mismo en 3 segundos)
  if (showToast && toastHandler) {
    const last = recentToasts.get(report.fingerprint) || 0;
    if (Date.now() - last > 3000) {
      recentToasts.set(report.fingerprint, Date.now());
      toastHandler(`❌ ${message} (Código: ${code})`, "error");
    }
  }

  console.error(`[${code}] ${message}`, error || extra);

  // 2) Cola local + envío a Firestore
  writeQueue([...readQueue(), report]);
  sendToFirestore(report);

  return report;
};

// ---------- Errores que nadie capturó ----------
export const installGlobalErrorHandlers = () => {
  if (typeof window === "undefined" || window.__coralinaErrorsInstalled) return;
  window.__coralinaErrorsInstalled = true;

  window.addEventListener("error", (event) => {
    if (/ResizeObserver/i.test(event.message || "")) return;
    reportError({
      code: "ERR-GLB-001",
      message: "Ocurrió un error inesperado en la pantalla",
      error: event.error || new Error(event.message),
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    reportError({
      code: "ERR-GLB-002",
      message: "Una operación falló sin controlar",
      error: reason instanceof Error ? reason : new Error(String(reason)),
      extra: { firebaseCode: reason?.code },
    });
  });

  window.addEventListener("online", flushPendingErrors);
  flushPendingErrors();
};