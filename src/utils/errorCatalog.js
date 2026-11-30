// 📁 src/utils/errorCatalog.js
// Catálogo de errores: para cada código se indica el PROCESO, la CAUSA probable
// y cómo SOLUCIONARLO. Es lo que se muestra en el correo de aviso.

const e = (process, cause, fix) => ({ process, cause, fix });

export const ERROR_CATALOG = {
  // ---------- Pedidos: lecturas en tiempo real ----------
  "ERR-ORD-001": e(
    "Cargar pedidos en tiempo real",
    "Se cortó la conexión con Firestore o las reglas bloquean la lectura de 'orders'.",
    "Revisar señal del usuario y las reglas de Firestore para 'orders'. Si pide un índice, abrir el enlace del error en la consola y crearlo.",
  ),
  "ERR-ORD-002": e(
    "Cargar auditoría de pedidos",
    "Falla de conexión o falta el índice por 'date' en 'orderAudits'.",
    "Revisar conexión y reglas de 'orderAudits'.",
  ),
  "ERR-ORD-003": e(
    "Cargar gastos",
    "Falla de conexión o reglas de 'expenses'.",
    "Revisar conexión y reglas de 'expenses'.",
  ),
  "ERR-ORD-004": e(
    "Cargar pagos",
    "Falla de conexión o reglas de 'payments'.",
    "Revisar conexión y reglas de 'payments'.",
  ),
  "ERR-ORD-005": e(
    "Cargar más pedidos antiguos",
    "La consulta paginada falló (conexión o índice).",
    "Reintentar con mejor señal; revisar índice de 'orders' por 'createdAt'.",
  ),
  "ERR-ORD-006": e(
    "Consultar pedidos de un vendedor por fecha",
    "Falta el índice compuesto (sellerId + createdAt) o no hay conexión.",
    "Crear el índice compuesto que sugiere el error en consola.",
  ),
  "ERR-ORD-007": e(
    "Consultar pedidos entregados de un vendedor",
    "Falta el índice compuesto (sellerId + createdAt) o no hay conexión.",
    "Crear el índice compuesto que sugiere el error en consola.",
  ),
  "ERR-ORD-008": e(
    "Consultar pedidos por rango de fechas",
    "Consulta por 'createdAt' falló por conexión o permisos.",
    "Revisar conexión y reglas de 'orders'.",
  ),
  "ERR-ORD-009": e(
    "Cargar auditoría de un pedido",
    "Falta el índice compuesto (orderId + date) en 'orderAudits'.",
    "Crear el índice compuesto que sugiere el error en consola.",
  ),

  // ---------- Crear pedido ----------
  "ERR-ORD-010": e(
    "Guardar pedido nuevo",
    "No se pudo completar la transacción (mala señal o permisos sobre 'orders' / 'counters').",
    "El usuario debe volver a pulsar Guardar: no se duplica. Si persiste, revisar reglas de 'orders' y 'counters/orders'.",
  ),
  "ERR-ORD-049": e(
    "Guardar pedido nuevo",
    "El formulario no generó el identificador único del pedido.",
    "Recargar la página. Si se repite, revisar CreateOrder.jsx (requestIdRef).",
  ),

  // ---------- Pagos ----------
  "ERR-ORD-011": e(
    "Registrar pago",
    "Monto vacío, cero o negativo.",
    "Ingresar un monto mayor a 0.",
  ),
  "ERR-ORD-012": e(
    "Registrar pago",
    "No hay un usuario válido en la sesión.",
    "Cerrar sesión y volver a entrar.",
  ),
  "ERR-ORD-013": e(
    "Registrar pago",
    "El pedido no existe en memoria ni en Firestore.",
    "Verificar que el pedido no fue eliminado; recargar.",
  ),
  "ERR-ORD-014": e(
    "Registrar pago",
    "El usuario no es el vendedor del pedido ni gerencia/planta.",
    "Hacer el cobro con el vendedor dueño del pedido o con gerencia/planta.",
  ),
  "ERR-ORD-015": e(
    "Registrar pago",
    "El pedido ya estaba pagado completamente.",
    "Recargar para ver el estado actual. No requiere acción.",
  ),
  "ERR-ORD-016": e(
    "Registrar pago",
    "El monto supera el saldo pendiente.",
    "Ingresar un monto menor o igual al saldo.",
  ),
  "ERR-ORD-017": e(
    "Registrar pago",
    "El pedido ya no existe en la base de datos.",
    "Revisar si alguien lo eliminó.",
  ),
  "ERR-ORD-018": e(
    "Registrar pago",
    "Otro usuario ya pagó el pedido completo mientras se registraba este pago.",
    "Recargar; revisar historial de pagos para confirmar que no quedó doble cobro.",
  ),
  "ERR-ORD-019": e(
    "Registrar pago",
    "El saldo cambió mientras se registraba el pago.",
    "Recargar y registrar el pago con el saldo actual.",
  ),
  "ERR-ORD-020": e(
    "Registrar pago",
    "Error de conexión o permisos al guardar el pago.",
    "Verificar en 'payments' si el pago quedó guardado ANTES de reintentar, para no duplicarlo.",
  ),

  // ---------- Crédito ----------
  "ERR-ORD-021": e(
    "Dejar pedido a crédito",
    "No se eligió tipo de crédito.",
    "Elegir crédito vendedor o empresa.",
  ),
  "ERR-ORD-022": e(
    "Dejar pedido a crédito",
    "Pedido no encontrado.",
    "Recargar y reintentar.",
  ),
  "ERR-ORD-023": e(
    "Dejar pedido a crédito",
    "No hay usuario válido en la sesión.",
    "Cerrar sesión y volver a entrar.",
  ),
  "ERR-ORD-024": e(
    "Dejar pedido a crédito",
    "Usuario sin permiso sobre este pedido.",
    "Hacerlo con el vendedor dueño o con gerencia/planta.",
  ),
  "ERR-ORD-025": e(
    "Dejar pedido a crédito",
    "El pedido ya no existe.",
    "Revisar si fue eliminado.",
  ),
  "ERR-ORD-026": e(
    "Dejar pedido a crédito",
    "El pedido ya estaba pagado.",
    "No requiere acción.",
  ),
  "ERR-ORD-027": e(
    "Dejar pedido a crédito",
    "El pedido ya estaba a crédito.",
    "Revisar Cartera: confirmar que no haya cuentas por cobrar duplicadas.",
  ),
  "ERR-ORD-028": e(
    "Dejar pedido a crédito",
    "Error de conexión o permisos al guardar el crédito o la cuenta por cobrar.",
    "Revisar en 'receivables' si ya se creó la cuenta antes de reintentar.",
  ),

  // ---------- Edición ----------
  "ERR-ORD-029": e(
    "Editar pedido",
    "No hay usuario válido.",
    "Cerrar sesión y volver a entrar.",
  ),
  "ERR-ORD-030": e(
    "Editar pedido",
    "Solo gerencia y planta pueden editar.",
    "Usar un usuario con ese rol.",
  ),
  "ERR-ORD-031": e(
    "Editar pedido",
    "Falta el motivo de la modificación.",
    "Escribir el motivo.",
  ),
  "ERR-ORD-032": e("Editar pedido", "Pedido no encontrado.", "Recargar."),
  "ERR-ORD-033": e(
    "Editar pedido",
    "El pedido está cancelado.",
    "Los pedidos cancelados no se editan.",
  ),
  "ERR-ORD-034": e(
    "Editar pedido",
    "El pedido ya no existe.",
    "Revisar si fue eliminado.",
  ),
  "ERR-ORD-035": e(
    "Editar pedido",
    "No hubo cambios que guardar.",
    "Modificar algún campo antes de guardar.",
  ),
  "ERR-ORD-036": e(
    "Editar pedido",
    "Error de conexión o permisos al guardar la edición o la auditoría.",
    "Revisar si el pedido quedó modificado sin auditoría y reintentar.",
  ),

  // ---------- Gastos ----------
  "ERR-ORD-037": e(
    "Registrar gasto",
    "Faltan campos obligatorios.",
    "Completar concepto, valor y categoría.",
  ),
  "ERR-ORD-038": e(
    "Registrar gasto",
    "Error al guardar el gasto (conexión, permisos o comprobante demasiado pesado).",
    "Reintentar; si lleva foto, usar una más liviana.",
  ),
  "ERR-ORD-039": e(
    "Consultar gastos",
    "Consulta de gastos falló (conexión o índice).",
    "Revisar conexión e índices de 'expenses'.",
  ),

  // ---------- Estado y cancelación ----------
  "ERR-ORD-040": e(
    "Cambiar estado del pedido",
    "El pedido ya estaba siendo procesado (doble clic).",
    "Esperar 2 segundos y reintentar.",
  ),
  "ERR-ORD-041": e(
    "Cambiar estado del pedido",
    "Pedido no encontrado.",
    "Recargar.",
  ),
  "ERR-ORD-042": e(
    "Cambiar estado del pedido",
    "El cambio de estado no es válido desde el estado actual.",
    "Recargar; otro usuario pudo haber cambiado el estado.",
  ),
  "ERR-ORD-043": e(
    "Cambiar estado del pedido",
    "Error de conexión al guardar el estado.",
    "Reintentar con mejor señal.",
  ),
  "ERR-ORD-044": e("Cancelar pedido", "Pedido no encontrado.", "Recargar."),
  "ERR-ORD-045": e(
    "Cancelar pedido",
    "No se puede cancelar un pedido entregado.",
    "Devolverlo a reparto (gerencia/planta) y luego cancelar.",
  ),
  "ERR-ORD-046": e(
    "Cancelar pedido",
    "Ya estaba cancelado.",
    "No requiere acción.",
  ),
  "ERR-ORD-047": e(
    "Cancelar pedido",
    "No se pudo devolver el stock.",
    "Revisar el inventario en Stock.",
  ),
  "ERR-ORD-048": e(
    "Cancelar pedido",
    "Error de conexión al cancelar.",
    "Reintentar con mejor señal.",
  ),

  "ERR-ORD-050": e(
    "Pagos / crédito",
    "El pedido está cancelado.",
    "No se registran pagos en pedidos cancelados.",
  ),
  "ERR-ORD-051": e(
    "Pagos / crédito",
    "Se pulsó dos veces mientras el pago ya se estaba procesando.",
    "Esperar unos segundos y revisar el historial antes de repetir.",
  ),
  "ERR-ORD-052": e(
    "Registrar pago",
    "Se intentó registrar el mismo pago dos veces seguidas.",
    "Revisar el historial de abonos del pedido.",
  ),

  "ERR-AUTH-001": e(
    "Iniciar sesión",
    "Sin conexión o reglas de 'users' bloqueando la consulta.",
    "Revisar señal y reglas de la colección 'users'.",
  ),
  "ERR-AUTH-002": e(
    "Crear usuario",
    "Falla de conexión/permisos o foto demasiado pesada.",
    "Reintentar; usar una foto más liviana.",
  ),
  "ERR-AUTH-003": e(
    "Cambiar contraseña",
    "Falla de conexión o permisos.",
    "Reintentar con mejor señal.",
  ),
  "ERR-AUTH-004": e(
    "Editar usuario",
    "Falla de conexión/permisos o foto demasiado pesada.",
    "Reintentar; usar una foto más liviana.",
  ),
  "ERR-AUTH-005": e(
    "Eliminar usuario",
    "Falla de conexión o permisos.",
    "Reintentar con mejor señal.",
  ),
  "ERR-AUTH-006": e(
    "Cargar usuarios",
    "Falla de conexión o reglas de 'users'.",
    "Revisar señal y reglas.",
  ),
  "ERR-AUTH-007": e(
    "Crear usuarios iniciales",
    "No se pudieron crear los usuarios base.",
    "Revisar reglas de 'users'.",
  ),
  "ERR-AUTH-008": e(
    "Notificaciones",
    "Falla al leer o escribir notificaciones del vendedor.",
    "No es crítico; revisar reglas de 'notifications_*'.",
  ),

  "ERR-REC-004": e(
    "Abonar a cartera",
    "Error de conexión al registrar el abono.",
    "Verificar en el pedido si el abono quedó guardado antes de reintentar.",
  ),
  "ERR-REC-005": e(
    "Abono FIFO",
    "Falló al aplicar el abono a algún pedido.",
    "Revisar qué pedidos quedaron abonados y repetir solo lo faltante.",
  ),
  "ERR-REC-010": e(
    "Cargar cartera reciente",
    "Falla de conexión o reglas de 'receivables'.",
    "Revisar señal y reglas.",
  ),
  "ERR-REC-011": e(
    "Cargar cartera pendiente",
    "Falla de conexión o reglas de 'receivables'.",
    "Revisar señal y reglas.",
  ),

  "ERR-CLO-001": e(
    "Cuadres",
    "El cuadre ya no existe.",
    "Recargar la lista de cuadres.",
  ),
  "ERR-CLO-002": e(
    "Cuadres",
    "Otra persona ya aprobó o rechazó este cuadre.",
    "Recargar y revisar el estado actual.",
  ),
  "ERR-CLO-003": e(
    "Aprobar cuadre",
    "Falla de conexión o permisos.",
    "Reintentar con mejor señal.",
  ),
  "ERR-CLO-004": e(
    "Cuadres",
    "Falta el motivo obligatorio.",
    "Escribir el motivo.",
  ),
  "ERR-CLO-005": e(
    "Rechazar cuadre",
    "Falla de conexión o permisos.",
    "Reintentar con mejor señal.",
  ),
  "ERR-CLO-006": e(
    "Editar cuadre",
    "Falla de conexión o permisos.",
    "Reintentar con mejor señal.",
  ),

  "ERR-IMG-001": e(
    "Subir imagen",
    "El archivo no es una imagen válida o no se pudo leer.",
    "Elegir otra foto (JPG o PNG).",
  ),

  // ---------- Errores globales (capturados automáticamente) ----------
  "ERR-GLB-001": e(
    "Error inesperado en la pantalla",
    "Un error de JavaScript no controlado.",
    "Revisar el mensaje técnico y la pantalla indicada; reproducir el paso a paso con el usuario.",
  ),
  "ERR-GLB-002": e(
    "Operación asíncrona sin controlar",
    "Una promesa falló sin tener un catch (casi siempre una llamada a Firestore).",
    "Revisar el mensaje técnico; agregar try/catch en el proceso indicado.",
  ),
  "ERR-GLB-003": e(
    "Pantalla rota (render)",
    "Un componente falló al dibujarse y se mostró la pantalla de error.",
    "Revisar el mensaje técnico y el stack; probable dato inesperado (null/undefined).",
  ),

  // ---------- Genéricos ----------
  "ERR-GEN-001": e(
    "Proceso sin identificar",
    "Error sin código asignado.",
    "Revisar el mensaje técnico y la pantalla.",
  ),
};

// Causas por código de error de Firebase/Firestore
export const FIREBASE_CATALOG = {
  "permission-denied": {
    cause: "Las reglas de Firestore rechazaron la operación.",
    fix: "Revisar las reglas de la colección afectada en la consola de Firebase.",
  },
  unavailable: {
    cause: "No hay conexión estable con Firebase (señal débil o sin internet).",
    fix: "Verificar la señal del usuario; reintentar cuando haya conexión.",
  },
  "deadline-exceeded": {
    cause: "La operación tardó demasiado (conexión muy lenta).",
    fix: "Reintentar con mejor señal.",
  },
  "failed-precondition": {
    cause:
      "Falta un índice compuesto en Firestore (o la consulta no es válida).",
    fix: "Abrir el enlace que trae el mensaje técnico y crear el índice.",
  },
  "not-found": {
    cause: "El documento o la colección no existe.",
    fix: "Verificar que el dato no fue eliminado.",
  },
  "already-exists": {
    cause: "El documento ya existía.",
    fix: "Normalmente indica un reintento seguro; no requiere acción.",
  },
  "resource-exhausted": {
    cause: "Se superó una cuota de Firestore.",
    fix: "Revisar el uso y facturación en la consola de Firebase.",
  },
  aborted: {
    cause:
      "La transacción se canceló por conflicto con otra operación simultánea.",
    fix: "Reintentar; Firestore ya reintenta varias veces solo.",
  },
  unauthenticated: {
    cause: "La operación requiere autenticación de Firebase.",
    fix: "Revisar reglas y configuración de autenticación.",
  },
  cancelled: {
    cause: "La operación fue cancelada (la página se cerró o recargó).",
    fix: "No requiere acción.",
  },
  "invalid-argument": {
    cause:
      "Se envió un dato inválido a Firestore (por ejemplo undefined o un documento demasiado grande).",
    fix: "Revisar el dato enviado; los documentos no pueden superar 1 MB (cuidado con fotos en base64).",
  },
};

export const lookupError = (code, firebaseCode) => {
  const entry = ERROR_CATALOG[code];
  const fb = FIREBASE_CATALOG[firebaseCode];
  return {
    process: entry?.process || null,
    cause:
      [entry?.cause, fb?.cause].filter(Boolean).join(" | ") ||
      "Sin causa registrada en el catálogo.",
    fix:
      [entry?.fix, fb?.fix].filter(Boolean).join(" | ") ||
      "Revisar el mensaje técnico.",
  };
};
