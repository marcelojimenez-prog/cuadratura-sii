// Cuadratura completa y resúmenes por razón social / cliente para las pantallas del portal.
import {
  docsSisgen, docsSii, rangosCaf, xmlOtrosMeses, xmlOtrosMesesPorSucursal, resumenSii, sincronizacionSii, errorSii, foliosExternos, huellaDatos,
  sucursalesConLectura, ultimoFolioUsado, registradosEnOtroMes, registradosEnSuMes, enBlancoConSiiEnSuMes, enviosSii, resultadosEnvioPeriodo, respaldosDocumentos,
  foliosEnOtrosPeriodos, ultimaVentaSucursales, listarEmpresas, sucursalesConAgenteActivo,
} from '../../db.js';
import { medir } from '../../lentitud.js';
import { TIPOS_A_CUADRAR, NOMBRES_SII } from '../sisgen/tipos.js';
import { alertasVencimiento, marcarFoliosVencidos, marcarDocumentosVencidos } from '../sii/vigenciaCaf.js';
import { cuadrar } from './motor.js';
import { quitarSucursalesRepetidas, alertaRepetida } from './sucursalesRepetidas.js';
import { estadoAgente } from '../../agentes.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (p) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const fechaCl = (f) => (f ? f.split('-').reverse().join('-') : '');

/**
 * Completa una alerta "emitidos en otro mes" con lo registrado en Sisgen en ese otro mes: mes, fechas,
 * sucursal y monto. La fecha del nombre del XML es cuando se generó, no la del documento
 * (p. ej. notas de crédito del 31-10 generadas el 01-11), así que se prefiere la de Sisgen.
 */
export function detallarOtroMes(a, filas) {
  if (!filas.length) {
    a.motivo = `Hay XML de ${a.folioHasta ? 'estos folios' : 'este folio'} en la carpeta de un mes vecino ` +
      `(generado${a.folioHasta ? 's' : ''} el ${fechaCl(a.fechaDesde)}), pero no están en las ventas de Sisgen de ese mes`;
    return a;
  }
  const periodos = [...new Set(filas.map((f) => f.periodo))].sort();
  const fechas = filas.map((f) => f.fecha).filter(Boolean).sort();
  const sucursales = [...new Set(filas.map((f) => f.sucursal))];
  const n = new Set(filas.map((f) => f.folio)).size;
  const total = a.folioHasta ? a.folioHasta - a.folio + 1 : 1;
  const generado = a.fechaDesde;
  a.periodoOrigen = periodos[0];
  a.fechaDesde = fechas[0] ?? a.fechaDesde;
  a.fechaHasta = fechas.at(-1) ?? a.fechaHasta;
  a.sucursal = sucursales.join(', ');
  a.monto = filas.reduce((s, f) => s + (f.total || 0), 0);
  // Todos los folios están en las ventas de Sisgen de otro mes: está todo en orden, no es una alerta
  a.explicado = n === total;
  const fechaTxt = a.fechaDesde === a.fechaHasta ? `con fecha ${fechaCl(a.fechaDesde)}` : `con fechas del ${fechaCl(a.fechaDesde)} al ${fechaCl(a.fechaHasta)}`;
  a.motivo = `${total === 1 ? 'Está' : 'Están'} en las ventas de ${periodos.map(nombreMes).join(' y ')}, ${fechaTxt}` +
    (n < total ? ` (${n} de ${total} folios)` : '') +
    (generado && generado.slice(0, 7) !== a.fechaDesde.slice(0, 7) ? `. El XML se generó el ${fechaCl(generado)}` : '') + ': no faltan';
  return a;
}

/** Resultado completo de cuadratura de una razón social en un periodo. */
/** Cuadratura completa de una razón social en un mes (medida: con meses grandes ocupa al servidor un rato). */
export function calcularCuadratura(rut, periodo) {
  return medir(`cuadratura ${rut} ${periodo}`, () => calcularCuadraturaSinMedir(rut, periodo));
}

function calcularCuadraturaSinMedir(rut, periodo) {
  const sinc = sincronizacionSii(rut, periodo);
  const otrosMeses = xmlOtrosMeses(rut, periodo);
  const respaldos = respaldosDocumentos(rut);
  const ajustados = ajustarOtrosMeses(rut, periodo, docsSisgen(rut, periodo), otrosMeses, xmlOtrosMesesPorSucursal(rut, periodo))
    .map((d) => ((d.en_blanco || d.sin_xml) && respaldos.has(`${d.tipo_sisgen}-${d.folio}`) ? { ...d, respaldo: { ...respaldos.get(`${d.tipo_sisgen}-${d.folio}`), tipoSisgen: d.tipo_sisgen } } : d));
  // La misma sucursal conectada dos veces: sus documentos idénticos se cuentan una sola vez
  const { docs, repetidas } = quitarSucursalesRepetidas(ajustados, sucursalesConAgenteActivo(rut));
  const resultado = cuadrar(docs, docsSii(rut, periodo), {
    // Los folios (CAF) de la copia son de la sucursal que se conserva
    rangos: rangosCaf(rut).map((r) => { const c = repetidas.find((x) => x.sucursal === r.sucursal); return c ? { ...r, sucursal: c.original } : r; }),
    xmlOtrosMeses: otrosMeses,
    resumenSii: resumenSii(rut, periodo),
    foliosExternos: foliosExternos(rut, periodo),
    envios: enviosSii(rut, periodo),
    resultadosEnvio: resultadosEnvioPeriodo(rut, periodo),
    // Con el RCV sincronizado, todo tipo tributario se considera consultado al SII
    ...(sinc ? { tiposConsultados: TIPOS_A_CUADRAR } : {}),
  });
  resultado.alertas.push(...repetidas.map(alertaRepetida));
  for (const a of resultado.alertas) {
    if (a.codigo === 'FOLIO_OTRO_MES') detallarOtroMes(a, foliosEnOtrosPeriodos(rut, a.tipoSii, a.folio, a.folioHasta ?? a.folio, periodo));
  }
  // Folios que se saltan en este mes porque están en las ventas de otro mes (p. ej. notas de crédito del 31 con
  // XML del día 1): no faltan y no hay nada que revisar. Solo queda el aviso si algo no calza (no están en Sisgen).
  resultado.alertas = resultado.alertas.filter((a) => !(a.codigo === 'FOLIO_OTRO_MES' && a.explicado));
  const hoy = new Date();
  const cafs = rangosCaf(rut);
  // Facturas/notas no recibidas por el SII con el CAF vencido: hay que anular el folio
  marcarFoliosVencidos(resultado.alertas, cafs, hoy);
  marcarDocumentosVencidos(resultado.documentos, cafs, hoy);
  // En el mes en curso se avisa de folios de facturas/notas por vencer (o vencidos) sin usar
  if (periodo === `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`) {
    resultado.alertas.push(...alertasVencimiento(cafs, (t, d, h) => ultimoFolioUsado(rut, t, d, h), NOMBRES_SII, hoy));
  }
  // Ventas de sucursales (o equipos) que no están conectados al portal: el SII tiene documentos cuyos folios
  // no son de ningún CAF de las sucursales del portal. No son errores del cliente: se muestran como aviso
  const ventasNoConectadas = marcarVentasNoConectadas(resultado.alertas, cafs);
  // Sucursales que aún no envían sus ventas del mes: mientras falten, el total del mes no se compara con el SII
  // (una diferencia grande por una sucursal sin sincronizar solo asusta al cliente)
  // (la copia de una sucursal repetida ya no envía nada: no se espera)
  const sucursalesPendientes = sucursalesSinVentas(rut, periodo, hoy).filter((x) => !repetidas.some((r) => r.sucursal === x.nombre));
  if (sucursalesPendientes.length) {
    const nombres = listaNombres(sucursalesPendientes.map((x) => x.nombre));
    for (const a of resultado.alertas) {
      if (a.codigo !== 'RESUMEN_DIFERENTE') continue;
      Object.assign(a, {
        codigo: 'RESUMEN_PENDIENTE', nivel: 'baja', titulo: 'Total del mes pendiente', monto: null,
        motivo: `Se comparará con el SII cuando lleguen las ventas de ${nombres}`,
      });
    }
  }
  // Ventas posteriores a la última consulta al SII (p. ej. las de hoy en la tarde): Sisgen tiene más documentos
  // solo porque el SII se consultó antes. No es alerta: se comparan en la próxima consulta
  if (sinc) {
    const dia = sinc.consultado_en.slice(0, 10);
    for (const a of resultado.alertas) {
      if (a.codigo !== 'RESUMEN_DIFERENTE' || !(a.sisgenDocs > a.siiDocs)) continue;
      const desde = docs.filter((d) => d.tipo_sii === a.tipoSii && d.fecha >= dia).length;
      if (a.sisgenDocs - a.siiDocs > desde) continue;
      Object.assign(a, {
        codigo: 'RESUMEN_PENDIENTE', nivel: 'baja', titulo: 'Total del mes pendiente', monto: null,
        motivo: `Hay ventas posteriores a la última consulta al SII (${fechaCl(dia)} a las ${sinc.consultado_en.slice(11, 16)}): se comparan en la próxima consulta`,
      });
    }
  }
  // Error del último intento de consulta, solo si es posterior a la última consulta buena
  const err = errorSii(rut, periodo);
  const siiError = err && (!sinc || err.intentado_en > sinc.consultado_en) ? { mensaje: err.error, en: err.intentado_en } : null;
  return {
    rut, periodo, siiConsultadoEn: sinc?.consultado_en ?? null, siiError, sucursalesPendientes, ventasNoConectadas,
    plazoIva: plazoIva(periodo), declarado: mesDeclarado(periodo, hoy), ...resultado,
  };
}

// ---------- Plazo del IVA ----------
// El IVA de un mes se declara y paga (F29) hasta el día 20 del mes siguiente. Hasta esa fecha las alertas
// son lo importante (aún se puede corregir); después el mes queda "declarado" y, para el cliente, sus
// alertas son solo informativas (corregir significaría rectificar el F29).
export const DIA_PLAZO_IVA = 20;

/** Fecha límite (YYYY-MM-DD) para declarar el IVA del periodo. */
export function plazoIva(periodo) {
  const [a, m] = periodo.split('-').map(Number);
  const sig = new Date(a, m, DIA_PLAZO_IVA);
  return sig.toLocaleDateString('sv-SE');
}

/** true si ya pasó el plazo del IVA del periodo. */
export const mesDeclarado = (periodo, hoy = new Date()) => hoy.toLocaleDateString('sv-SE') > plazoIva(periodo);

/** Mes con que abre el inicio: hasta el día 20 el anterior (el que hay que declarar), si tiene ventas. */
export function periodoPorDefecto(e, hoy = new Date()) {
  const anterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1).toLocaleDateString('sv-SE').slice(0, 7);
  if (!mesDeclarado(anterior, hoy) && e.periodos.includes(anterior)) return anterior;
  return e.ultimoPeriodoSisgen ?? e.periodos[0] ?? null;
}

/**
 * Documentos que el SII tiene y Sisgen no, con folio fuera de los CAF de las sucursales del portal, y totales
 * del mes que no cuadran porque el SII recibió folios de CAF que no son de ninguna sucursal: son ventas de
 * sucursales sin conectar (o de otro equipo). Pasan a aviso informativo. Devuelve true si hubo alguno.
 */
export function marcarVentasNoConectadas(alertas, cafs) {
  const enCaf = (tipo, folio) => cafs.some((c) => c.tipo_sii === tipo && folio >= c.desde && folio <= c.hasta);
  const tiposFuera = new Set(alertas.filter((a) => a.codigo === 'FOLIOS_FUERA_DE_SISGEN').map((a) => a.tipoSii));
  let hubo = false;
  for (const a of alertas) {
    if (a.codigo === 'SOLO_EN_SII' && a.folio != null && !enCaf(a.tipoSii, a.folio)) {
      Object.assign(a, {
        nivel: 'baja', titulo: 'Emitido fuera de las sucursales conectadas',
        motivo: 'El SII lo tiene, pero su folio no es de ningún CAF de las sucursales conectadas al portal: se emitió en otra sucursal o equipo',
      });
      hubo = true;
    } else if (a.codigo === 'RESUMEN_DIFERENTE' && a.siiDocs > a.sisgenDocs && tiposFuera.has(a.tipoSii)) {
      Object.assign(a, {
        codigo: 'RESUMEN_PENDIENTE', nivel: 'baja', titulo: 'Total del mes pendiente', monto: null,
        motivo: 'El SII tiene ventas con folios que no son de ninguna sucursal conectada al portal: se comparará cuando estén todas conectadas',
      });
      hubo = true;
    }
  }
  return hubo;
}

const DIAS_TOLERANCIA = 2; // un local puede cerrar el domingo o un feriado
const ymd = (d) => d.toLocaleDateString('sv-SE');
const listaNombres = (n) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} y ${n.at(-1)}` : n[0]);

/**
 * Sucursales que vendían (en este mes o los 2 anteriores) pero cuya última venta recibida es anterior al
 * final del mes (o a hoy, si es el mes en curso), con 2 días de tolerancia.
 */
export function sucursalesSinVentas(rut, periodo, hoy = new Date()) {
  const [a, m] = periodo.split('-').map(Number);
  const desde = ymd(new Date(a, m - 3, 1)).slice(0, 7);
  const finMes = new Date(a, m, 0);
  const limite = new Date(Math.min(finMes, hoy));
  limite.setDate(limite.getDate() - DIAS_TOLERANCIA);
  const corte = ymd(limite);
  return ultimaVentaSucursales(rut, desde, periodo)
    .filter((x) => x.ultima_venta < corte)
    .map((x) => ({ nombre: x.nombre, ultimaVenta: x.ultima_venta }));
}

/**
 * Documentos regenerados en otro mes (p. ej. una factura de octubre cuyo XML se generó en noviembre):
 *  - registrado "sin XML" en este mes, pero con XML en la carpeta de un mes vecino -> sí tiene XML;
 *  - "en blanco" en este mes (solo hay XML), pero registrado en Sisgen en otro mes -> es de ese
 *    otro mes y no se cuenta aquí;
 *  - guardado en las tablas de este mes con fecha de otro mes, y registrado también en el mes de su
 *    fecha -> el documento es de ese mes y aquí no se cuenta;
 *  - "en blanco" aquí con fecha de otro mes, y el SII lo tiene recibido en el mes de su fecha -> se
 *    cuadra en ese mes (allí aparece como "está en el SII") y aquí no se cuenta.
 */
export function ajustarOtrosMeses(rut, periodo, docs, otrosMeses, xmlPorSucursal = null) {
  // El XML del otro mes tiene que ser de la MISMA sucursal: si es de otra, es otro documento con ese folio (p. ej.
  // el de la sucursal dueña del CAF cuando esta sucursal intentó usar su folio sin timbrarlo)
  const tieneXmlOtroMes = (d) => (xmlPorSucursal && d.sucursal_id != null
    ? xmlPorSucursal.has(`${d.sucursal_id}|${d.tipo_sii}-${d.folio}`) : otrosMeses.has(`${d.tipo_sii}-${d.folio}`));
  const blancos = docs.filter((d) => d.en_blanco && d.tipo_sii).map((d) => `${d.tipo_sii}-${d.folio}`);
  const deOtroMes = registradosEnOtroMes(rut, periodo, blancos);
  const enSuMes = registradosEnSuMes(rut, periodo, docs);
  const blancoConSii = enBlancoConSiiEnSuMes(rut, periodo, docs);
  return docs
    .filter((d) => !blancoConSii.has(`${d.tipo_sii}-${d.folio}`))
    .filter((d) => !(d.en_blanco && deOtroMes.has(`${d.tipo_sii}-${d.folio}`)))
    .filter((d) => !(d.fecha && d.fecha.slice(0, 7) !== periodo && enSuMes.has(`${d.tipo_sii}-${d.folio}`)))
    .map((d) => (d.sin_xml && tieneXmlOtroMes(d) ? { ...d, sin_xml: 0 } : d));
}

// Con 150 clientes no se puede recalcular todo en cada visita: el resumen se guarda en memoria
// y se recalcula solo cuando cambian los datos de esa razón social y periodo.
const cache = new Map();

/** Cifras del periodo de una razón social (lo que muestran la tabla de clientes y la ficha). */
/** Alertas principales (igual que esDeDocumento en Alertas.jsx): no las de rangos de folios ni las informativas. */
export const esPrincipal = (a) => a.codigo === 'RESUMEN_DIFERENTE' || (a.nivel !== 'baja' && a.folio != null && !a.folioHasta
  && !['SALTO_FOLIO', 'FOLIO_OTRO_MES', 'FOLIOS_FUERA_DE_SISGEN'].includes(a.codigo));

// Con decenas de agentes enviando datos, casi siempre hay algo nuevo y recalcular al abrir la pantalla la hacía
// esperar varios segundos. Ahora se muestra al instante lo último calculado y, si llegaron datos nuevos, se
// recalcula por detrás (una razón social a la vez): la próxima visita ya lo ve. Los datos se revisan como
// máximo cada REVISAR_CADA_MS. Solo la primera vez (sin nada calculado) se espera el cálculo.
const REVISAR_CADA_MS = 30 * 1000;
const porRecalcular = new Set(); // 'rut|periodo'
let recalculando = false;

export function resumenPeriodo(rut, periodo, { alInstante = true } = {}) {
  const clave = `${rut}|${periodo}`;
  const enCache = cache.get(clave);
  const ahora = Date.now();
  if (enCache && alInstante && ahora - enCache.revisado < REVISAR_CADA_MS) return enCache.valor;
  const huella = huellaDatos(rut, periodo);
  if (enCache?.huella === huella) { enCache.revisado = ahora; return enCache.valor; }
  if (enCache && alInstante) {
    enCache.revisado = ahora;
    recalcularDespues(rut, periodo);
    return enCache.valor;
  }
  const valor = calcularResumen(rut, periodo);
  cache.set(clave, { huella, valor, revisado: ahora });
  return valor;
}

/** Recalcula por detrás (sin que nadie espere) el resumen de una razón social y mes. */
export function recalcularDespues(rut, periodo) {
  porRecalcular.add(`${rut}|${periodo}`);
  if (!recalculando) siguienteRecalculo();
}

function siguienteRecalculo() {
  const clave = porRecalcular.values().next().value;
  if (!clave) { recalculando = false; return; }
  recalculando = true;
  porRecalcular.delete(clave);
  // Una pausa entre cada una: entremedio el servidor atiende las pantallas que estén esperando
  const t = setTimeout(() => {
    const [rut, periodo] = clave.split('|');
    try {
      const huella = huellaDatos(rut, periodo); // antes de calcular: si algo llega mientras tanto, se recalcula de nuevo
      cache.set(clave, { huella, valor: calcularResumen(rut, periodo), revisado: Date.now() });
    } catch (e) {
      console.error(`[resumen] ${clave}: ${e.message}`);
    }
    siguienteRecalculo();
  }, 50);
  t.unref?.();
}

/** Olvida lo calculado (p. ej. después de "Actualizar con el SII", para que la pantalla muestre lo nuevo). */
export function olvidarResumen(rut, periodo = null) {
  if (periodo) cache.delete(`${rut}|${periodo}`);
  else for (const k of cache.keys()) if (k.startsWith(`${rut}|`)) cache.delete(k);
}

/** Al encender el servidor: deja calculado lo que muestran el inicio y "Qué revisar" de cada razón social. */
export function precalcularResumenes() {
  try {
    for (const e of listarEmpresas()) {
      for (const p of new Set([periodoPorDefecto(e), e.ultimoPeriodoSisgen ?? e.periodos[0]])) {
        if (p && e.periodos.includes(p)) recalcularDespues(e.rut, p);
      }
    }
  } catch (e) {
    console.error(`[resumen] precálculo: ${e.message}`);
  }
}

function calcularResumen(rut, periodo) {
  const c = calcularCuadratura(rut, periodo);
  return {
    siiConsultadoEn: c.siiConsultadoEn,
    siiError: c.siiError,
    documentos: c.resumen.documentos,
    montoTotal: c.resumen.montoTotal,
    ok: c.resumen.porEstado.OK,
    sinVerificar: c.resumen.porEstado.SIN_VERIFICAR,
    conProblemas: c.resumen.documentos - c.resumen.porEstado.OK - c.resumen.porEstado.SIN_VERIFICAR,
    urgentes: c.alertas.filter((a) => a.nivel === 'alta').length,
    alertas: c.alertas.filter((a) => a.nivel !== 'baja').length,
    // Lo mismo que cuenta la pestaña "Qué revisar": documentos con problemas y el total del mes que no cuadra
    porRevisar: c.alertas.filter(esPrincipal).length,
  };
}

/** Estado de una razón social en el periodo pedido (o en su último periodo con datos). */
export function estadoEmpresa(e, periodo = null, { porDefecto = false } = {}) {
  const p = periodo ?? (porDefecto ? periodoPorDefecto(e) : e.ultimoPeriodoSisgen ?? e.periodos[0] ?? null);
  const base = {
    rut: e.rut, razonSocial: e.razonSocial, cliente: e.cliente, esDemo: e.esDemo, sucursales: e.sucursales.length, periodo: p,
    ...(p ? { plazoIva: plazoIva(p), declarado: mesDeclarado(p) } : {}),
  };
  if (!p || !e.periodos.includes(p)) return { ...base, sinDatos: true };
  return { ...base, ...resumenPeriodo(e.rut, p) };
}

// Gravedad para ordenar: primero lo urgente, al final lo que cuadra
export const GRAVEDAD = { urgente: 0, revisar: 1, sinVerificar: 2, sinSii: 3, sinDatos: 4, ok: 5 };
export function gravedadEmpresa(x) {
  if (x.sinDatos) return 'sinDatos';
  // Sin consulta al SII la cuadratura no está hecha: sus "alertas" no son confiables todavía
  if (!x.siiConsultadoEn && !x.esDemo) return 'sinSii';
  if (x.urgentes) return 'urgente';
  if (x.alertas) return 'revisar';
  // Mes cerrado con documentos que el SII no ha confirmado (p. ej. no se pudo consultar porque el certificado
  // venció): no se puede decir que "todo cuadra"
  if (x.sinVerificar > 0 && x.periodo && x.periodo < new Date().toLocaleDateString('sv-SE').slice(0, 7)) return 'sinVerificar';
  return 'ok';
}

/** Número del RUT sin dígito verificador (para ordenar de menor a mayor). */
export const numeroRut = (rut) => Number(String(rut).split('-')[0].replace(/\D/g, '')) || 0;

const HORAS_DESACTUALIZADA = 48;

/** Sucursales con la fecha de su última lectura y si están desactualizadas. */
export function sucursalesEstado(rut, ahora = Date.now()) {
  return sucursalesConLectura(rut).map((s) => {
    const ms = s.ultima_lectura ? Date.parse(s.ultima_lectura.replace(' ', 'T') + 'Z') : null;
    const ag = estadoAgente(s.id);
    return {
      id: s.id, codigo: s.codigo, nombre: s.nombre, ultimaLectura: s.ultima_lectura, ultimoPeriodo: s.ultimo_periodo,
      desactualizada: !ms || ahora - ms > HORAS_DESACTUALIZADA * 3600e3,
      agente: ag && { activo: !!ag.activo, ultimoContacto: ag.ultimo_contacto, version: ag.version, equipo: ag.equipo, error: ag.ultimo_error, historial: ag.historial },
    };
  });
}

/** Une los estados de varias razones sociales en una fila de cliente. */
export function filaCliente(cliente, estados, sucursales) {
  const conDatos = estados.filter((x) => !x.sinDatos);
  const suma = (k, lista = conDatos) => lista.reduce((s, x) => s + (x[k] ?? 0), 0);
  const consultadas = conDatos.filter((x) => x.siiConsultadoEn || x.esDemo); // sin SII las alertas no cuentan
  const gravedades = estados.map(gravedadEmpresa);
  const peor = gravedades.length ? gravedades.reduce((a, g) => (GRAVEDAD[g] < GRAVEDAD[a] ? g : a)) : 'sinDatos';
  const lecturas = sucursales.map((s) => s.ultimaLectura).filter(Boolean).sort();
  const ruts = estados.map((x) => x.rut).sort((a, b) => numeroRut(a) - numeroRut(b));
  return {
    ...cliente,
    ruts,
    rutMenor: ruts[0] ?? null,
    razones: estados.length,
    sucursales: sucursales.length,
    sucursalesDesactualizadas: sucursales.filter((s) => s.desactualizada).length,
    // La lectura más antigua: si una sucursal dejó de conectarse, se nota aquí
    lecturaMasAntigua: sucursales.some((s) => !s.ultimaLectura) ? null : lecturas[0] ?? null,
    documentos: suma('documentos'),
    montoTotal: suma('montoTotal'),
    ok: suma('ok'),
    urgentes: suma('urgentes', consultadas),
    alertas: suma('alertas', consultadas),
    conProblemas: suma('conProblemas', consultadas),
    sinSii: estados.filter((x) => !x.sinDatos && !x.siiConsultadoEn && !x.esDemo).length,
    estado: peor,
  };
}
