// Tareas automáticas del portal (para que nadie tenga que actualizar a mano):
//  - Cada 15 minutos, antes que nada: consulta rápida al SII del mes en curso (y del anterior hasta el día 20,
//    que es cuando se declara el IVA) de todas las razones sociales. La revisión de boletas una por una va después, por turnos.
//  - Cada noche: consulta al SII de todos los meses que se cuadran (según la vigencia de los folios
//    de facturas y notas: desde la autorización del CAF vigente más antiguo) y reimporta por red las
//    sucursales que tienen ruta de datos (las que usan el agente envían sus ventas solas).
//  - La revisión nocturna y los meses antiguos nunca consultados avanzan de a poco (unos minutos por
//    ronda), para que con muchos clientes no atrasen la consulta del mes en curso.
// Cada razón social consulta con el certificado de este equipo (si está configurado) o con el suyo
// propio a través de su agente. Se ejecuta de a una tarea, sin bloquear el portal.
// Cada intento fallido queda anotado por mes (la cuadratura muestra el error en vez de "aún no se ha consultado").
import { spawn } from 'node:child_process';
import path from 'node:path';
import { cargarConfig, RAIZ } from './config.js';
import { getDb, rangosCaf, anotarErrorSii } from './db.js';
import { sincronizarEmpresa } from './lib/sii/sincronizar.js';
import { clienteRemoto } from './lib/sii/clientes.js';
import { agenteDisponible } from './lib/sii/remoto.js';
import { mesesACuadrar } from './lib/sii/vigenciaCaf.js';
import { fijarConsultaPeriodo } from './correcciones.js';
import { DIA_PLAZO_IVA } from './lib/cuadratura/resumen.js';

const HORA_NOCTURNA = 3;
// Tiempo por ronda para la revisión nocturna y los meses antiguos (lo que falte sigue en la próxima ronda)
const PRESUPUESTO_MS = 10 * 60 * 1000;
// Un mes antiguo que falló no se reintenta en cada ronda (no debe ocupar la fila una y otra vez)
const HORAS_REINTENTO = 6;
let ocupado = false;
let ultimaNocturna = null;
let ultimaCompleta = 0;
let colaNocturna = []; // meses pendientes de la revisión nocturna: { emp, periodo }
let colaBarrido = [];  // razones sociales pendientes de la revisión completa de boletas (una vez por hora)
let barriendo = false; // la revisión completa corre aparte: nunca bloquea la consulta rápida de cada ronda

const periodo = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const DIAS_REVISION_COMPLETA = 10;
/** Mes en curso, y el anterior hasta el día indicado (revisión completa: 10; consulta rápida: plazo del IVA, 20). */
export function periodosRecientes(ahora = new Date(), hastaDia = DIAS_REVISION_COMPLETA) {
  const lista = [periodo(ahora)];
  if (ahora.getDate() <= hastaDia) lista.unshift(periodo(new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1)));
  return lista;
}

function correr(script, args) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, ['--no-warnings', path.join(RAIZ, 'scripts', script), ...args], { cwd: RAIZ });
    const salida = [];
    p.stdout.on('data', (b) => salida.push(b));
    p.stderr.on('data', (b) => salida.push(b));
    p.on('close', (codigo) => ok({ codigo, salida: Buffer.concat(salida).toString() }));
  });
}

const log = (m) => console.log(`[auto ${new Date().toLocaleString('sv-SE')}] ${m}`);

/** Mensaje de error de una corrida de sincronizar-sii.js (su línea "✗ …", o la última línea con texto). */
export function errorDeSalida(salida, codigo) {
  const lineas = String(salida ?? '').split('\n').map((l) => l.trim()).filter(Boolean).reverse();
  const marcada = lineas.find((l) => l.startsWith('✗'));
  return (marcada ? marcada.replace(/^✗\s*/, '') : lineas[0]) || `terminó con código ${codigo}`;
}

/** Consulta al SII de una razón social en los periodos indicados (local o vía agente). */
async function consultarEmpresa(emp, periodos, conCertificadoLocal, { barrido = true, limite = Infinity } = {}) {
  for (const p of periodos) {
    if (Date.now() > limite) return;
    // Con agente conectado se consulta con el certificado del servidor del cliente; el certificado por red, solo si no hay agente
    if (conCertificadoLocal.has(emp.rut) && !agenteDisponible(emp.rut)) {
      const r = await correr('sincronizar-sii.js', [p, emp.rut, ...(barrido ? [] : ['--rapido'])]);
      log(`SII ${emp.razon_social} ${p}: ${r.codigo === 0 ? 'ok' : `error (código ${r.codigo})`}`);
      if (r.codigo !== 0) console.log(r.salida.split('\n').slice(-8).join('\n'));
      anotarErrorSii(emp.rut, p, r.codigo === 0 ? null : errorDeSalida(r.salida, r.codigo));
    } else if (agenteDisponible(emp.rut)) {
      try {
        await sincronizarEmpresa({ rut: emp.rut, razonSocial: emp.razon_social }, p, clienteRemoto(), () => {}, { barrido });
        log(`SII ${emp.razon_social} ${p} (vía agente): ok`);
        anotarErrorSii(emp.rut, p, null);
      } catch (e) {
        log(`SII ${emp.razon_social} ${p} (vía agente): error ${e.message}`);
        anotarErrorSii(emp.rut, p, e.message);
      }
    }
  }
}

const certificadosLocales = () => new Set(cargarConfig().empresas.filter((e) => e.certificado?.rutaPfx).map((e) => e.rut));
const empresasReales = () => getDb().prepare('SELECT rut, razon_social FROM empresas WHERE es_demo = 0').all();

/** Consulta rápida del mes en curso (y el anterior hasta el plazo del IVA) de todas las razones sociales. */
async function consultarSii() {
  const conCertificadoLocal = certificadosLocales();
  for (const emp of empresasReales()) await consultarEmpresa(emp, periodosRecientes(new Date(), DIA_PLAZO_IVA), conCertificadoLocal, { barrido: false });
}

/** Revisión nocturna: los meses que se cuadran de cada razón social (sin los recientes, que se consultan cada ronda). */
export function armarColaNocturna(empresas, cafsDe, hoy = new Date()) {
  const recientes = new Set(periodosRecientes(hoy));
  return empresas.flatMap((emp) => mesesACuadrar(cafsDe(emp.rut), hoy).filter((p) => !recientes.has(p)).map((p) => ({ emp, periodo: p })));
}

/**
 * Revisión completa de boletas (una por una en la API del SII) del mes en curso. Con clientes de decenas de
 * miles de boletas tarda mucho (incluso más de una ronda), así que corre aparte, una razón social a la vez,
 * sin bloquear la consulta rápida de cada 15 minutos.
 */
function iniciarBarrido() {
  if (barriendo || !colaBarrido.length) return;
  barriendo = true;
  (async () => {
    const conCertificadoLocal = certificadosLocales();
    while (colaBarrido.length) {
      const emp = colaBarrido.shift();
      await consultarEmpresa(emp, periodosRecientes(), conCertificadoLocal, { barrido: true });
    }
  })().catch((e) => log(`Revisión de boletas: error ${e.message}`)).finally(() => { barriendo = false; });
}

/**
 * Saca de la cola el primer mes que se puede consultar ahora. Los de equipos apagados quedan en la cola y se
 * consultan apenas se conectan (muchos locales apagan el equipo en la noche).
 */
export function siguienteDeCola(cola, disponible) {
  const i = cola.findIndex((x) => disponible(x.emp.rut));
  return i < 0 ? null : cola.splice(i, 1)[0];
}

/** Avanza la revisión nocturna hasta el límite de tiempo; lo que falte sigue en la próxima ronda. */
async function avanzarColaNocturna(limite) {
  const conCertificadoLocal = certificadosLocales();
  const disponible = (rut) => conCertificadoLocal.has(rut) || agenteDisponible(rut);
  while (Date.now() <= limite) {
    const x = siguienteDeCola(colaNocturna, disponible);
    if (!x) return true; // nada más que se pueda consultar por ahora
    await consultarEmpresa(x.emp, [x.periodo], conCertificadoLocal);
  }
  return false;
}

const MESES_ANTIGUOS_POR_HORA = 12;
// El Registro de Ventas del SII existe desde mayo de 2017: los meses anteriores no se consultan

/**
 * Meses antiguos (con ventas de Sisgen) que nunca se han consultado al SII: se consultan una vez,
 * de a pocos por ronda y del más nuevo al más antiguo. Los que fallaron se reintentan cada pocas horas.
 */
async function consultarMesesAntiguos(limite) {
  const conCertificadoLocal = certificadosLocales();
  for (const emp of empresasReales()) {
    if (Date.now() > limite) return;
    if (!conCertificadoLocal.has(emp.rut) && !agenteDisponible(emp.rut)) continue;
    const pendientes = getDb().prepare(
      `SELECT DISTINCT d.periodo FROM docs_sisgen d
        WHERE d.rut_emisor = ? AND d.periodo >= '2017-05'
          AND NOT EXISTS (SELECT 1 FROM sii_sincronizaciones s WHERE s.rut_emisor = d.rut_emisor AND s.periodo = d.periodo)
          AND NOT EXISTS (SELECT 1 FROM sii_errores x WHERE x.rut_emisor = d.rut_emisor AND x.periodo = d.periodo
                            AND x.intentado_en > datetime('now', 'localtime', '-${HORAS_REINTENTO} hours'))
        ORDER BY d.periodo DESC LIMIT ?`
    ).all(emp.rut, MESES_ANTIGUOS_POR_HORA).map((r) => r.periodo);
    if (pendientes.length) await consultarEmpresa(emp, pendientes, conCertificadoLocal, { limite });
  }
}

/** Consulta al SII de un solo periodo de una razón social (tras una corrección). */
export async function consultarPeriodo(rut, p) {
  const emp = getDb().prepare('SELECT rut, razon_social FROM empresas WHERE rut = ?').get(rut);
  if (!emp) return;
  log(`Documento corregido en ${emp.razon_social} ${p}: consultando al SII`);
  // Consulta rápida: los documentos corregidos o republicados se verifican uno por uno igual (sin esperar
  // la revisión de todas las boletas del mes, que con mucho volumen tarda varios minutos)
  await consultarEmpresa(emp, [p], certificadosLocales(), { barrido: false });
}

/** Consulta inmediata de todos los meses que se cuadran (al conectarse un agente por primera vez). */
export async function consultarAhora(rut) {
  const emp = getDb().prepare('SELECT rut, razon_social FROM empresas WHERE rut = ?').get(rut);
  if (!emp || !agenteDisponible(rut)) return;
  // Se da tiempo a que el agente envíe primero las ventas de esos meses
  await new Promise((ok) => setTimeout(ok, 5 * 60 * 1000));
  await consultarEmpresa(emp, mesesACuadrar(rangosCaf(rut)), new Set());
}

async function importarPorRed() {
  const cfg = cargarConfig();
  for (const emp of cfg.empresas) {
    // Solo sucursales sin agente instalado (el script las omite); si todas tienen agente, no se corre
    const sinAgente = emp.sucursales?.filter((s) => s.rutaDatos && !getDb().prepare(
      `SELECT 1 FROM agentes a JOIN sucursales x ON x.id = a.sucursal_id WHERE a.activo = 1 AND x.rut_empresa = ? AND x.codigo = ?`
    ).get(emp.rut, s.codigo)) ?? [];
    if (!sinAgente.length) continue;
    for (const p of periodosRecientes()) {
      const r = await correr('importar-sisgen.js', [p, emp.rut]);
      log(`Importación ${emp.razonSocial} ${p}: ${r.codigo === 0 ? 'ok' : `error (código ${r.codigo})`}`);
    }
  }
}

async function tick() {
  if (ocupado) return;
  ocupado = true;
  try {
    // 1. Siempre primero la consulta rápida del mes en curso de TODAS las razones sociales
    await consultarSii();
    // La revisión completa de boletas se arma una vez por hora y corre aparte (no bloquea las rondas)
    if (Date.now() - ultimaCompleta >= 55 * 60 * 1000 && !colaBarrido.length && !barriendo) {
      ultimaCompleta = Date.now();
      colaBarrido = empresasReales();
    }
    iniciarBarrido();
    // 2. A las 3:00 se reimporta por red y se arma la revisión nocturna de todos los meses que se cuadran
    const ahora = new Date();
    const hoy = ahora.toDateString();
    if (ahora.getHours() === HORA_NOCTURNA && ultimaNocturna !== hoy) {
      ultimaNocturna = hoy;
      await importarPorRed();
      colaNocturna = armarColaNocturna(empresasReales(), rangosCaf);
      log(`Revisión nocturna: ${colaNocturna.length} meses por consultar al SII`);
    }
    // 3. Con el tiempo de esta ronda: la revisión nocturna y, terminada esta, los meses antiguos nunca consultados
    const limite = Date.now() + PRESUPUESTO_MS;
    if (await avanzarColaNocturna(limite)) await consultarMesesAntiguos(limite);
  } catch (e) {
    log(`Error: ${e.message}`);
  } finally {
    ocupado = false;
  }
}

/** Inicia las tareas automáticas: primera consulta a los 2 minutos, luego cada 15 minutos. */
export function iniciarProgramador({ minutos = 15 } = {}) {
  fijarConsultaPeriodo(consultarPeriodo);
  log(`Tareas automáticas activas: consulta al SII del mes en curso cada ${minutos} min (revisión completa de boletas cada hora); a las ${HORA_NOCTURNA}:00 todos los meses que se cuadran, de a poco.`);
  setTimeout(tick, 2 * 60 * 1000);
  setInterval(tick, minutos * 60 * 1000);
}
