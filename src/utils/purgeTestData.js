// 📁 src/utils/purgeTestData.js
// ⚠️ TEMPORAL (solo para pruebas). Borra todo EXCEPTO: users, products, clients.

import {
  collection,
  getDocs,
  writeBatch,
} from "firebase/firestore";
import { db } from "../config/firebase";

const COLLECTIONS_TO_PURGE = [
  "orders",
  "payments",
  "orderAudits",
  "receivables",
  "cashClosings",
  "dailyLoads",
  "stockMovements",
  "emptyBottleRecords",
  "expenses",
  "userLocations",
  "errorLogs",
  "counters", // reinicia el consecutivo de pedidos en #1
];

const BATCH_SIZE = 400;

const deleteCollection = async (name) => {
  const snap = await getDocs(collection(db, name));
  const docs = snap.docs;

  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = writeBatch(db);
    docs.slice(i, i + BATCH_SIZE).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return docs.length;
};

// Los clientes se conservan, pero se limpia la fecha del último pedido
// (venía de pedidos de prueba que ya no existen).
const resetClientsLastOrder = async () => {
  const snap = await getDocs(collection(db, "clients"));
  const withDate = snap.docs.filter((d) => d.data().lastOrderDate);

  for (let i = 0; i < withDate.length; i += BATCH_SIZE) {
    const batch = writeBatch(db);
    withDate
      .slice(i, i + BATCH_SIZE)
      .forEach((d) => batch.update(d.ref, { lastOrderDate: null }));
    await batch.commit();
  }
  return withDate.length;
};

export async function purgeTestData({ userIds = [], onProgress } = {}) {
  const report = { deleted: {}, errors: [] };

  const names = [
    ...COLLECTIONS_TO_PURGE,
    ...userIds.map((id) => `notifications_${id}`),
  ];

  for (const name of names) {
    onProgress?.(`Borrando ${name}...`);
    try {
      report.deleted[name] = await deleteCollection(name);
    } catch (error) {
      console.error(`Error borrando ${name}:`, error);
      report.errors.push(`${name}: ${error?.code || error?.message}`);
    }
  }

  onProgress?.("Limpiando fecha de último pedido en clientes...");
  try {
    report.deleted.clientsReset = await resetClientsLastOrder();
  } catch (error) {
    report.errors.push(`clients: ${error?.code || error?.message}`);
  }

  return report;
}