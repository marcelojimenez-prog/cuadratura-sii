// "Actualizar con el SII": consulta al SII pedida desde la pantalla, por el cliente o por el equipo Sisgen
// (p. ej. después de republicar o eliminar un documento, para ver el cambio al momento). Primero pide a los
// agentes conectados las ventas de Sisgen del mes (así se ve lo que se eliminó o cambió en Sisgen) y después
// hace la consulta rápida: el Registro de Ventas del mes y, uno por uno, los documentos con problemas.
import { cargarConfig } from './config.js';
import { getDb, anotarErrorSii } from './db.js';
import { sincronizarEmpresa } from './lib/sii/sincronizar.js';
import { clienteLocal, clienteRemoto } from './lib/sii/clientes.js';
import { agenteDisponible } from './lib/sii/remoto.js';
import { pedirVentas } from './correcciones.js';
import { olvidarResumen } from './lib/cuadratura/resumen.js';

/** Agentes activos de la razón social que se conectaron hace poco (los apagados no se esperan). */
export function agentesConectados(rut) {
  return getDb().prepare(
    `SELECT a.id FROM agentes a JOIN sucursales s ON s.id = a.sucursal_id
      WHERE s.rut_empresa = ? AND a.activo = 1 AND a.ultimo_contacto >= datetime('now', '-3 minutes')`
  ).all(rut).map((a) => a.id);
}

const consultas = new Map(); // 'rut|periodo' -> { inicio, fin, error, resultado }
// Tiempo mínimo entre dos consultas del mismo mes (para no cargar al SII ni al equipo de la sucursal)
export const ESPERA_ENTRE_CONSULTAS_MS = 60 * 1000;

const falla = (status, mensaje) => Object.assign(new Error(mensaje), { status });

/** Con qué se consulta: el agente conectado o, si no hay, el certificado configurado en el servidor. */
function clienteSii(rut) {
  if (agenteDisponible(rut)) return clienteRemoto();
  const cfg = cargarConfig();
  const cert = cfg.empresas.find((e) => e.rut === rut)?.certificado;
  return cert?.rutaPfx ? clienteLocal(cert, cfg.sii?.ambiente ?? 'produccion') : null;
}

/** Estado de la última consulta pedida de ese mes (sin detalles internos del error). */
export function estadoConsulta(rut, periodo) {
  const c = consultas.get(`${rut}|${periodo}`);
  return c ? { enCurso: !c.fin, etapa: c.fin ? null : c.etapa, error: c.error, resultado: c.resultado, ventas: c.ventas ?? null }
    : { enCurso: false, etapa: null, error: null, resultado: null, ventas: null };
}

/** Inicia la consulta en segundo plano. Si ya hay una en curso de ese mes, se sigue esa misma. */
export function iniciarConsulta(rut, periodo, { cliente = clienteSii(rut), ahora = Date.now(), agentes = agentesConectados(rut), pedir = pedirVentas } = {}) {
  const k = `${rut}|${periodo}`;
  const previa = consultas.get(k);
  if (previa && !previa.fin) return previa.promesa;
  if (previa && !previa.error && ahora - previa.fin < ESPERA_ENTRE_CONSULTAS_MS) {
    throw falla(429, 'Este mes se acaba de consultar. Espera un minuto para volver a hacerlo.');
  }
  const emp = getDb().prepare('SELECT rut, razon_social FROM empresas WHERE rut = ?').get(rut);
  if (!emp) throw falla(404, 'Razón social no encontrada');
  if (!cliente) {
    throw falla(409, 'No se puede consultar al SII en este momento: el equipo de la sucursal está apagado o sin conexión, o su certificado digital no está disponible.');
  }
  const c = { inicio: ahora, fin: null, error: null, resultado: null, etapa: agentes.length ? 'ventas' : 'sii', ventas: null };
  consultas.set(k, c);
  c.promesa = (agentes.length ? pedir(agentes, periodo) : Promise.resolve(null))
    .then((v) => { c.ventas = v; c.etapa = 'sii'; })
    .then(() => sincronizarEmpresa({ rut, razonSocial: emp.razon_social }, periodo, cliente, () => {}, { barrido: false }))
    .then((r) => { c.resultado = r; anotarErrorSii(rut, periodo, null); })
    .catch((e) => {
      console.error(`[consulta SII] ${rut} ${periodo}: ${e.message}`);
      c.error = 'El SII no respondió la consulta. Inténtalo de nuevo en unos minutos.';
      anotarErrorSii(rut, periodo, e.message);
    })
    .finally(() => { c.fin = Date.now(); olvidarResumen(rut, periodo); });
  return c.promesa;
}
