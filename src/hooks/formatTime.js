export function formatDuration(seconds) {
  if (!seconds || seconds < 0) return "0s";

  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  const parts = [];

  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 && days === 0 && hours === 0) parts.push(`${secs}s`);

  if (parts.length === 0 && secs > 0) parts.push(`${secs}s`);

  if (parts.length === 0) parts.push("0s");

  return parts.join(" ");
}

export function formatDurationShort(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

// Fecha y hora legible. Acepta Timestamp de Firestore, Date o string.
// Ejemplo: 24/11/2026, 09:49 p. m.
export function formatDateTime(value) {
  if (!value) return "—";
  const d = value?.toDate ? value.toDate() : new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("es-CO", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

// Fecha del pedido. Si no tiene createdAt, usa la hora en que entró a preparación.
export const getOrderDate = (order) =>
  order?.createdAt || order?.timestamps?.preparacion || null;
