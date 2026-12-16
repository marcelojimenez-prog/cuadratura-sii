// Documentos corregidos y republicados (p. ej. una boleta "en blanco" que se vuelve a emitir días después):
// cuando llega su XML nuevo, el portal pide al agente las ventas de ese mes al momento y luego consulta
// al SII ese mes, para que el documento aparezca aceptado en minutos y no recién en la revisión nocturna.
const urgentes = new Map(); // agenteId -> Set(periodo)
const timers = new Map();   // 'rut|periodo' -> timeout
const porCorreccion = new Set(); // 'agenteId|periodo' pedidos por un documento corregido (al llegar, se consulta al SII)
const esperas = new Map();  // 'agenteId|periodo' -> [avisar(llegó)] de "Actualizar con el SII", que espera las ventas

let consultar = async () => {};
/** El programador entrega la función que consulta al SII una razón social y periodo. */
export function fijarConsultaPeriodo(fn) { consultar = fn; }

export const ESPERA_SIN_RESPUESTA_MS = 3 * 60 * 1000; // si el agente no reenvía el mes (versión antigua)
export const ESPERA_TRAS_MES_MS = 20 * 1000;

// Después de la primera consulta se vuelve a mirar por si el SII aún no terminaba de procesar el documento
export const REVISIONES_EXTRA_MS = [5 * 60 * 1000, 15 * 60 * 1000];

function programar(rut, periodo, ms, extra = true) {
  const k = `${rut}|${periodo}|${extra ? 'principal' : ms}`;
  clearTimeout(timers.get(k));
  const t = setTimeout(() => {
    timers.delete(k);
    consultar(rut, periodo).catch((e) => console.error(`[corrección] ${rut} ${periodo}: ${e.message}`));
    if (extra) for (const r of REVISIONES_EXTRA_MS) programar(rut, periodo, r, false);
  }, ms);
  t.unref?.();
  timers.set(k, t);
}

/** Llegaron documentos corregidos de estos periodos. */
export function registrarCorreccion(agente, periodos) {
  for (const p of new Set(periodos)) {
    if (!urgentes.has(agente.id)) urgentes.set(agente.id, new Set());
    urgentes.get(agente.id).add(p);
    porCorreccion.add(`${agente.id}|${p}`);
    programar(agente.rut, p, ESPERA_SIN_RESPUESTA_MS);
  }
}

export const ESPERA_TRAS_REENVIO_MS = 30 * 1000;

/**
 * Documentos republicados en Sisgen (su traza trae un Track ID nuevo): sus ventas ya están en el portal, así
 * que se consulta al SII ese mes en seguida (con las revisiones extra por si el SII aún lo está procesando).
 */
export function registrarReenvio(rut, periodos) {
  for (const p of new Set(periodos)) programar(rut, p, ESPERA_TRAS_REENVIO_MS);
}

/** Meses que el agente debe reenviar ya (van en la respuesta de /hola). */
export function mesesUrgentes(agenteId) {
  return [...(urgentes.get(agenteId) ?? [])];
}

export const ESPERA_VENTAS_MS = 3 * 60 * 1000;

/**
 * "Actualizar con el SII": pide a los agentes las ventas de Sisgen del mes al momento (así se ve lo que se
 * eliminó o cambió en Sisgen) y espera a que lleguen, como máximo `maxMs` (un agente antiguo no responde).
 * @returns {Promise<{ pedidas: number, recibidas: number }>}
 */
export async function pedirVentas(agenteIds, periodo, maxMs = ESPERA_VENTAS_MS) {
  const llegadas = await Promise.all([...new Set(agenteIds)].map((id) => new Promise((ok) => {
    if (!urgentes.has(id)) urgentes.set(id, new Set());
    urgentes.get(id).add(periodo);
    const k = `${id}|${periodo}`;
    let listo = false;
    const avisar = (llego) => {
      if (listo) return;
      listo = true;
      clearTimeout(t);
      const lista = (esperas.get(k) ?? []).filter((f) => f !== avisar);
      if (lista.length) esperas.set(k, lista); else esperas.delete(k);
      ok(llego);
    };
    const t = setTimeout(() => avisar(false), maxMs);
    t.unref?.();
    esperas.set(k, [...(esperas.get(k) ?? []), avisar]);
  })));
  return { pedidas: llegadas.length, recibidas: llegadas.filter(Boolean).length };
}

/**
 * El agente envió las ventas de un mes. Avisa a quien las esperaba ("Actualizar con el SII") y, si las pidió
 * un documento corregido, consulta al SII en seguida. Devuelve true en este último caso.
 */
export function mesRecibido(agente, periodo) {
  const k = `${agente.id}|${periodo}`;
  for (const avisar of esperas.get(k) ?? []) avisar(true);
  const s = urgentes.get(agente.id);
  if (!s?.has(periodo)) return false;
  s.delete(periodo);
  if (!porCorreccion.delete(k)) return false;
  programar(agente.rut, periodo, ESPERA_TRAS_MES_MS);
  return true;
}

export function _limpiar() {
  urgentes.clear();
  porCorreccion.clear();
  for (const l of esperas.values()) for (const avisar of l) avisar(false);
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}
