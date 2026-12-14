// "Actualizar con el SII": consulta al SII pedida desde la pantalla, por el cliente o por el equipo Sisgen
// (p. ej. después de republicar un documento, para ver el cambio al momento). Es la consulta rápida: el
// Registro de Ventas del mes y, uno por uno, los documentos que el portal muestra con problemas.
import { cargarConfig } from './config.js';
import { getDb, anotarErrorSii } from './db.js';
import { sincronizarEmpresa } from './lib/sii/sincronizar.js';
import { clienteLocal, clienteRemoto } from './lib/sii/clientes.js';
import { agenteDisponible } from './lib/sii/remoto.js';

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
  return c ? { enCurso: !c.fin, error: c.error, resultado: c.resultado } : { enCurso: false, error: null, resultado: null };
}

/** Inicia la consulta en segundo plano. Si ya hay una en curso de ese mes, se sigue esa misma. */
export function iniciarConsulta(rut, periodo, { cliente = clienteSii(rut), ahora = Date.now() } = {}) {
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
  const c = { inicio: ahora, fin: null, error: null, resultado: null };
  consultas.set(k, c);
  c.promesa = sincronizarEmpresa({ rut, razonSocial: emp.razon_social }, periodo, cliente, () => {}, { barrido: false })
    .then((r) => { c.resultado = r; anotarErrorSii(rut, periodo, null); })
    .catch((e) => {
      console.error(`[consulta SII] ${rut} ${periodo}: ${e.message}`);
      c.error = 'El SII no respondió la consulta. Inténtalo de nuevo en unos minutos.';
      anotarErrorSii(rut, periodo, e.message);
    })
    .finally(() => { c.fin = Date.now(); });
  return c.promesa;
}
