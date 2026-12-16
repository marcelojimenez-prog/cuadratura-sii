// Sincronización con el SII de una razón social en un periodo (solo consultas):
//   1. Registro de Ventas (resumen + detalle)
//   2. Boletas: verificación una a una en la API oficial (las sospechosas en cada consulta; en la revisión
//      completa, todas las que aún no se han confirmado, cada una una sola vez)
//   3. Boletas emitidas fuera de Sisgen (folios fuera de los CAF de las sucursales)
//   4. Facturas, notas y guías que el SII entrega solo como total: estado de cada una (QueryEstDte)
// Las consultas pasan por un "cliente SII": local (certificado configurado en este equipo) o
// remoto (el agente del cliente consulta con SU certificado, que nunca sale de su servidor).
import {
  guardarEmpresa, guardarSincronizacionRcv, boletasSospechosas, guardarDocsSii, rangosCaf, conteoSisgenPorTipo,
  reemplazarFoliosExternos, boletasConProblemaApi, docsParaConsultarEstado, borrarConsultasDeIntentos,
  boletasReenviadas, boletasSinVerificar, marcarBoletasVerificadas,
} from '../../db.js';
import { intentosSinTimbre } from '../cuadratura/motor.js';
import { calcularCuadratura } from '../cuadratura/resumen.js';
import { verificarBoletas } from './verificacionBoletas.js';
import { huecosCaf, detectarFoliosExternos, existenciaDesdeCodigo } from './foliosExternos.js';
import { estadoDesdeApi } from './boletas.js';
import { estadoDesdeQuery } from './estadoDte.js';

// Boletas nuevas con problema que se verifican como máximo por consulta (las demás siguen en la próxima)
const MAX_MOSTRADAS = 500;

/**
 * Boletas que el portal muestra como no recibidas, rechazadas o sin XML por lo que informó Sisgen (p. ej. sin
 * Track ID) y que aún no se le han preguntado al SII: si se republicaron, el SII ya las tiene y la alerta se va.
 */
function boletasMostradasConProblema(rut, periodo) {
  return calcularCuadratura(rut, periodo).documentos
    .filter((d) => [39, 41].includes(d.tipoSii) && d.tipoSisgen && !d.consultadoEn
      && (d.estado === 'FALTA_EN_SII' || d.estado === 'RECHAZADO' || d.sinXml))
    .slice(0, MAX_MOSTRADAS)
    .map((d) => ({ tipo_sii: d.tipoSii, folio: d.folio, fecha: d.fecha, total: d.montoSisgen, rut_receptor: d.rutReceptor,
      sin_xml: d.sinXml ? 1 : 0, sucursal: d.sucursal }));
}

/**
 * @param {{ rut, razonSocial }} emp
 * @param {string} periodo YYYY-MM
 * @param {{ rcvResumen, rcvDetalle, estadoBoleta }} cliente
 * @param {(m:string)=>void} [log]
 * @returns {Promise<{ verificadas:number, conProblema:number, sinRespuesta:number }>} boletas con problema preguntadas una por una
 */
export async function sincronizarEmpresa(emp, periodo, cliente, log = console.log, { barrido = true } = {}) {
  guardarEmpresa({ rut: emp.rut, razonSocial: emp.razonSocial });
  const resumen = await cliente.rcvResumen(emp.rut, periodo);
  const detalle = [];
  for (const r of resumen) {
    const linea = `  ${String(r.tipoSii).padStart(3)} ${r.nombre.padEnd(42)} ${String(r.totDoc).padStart(6)} docs  $${Math.round(r.montoTotal).toLocaleString('es-CL')}`;
    if (r.tipoIngreso === 'RESUMEN') {
      log(`${linea}  (resumen)`);
      continue;
    }
    let docs;
    try {
      docs = await cliente.rcvDetalle(emp.rut, periodo, r.tipoSii);
    } catch (e) {
      // Con mucho volumen el SII no entrega el detalle en línea ("debe ser de forma diferida", código 99):
      // ese tipo se cuadra con los totales del resumen en vez de documento a documento
      if (!/\b99\b|diferida/i.test(e.message)) throw e;
      r.tipoIngreso = 'RESUMEN';
      log(`${linea}  (solo totales: el SII exige descarga diferida del detalle)`);
      continue;
    }
    detalle.push(...docs);
    log(`${linea}  (detalle: ${docs.length})`);
  }
  guardarSincronizacionRcv(emp.rut, periodo, resumen, detalle);
  log(`  ✓ RCV guardado: ${resumen.length} tipos, ${detalle.length} documentos con detalle`);

  // ---- Boletas: verificación una a una en la API oficial de boletas ----
  const consultar = async (b) => {
    if (!b.fecha) return { codigo: null, descripcion: 'sin fecha' };
    for (let intento = 1; ; intento++) {
      try {
        const r = await cliente.estadoBoleta({
          rutEmisor: emp.rut, tipoSii: b.tipo_sii, folio: b.folio, fecha: b.fecha, monto: b.total, rutReceptor: b.rut_receptor,
        });
        if (r.http >= 500 && intento < 3) throw new Error(`HTTP ${r.http}`);
        return { codigo: r.respuesta?.codigo ?? `HTTP ${r.http}`, descripcion: r.respuesta?.descripcion };
      } catch (e) {
        if (intento >= 3) return { codigo: null, descripcion: e.message };
        await new Promise((res) => setTimeout(res, 2000 * intento));
      }
    }
  };
  /**
   * Guarda resultados: problemas siempre; DOK solo si la boleta ya estaba marcada (se corrige). Toda boleta DOK
   * queda anotada como confirmada, para no volver a consultarla. Un error HTTP no es una respuesta del SII: la
   * boleta se vuelve a consultar en la próxima revisión.
   */
  const guardarResultados = (resultados, marcadas) => {
    const filas = [];
    marcarBoletasVerificadas(emp.rut, resultados.filter((x) => x.codigo === 'DOK').map((x) => x.boleta));
    for (const { boleta: b, codigo, descripcion } of resultados) {
      if (!codigo || /^HTTP\b/.test(codigo)) continue;
      if (codigo === 'DOK' && !marcadas.has(`${b.tipo_sii}-${b.folio}`)) continue;
      const { estado, motivo } = estadoDesdeApi(codigo, descripcion);
      filas.push({ rutEmisor: emp.rut, periodo, tipoSii: b.tipo_sii, folio: b.folio, fecha: b.fecha,
        rutReceptor: b.rut_receptor, total: estado === 'NO_RECIBIDO' ? 0 : b.total, estado, motivo, fuente: 'API_BOLETA' });
      if (codigo !== 'DOK') log(`    · ${b.sucursal ?? ''} boleta ${b.tipo_sii}-${b.folio} (${b.fecha}, $${b.total}): ${codigo} ${descripcion ?? ''}`);
    }
    guardarDocsSii(filas);
    return filas.filter((f) => f.estado !== 'ACEPTADO');
  };

  // Intentos sin timbre (folio de otra sucursal sin XML, ver intentosSinTimbre): no se consultan, porque ese
  // folio en el SII es el documento de la otra sucursal; y se borra lo que se haya guardado de consultas anteriores
  const sinXmlMes = boletasSospechosas(emp.rut, periodo);
  const clavesIntento = intentosSinTimbre(sinXmlMes, rangosCaf(emp.rut));
  const esIntento = (b) => !!b.sin_xml && clavesIntento.has(`${b.tipo_sii}-${b.folio}`);
  const intentos = sinXmlMes.filter(esIntento);
  const borradas = borrarConsultasDeIntentos(emp.rut, periodo, intentos);
  if (intentos.length) log(`  · ${intentos.length} intento(s) con folio de otra sucursal sin timbrar: no se consultan` + (borradas ? ` (${borradas} respuesta(s) anterior(es) borrada(s))` : ''));

  // 1) Sospechosas (sin XML o en blanco), las que ya tenían problema en una consulta anterior, las recién
  //    republicadas en Sisgen y las que el portal muestra con problema (así se ve al momento si el SII ya las aceptó)
  const previas = [...boletasConProblemaApi(emp.rut, periodo), ...boletasReenviadas(emp.rut, periodo),
    ...boletasMostradasConProblema(emp.rut, periodo)].filter((b) => !esIntento(b));
  const marcadas = new Set(previas.map((b) => `${b.tipo_sii}-${b.folio}`));
  const sospechosas = [...new Map([...boletasSospechosas(emp.rut, periodo).filter((b) => !esIntento(b)), ...previas]
    .map((b) => [`${b.tipo_sii}-${b.folio}`, b])).values()];
  const resultado = { verificadas: sospechosas.length, conProblema: 0, sinRespuesta: 0 };
  if (sospechosas.length) {
    const respuestas = await verificarBoletas(sospechosas, consultar);
    const conProblema = guardarResultados(respuestas, marcadas);
    resultado.conProblema = conProblema.length;
    resultado.sinRespuesta = respuestas.filter((x) => !x.codigo || /^HTTP\b/.test(x.codigo)).length;
    log(`  ✓ API boletas: ${sospechosas.length} sospechosas verificadas, ${conProblema.length} con problema`);
  }

  // 2) Revisión completa: TODAS las boletas del mes que aún no se han confirmado en la API, aunque los totales
  //    cuadren (una boleta puede estar en el SII con otro monto y el total del mes igual cuadrar, p. ej. si el
  //    equipo se cortó al enviarla y Sisgen volvió a usar el folio). Cada boleta se confirma una sola vez.
  for (const tipo of [39, 41]) {
    if (!barrido) break; // consulta rápida (cada pocos minutos): sin revisar todas las boletas una por una
    const yaVistas = new Set(sospechosas.map((b) => `${b.tipo_sii}-${b.folio}`));
    const pendientes = boletasSinVerificar(emp.rut, periodo, tipo).filter((b) => !esIntento(b) && !yaVistas.has(`${b.tipo_sii}-${b.folio}`));
    if (!pendientes.length) continue;
    log(`  … Tipo ${tipo}: revisando ${pendientes.length} boletas aún no confirmadas en la API`);
    const t0 = Date.now();
    const resultados = await verificarBoletas(pendientes, consultar, { concurrencia: 5 });
    const sinRespuesta = resultados.filter((x) => !x.codigo || /^HTTP\b/.test(x.codigo)).length;
    const conProblema = guardarResultados(resultados, marcadas);
    log(`  ✓ Tipo ${tipo}: ${conProblema.length} con problema en el SII` +
      `${sinRespuesta ? `, ${sinRespuesta} sin respuesta` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`);
  }

  // Boletas emitidas fuera de Sisgen: si el SII informa MÁS boletas que todas las sucursales,
  // se buscan folios recibidos por el SII que no pertenecen a ningún CAF de las sucursales.
  const conteo = conteoSisgenPorTipo(emp.rut, periodo);
  const rangos = rangosCaf(emp.rut);
  for (const r of resumen) {
    if (r.tipoIngreso !== 'RESUMEN' || ![39, 41].includes(r.tipoSii)) continue;
    const enSisgen = conteo.get(r.tipoSii) ?? 0;
    const exceso = r.totDoc - enSisgen;
    const rangosTipo = rangos.filter((c) => c.tipo_sii === r.tipoSii);
    // Sin ventas de ese tipo cargadas desde Sisgen en el mes (aún no se importan) no hay con qué comparar
    if (exceso <= 0 || !rangosTipo.length || enSisgen === 0) {
      reemplazarFoliosExternos(emp.rut, periodo, r.tipoSii, []);
      continue;
    }
    let consultas = 0;
    const existencia = async (folio) => {
      consultas++;
      const resp = await cliente.estadoBoleta({
        rutEmisor: emp.rut, tipoSii: r.tipoSii, folio, fecha: `${periodo}-15`, monto: 1, rutReceptor: '99999999-9',
      });
      return existenciaDesdeCodigo(resp.respuesta?.codigo);
    };
    const bloques = await detectarFoliosExternos(huecosCaf(rangosTipo), existencia);
    reemplazarFoliosExternos(emp.rut, periodo, r.tipoSii, bloques);
    log(`  ✓ Tipo ${r.tipoSii}: el SII tiene ${exceso} más que Sisgen; ${bloques.length} bloque(s) de folios fuera de los CAF de las sucursales (${consultas} consultas)`);
    for (const b of bloques) log(`    · folios ${b.desde}–${b.ultimo} (${b.cantidad}) entre CAF de ${b.antes ?? '?'} y ${b.despues ?? '—'}`);
  }

  await consultarEstadoDocumentos(emp, periodo, resumen, cliente, log);
  return resultado;
}

// Boletas (y boletas no electrónicas) se verifican en su propia API; el resto se consulta con QueryEstDte
const TIPOS_SOLO_BOLETA = new Set([35, 38, 39, 41]);

/**
 * Facturas, notas y guías que el Registro de Ventas entrega solo como total del mes: se pregunta al SII
 * el estado de cada una (lo mismo que "actualizar estado" en Sisgen). Solo las que aún no tienen
 * respuesta final, así que después de la primera vez son pocas.
 */
export async function consultarEstadoDocumentos(emp, periodo, resumen, cliente, log = console.log) {
  if (!cliente.estadoDte) return; // el agente del cliente aún no hace esta consulta
  for (const r of resumen) {
    if (r.tipoIngreso !== 'RESUMEN' || TIPOS_SOLO_BOLETA.has(r.tipoSii)) continue;
    const docs = docsParaConsultarEstado(emp.rut, periodo, r.tipoSii).filter((d) => d.fecha && d.rut_receptor);
    if (!docs.length) continue;
    const t0 = Date.now();
    const consultar = async (d) => {
      for (let intento = 1; ; intento++) {
        try {
          const x = await cliente.estadoDte({ rutEmisor: emp.rut, tipoSii: d.tipo_sii, folio: d.folio,
            fecha: d.fecha.slice(0, 10), monto: d.total ?? 0, rutReceptor: d.rut_receptor });
          return { codigo: x.codigo, descripcion: x.glosa ?? x.error };
        } catch (e) {
          if (intento >= 3) return { codigo: null, descripcion: e.message };
          await new Promise((ok) => setTimeout(ok, 2000 * intento));
        }
      }
    };
    const resultados = await verificarBoletas(docs, consultar, { concurrencia: 4 });
    const filas = [];
    for (const { boleta: d, codigo, descripcion } of resultados) {
      if (!codigo) continue;
      const { estado, motivo } = estadoDesdeQuery(codigo, descripcion);
      filas.push({ rutEmisor: emp.rut, periodo, tipoSii: d.tipo_sii, folio: d.folio, fecha: d.fecha, rutReceptor: d.rut_receptor,
        total: estado === 'NO_RECIBIDO' ? 0 : d.total, estado, motivo, fuente: 'QUERY_EST_DTE' });
    }
    guardarDocsSii(filas);
    const problemas = filas.filter((f) => f.estado !== 'ACEPTADO');
    log(`  ✓ Tipo ${r.tipoSii}: estado consultado al SII de ${filas.length} de ${docs.length} documentos, ` +
      `${problemas.length} con problema (${Math.round((Date.now() - t0) / 1000)} s)`);
    for (const f of problemas.slice(0, 20)) log(`    · ${f.tipoSii}-${f.folio}: ${f.motivo}`);
  }
}
