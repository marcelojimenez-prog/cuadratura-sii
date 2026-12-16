// Registro de lentitud: para saber qué frena al portal.
// El portal atiende una cosa a la vez: si una tarea pesada (ventas de un agente, cálculo de una cuadratura,
// consulta al SII) ocupa el servidor varios segundos, todas las pantallas esperan. Aquí se anota:
//  - pantalla: cada pedido que tarda más de UMBRAL_PEDIDO_MS (desde que llega hasta que se responde);
//  - tarea:    cada tarea medida con medir() que ocupa el servidor más de UMBRAL_TAREA_MS;
//  - bloqueo:  cada vez que el servidor estuvo ocupado sin poder atender a nadie más de UMBRAL_BLOQUEO_MS,
//              con lo que estaba haciendo en ese momento.
// Se ve en la consola del servidor (líneas "[lento]") y en /api/admin/lentitud (solo administradores).
export const UMBRAL_PEDIDO_MS = 1500;
export const UMBRAL_TAREA_MS = 500;
export const UMBRAL_BLOQUEO_MS = 1000;
const MAXIMO = 500;

const registro = [];
let enCurso = null; // lo que el servidor está haciendo ahora mismo (pedido o tarea), para explicar un bloqueo
const tareasRecientes = []; // tareas largas que terminaron hace poco: explican un bloqueo que se detecta después

function anotar(tipo, detalle, ms) {
  const e = { cuando: new Date().toLocaleString('sv-SE'), tipo, detalle, ms: Math.round(ms) };
  registro.push(e);
  if (registro.length > MAXIMO) registro.shift();
  console.log(`[lento] ${tipo}: ${detalle} (${(ms / 1000).toFixed(1)} s)`);
}

/** Mide una tarea que ocupa el servidor (sincrónica). Si tarda, queda anotada con su etiqueta. */
export function medir(etiqueta, fn) {
  const previo = enCurso;
  enCurso = etiqueta;
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    const ms = performance.now() - t0;
    enCurso = previo;
    if (ms > UMBRAL_TAREA_MS) {
      anotar('tarea', etiqueta, ms);
      tareasRecientes.push({ etiqueta, fin: Date.now(), ms });
      if (tareasRecientes.length > 20) tareasRecientes.shift();
    }
  }
}

/** Middleware de Express: anota los pedidos lentos (y deja dicho qué pedido se está atendiendo). */
export function registrarPedidos(prefijo = '') {
  return (req, res, next) => {
    const t0 = performance.now();
    const etiqueta = () => `${req.method} ${prefijo}${req.path}${req.agente ? ` (agente ${req.agente.sucursal ?? req.agente.id})` : ''}`;
    res.on('finish', () => {
      const ms = performance.now() - t0;
      if (ms > UMBRAL_PEDIDO_MS) anotar('pantalla', `${etiqueta()} → ${res.statusCode}`, ms);
    });
    const previo = enCurso;
    enCurso = etiqueta();
    try {
      next();
    } finally {
      enCurso = previo;
    }
  };
}

/** Vigila que el servidor no quede ocupado: un reloj que debería sonar cada INTERVALO_MS y se atrasa. */
const INTERVALO_MS = 250;
let vigilando = null;
export function vigilarBloqueos() {
  if (vigilando) return;
  let esperado = Date.now() + INTERVALO_MS;
  vigilando = setInterval(() => {
    const ahora = Date.now();
    const atraso = ahora - esperado;
    esperado = ahora + INTERVALO_MS;
    if (atraso <= UMBRAL_BLOQUEO_MS) return;
    // Qué lo ocupó: las tareas largas que terminaron dentro del bloqueo, o lo que estaba en curso
    const desde = ahora - atraso - INTERVALO_MS;
    const culpables = tareasRecientes.filter((t) => t.fin >= desde).map((t) => `${t.etiqueta} ${(t.ms / 1000).toFixed(1)} s`);
    anotar('bloqueo', `el portal no pudo atender a nadie${culpables.length ? `; ocupado con: ${culpables.join(' · ')}` : enCurso ? `; ocupado con: ${enCurso}` : ''}`, atraso);
  }, INTERVALO_MS);
  vigilando.unref?.();
}

/** Lo anotado, lo más reciente primero, con un resumen de lo que más se repite. */
export function lentitud() {
  const porDetalle = new Map();
  for (const e of registro) {
    const k = `${e.tipo}: ${e.detalle.replace(/\d{2}-\d{7}|\d{7,8}-[\dkK]/g, '…').replace(/ → \d+$/, '')}`;
    const x = porDetalle.get(k) ?? { que: k, veces: 0, totalMs: 0, maxMs: 0 };
    x.veces++; x.totalMs += e.ms; x.maxMs = Math.max(x.maxMs, e.ms);
    porDetalle.set(k, x);
  }
  return {
    desde: registro[0]?.cuando ?? null,
    resumen: [...porDetalle.values()].sort((a, b) => b.totalMs - a.totalMs).slice(0, 30),
    ultimos: [...registro].reverse().slice(0, 200),
  };
}

export function _limpiarLentitud() { registro.length = 0; tareasRecientes.length = 0; }
