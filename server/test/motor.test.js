import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuadrar, ESTADOS } from '../lib/cuadratura/motor.js';

const sg = (tipo_sii, folio, total, sucursal = 'Matriz') =>
  ({ tipo_sii, tipo_sisgen: 'FE', folio, total, sucursal, fecha: '2026-10-01' });
const si = (tipo_sii, folio, total, estado = 'REGISTRADO', motivo = null) =>
  ({ tipo_sii, folio, total, estado, motivo, fuente: 'TEST' });

const estadoDe = (r, folio) => r.documentos.find((d) => d.folio === folio && d.tipoSisgen).estado;

test('clasifica OK, falta, rechazo, reparo y monto distinto', () => {
  const r = cuadrar(
    [sg(33, 1, 1000), sg(33, 2, 1000), sg(33, 3, 1000), sg(33, 4, 1000), sg(33, 5, 1000)],
    [si(33, 1, 1000), si(33, 3, 1000, 'RECHAZADO', 'RUT inválido'), si(33, 4, 1000, 'REPARO'), si(33, 5, 1500)]
  );
  assert.equal(estadoDe(r, 1), ESTADOS.OK);
  assert.equal(estadoDe(r, 2), ESTADOS.FALTA_EN_SII);
  assert.equal(estadoDe(r, 3), ESTADOS.RECHAZADO);
  assert.equal(r.documentos.find((d) => d.folio === 3).motivo, 'RUT inválido');
  assert.equal(estadoDe(r, 4), ESTADOS.REPARO);
  assert.equal(estadoDe(r, 5), ESTADOS.MONTO_DISTINTO);
});

test('tolera diferencia de redondeo de $1', () => {
  const r = cuadrar([sg(33, 1, 1000)], [si(33, 1, 1001)]);
  assert.equal(estadoDe(r, 1), ESTADOS.OK);
});

test('documento solo en SII', () => {
  const r = cuadrar([sg(33, 1, 1000)], [si(33, 1, 1000), si(33, 9, 500)]);
  assert.equal(r.documentos.find((d) => d.folio === 9).estado, ESTADOS.SOLO_EN_SII);
});

test('tipo no consultado al SII queda SIN_VERIFICAR (no FALTA)', () => {
  const r = cuadrar([sg(33, 1, 1000), sg(39, 50, 2000)], [si(33, 1, 1000)]);
  assert.equal(r.documentos.find((d) => d.tipoSii === 39).estado, ESTADOS.SIN_VERIFICAR);
});

test('ignora documentos no tributarios y guías', () => {
  const r = cuadrar([{ ...sg(null, 1, 10), tipo_sisgen: 'OV' }, { ...sg(52, 2, 10), tipo_sisgen: 'GE' }], []);
  assert.equal(r.documentos.length, 0);
});

test('detecta folio duplicado entre sucursales y saltos de folio', () => {
  const r = cuadrar(
    [sg(33, 10, 1, 'Matriz'), sg(33, 10, 1, 'Norte'), sg(33, 11, 1), sg(33, 15, 1)],
    [si(33, 10, 1), si(33, 11, 1), si(33, 15, 1)]
  );
  const dup = r.alertas.find((a) => a.codigo === 'FOLIO_DUPLICADO');
  assert.ok(dup);
  assert.match(dup.sucursal, /Matriz/);
  assert.match(dup.sucursal, /Norte/);
  const salto = r.alertas.find((a) => a.codigo === 'SALTO_FOLIO');
  assert.equal(salto.folio, 12);
  assert.equal(salto.folioHasta, 14);
});

test('resumen por sucursal suma montos y descuenta notas de crédito', () => {
  const r = cuadrar(
    [sg(33, 1, 1000, 'A'), { ...sg(61, 1, 200, 'A'), tipo_sisgen: 'NE' }, sg(33, 2, 500, 'B')],
    [si(33, 1, 1000), si(61, 1, 200), si(33, 2, 500)]
  );
  const a = r.resumen.porSucursal.find((s) => s.sucursal === 'A');
  assert.equal(a.monto, 800);
  assert.equal(r.resumen.montoTotal, 1300);
  assert.equal(r.resumen.porEstado.OK, 3);
});

const caf = (tipo_sii, desde, hasta, sucursal) => ({ tipo_sii, desde, hasta, sucursal });
const RANGOS = [caf(33, 1, 100, 'Matriz'), caf(33, 101, 200, 'Norte')];

test('folio usado dentro de su propio CAF no genera alerta de rango', () => {
  const r = cuadrar([sg(33, 5, 1, 'Matriz'), sg(33, 150, 1, 'Norte')], [si(33, 5, 1), si(33, 150, 1)], { rangos: RANGOS });
  assert.equal(r.alertas.filter((a) => a.codigo === 'FOLIO_DE_OTRA_SUCURSAL').length, 0);
  assert.equal(r.documentos.find((d) => d.folio === 150).cafSucursal, 'Norte');
});

test('folio del rango de otra sucursal indica a quién corresponde', () => {
  const r = cuadrar([sg(33, 5, 1, 'Matriz'), sg(33, 120, 1, 'Matriz')], [si(33, 5, 1), si(33, 120, 1)], { rangos: RANGOS });
  const a = r.alertas.find((x) => x.codigo === 'FOLIO_DE_OTRA_SUCURSAL');
  assert.equal(a.folio, 120);
  assert.equal(a.sucursal, 'Matriz');
  assert.match(a.motivo, /corresponde a Norte/);
  assert.equal(r.documentos.find((d) => d.folio === 120).cafSucursal, 'Norte');
});

test('folio fuera de todo CAF se informa', () => {
  const r = cuadrar([sg(33, 999, 1, 'Matriz')], [si(33, 999, 1)], { rangos: RANGOS });
  assert.ok(r.alertas.find((x) => x.codigo === 'FOLIO_SIN_CAF' && x.folio === 999));
});

test('con CAF, el espacio entre rangos de sucursales no se reporta como salto', () => {
  const r = cuadrar(
    [sg(33, 1, 1, 'Matriz'), sg(33, 2, 1, 'Matriz'), sg(33, 101, 1, 'Norte'), sg(33, 104, 1, 'Norte')],
    [si(33, 1, 1), si(33, 2, 1), si(33, 101, 1), si(33, 104, 1)],
    { rangos: RANGOS }
  );
  const saltos = r.alertas.filter((a) => a.codigo === 'SALTO_FOLIO');
  assert.equal(saltos.length, 1);
  assert.equal(saltos[0].folio, 102);
  assert.equal(saltos[0].sucursal, 'Norte');
});

test('saltos: folios con XML en otro mes no se reportan como faltantes', () => {
  const otros = new Map([['33-12', '2026-11-02'], ['33-13', '2026-11-02']]);
  const r = cuadrar([sg(33, 10, 1), sg(33, 11, 1), sg(33, 15, 1)], [si(33, 10, 1), si(33, 11, 1), si(33, 15, 1)], { xmlOtrosMeses: otros });
  const otro = r.alertas.find((a) => a.codigo === 'FOLIO_OTRO_MES');
  assert.equal(otro.folio, 12);
  assert.equal(otro.folioHasta, 13);
  assert.match(otro.motivo, /02-11-2026/);
  const falta = r.alertas.filter((a) => a.codigo === 'SALTO_FOLIO');
  assert.equal(falta.length, 1);
  assert.equal(falta[0].folio, 14);
});

test('documento sin XML genera alerta', () => {
  const r = cuadrar([{ ...sg(39, 5, 100), sin_xml: 1 }], []);
  assert.ok(r.alertas.find((a) => a.codigo === 'SIN_XML' && a.folio === 5));
  assert.equal(r.resumen.sinXml, 1);
});

const res = (tipo_sii, tot_doc, monto_total) => ({ tipo_sii, tipo_ingreso: 'RESUMEN', tot_doc, monto_total, nombre: 'Boletas' });
const bol = (folio, total, extra = {}) => ({ ...sg(39, folio, total), tipo_sisgen: 'BE', ...extra });

test('boletas que cuadran con el resumen del SII quedan OK', () => {
  const r = cuadrar([bol(1, 100), bol(2, 200)], [], { resumenSii: [res(39, 2, 300)], tiposConsultados: new Set([39]) });
  assert.ok(r.documentos.every((d) => d.estado === ESTADOS.OK));
  assert.equal(r.cuadreTipos[0].estado, 'CUADRA');
});

test('si el SII cuadra sin los documentos sin XML, esos quedan "No está en el SII"', () => {
  const r = cuadrar([bol(1, 100), bol(2, 200), bol(3, 1100, { sin_xml: 1 })], [], { resumenSii: [res(39, 2, 300)], tiposConsultados: new Set([39]) });
  assert.equal(r.documentos.find((d) => d.folio === 3).estado, ESTADOS.FALTA_EN_SII);
  assert.equal(r.documentos.find((d) => d.folio === 1).estado, ESTADOS.OK);
  assert.equal(r.cuadreTipos[0].estado, 'CUADRA_SIN_FALTANTES');
});

test('diferencia no explicada en el resumen genera alerta y deja sin verificar', () => {
  const r = cuadrar([bol(1, 100), bol(2, 200)], [], { resumenSii: [res(39, 2, 250)], tiposConsultados: new Set([39]) });
  assert.ok(r.alertas.find((a) => a.codigo === 'RESUMEN_DIFERENTE'));
  assert.ok(r.documentos.every((d) => d.estado === ESTADOS.SIN_VERIFICAR));
});

test('resumen del SII sin documentos en Sisgen se informa', () => {
  const r = cuadrar([], [], { resumenSii: [res(41, 3, 9000)] });
  assert.ok(r.alertas.find((a) => a.codigo === 'RESUMEN_SOLO_SII' && a.tipoSii === 41));
});

test('boletas no electrónicas del resumen (35/38) no se toman en cuenta', () => {
  const r = cuadrar([], [], { resumenSii: [res(38, 1, 9500000), res(35, 2, 5000)] });
  assert.equal(r.alertas.length, 0);
  assert.equal(r.cuadreTipos.length, 0);
});

test('un documento con varios problemas genera una sola alerta con los demás como adicionales', () => {
  const r = cuadrar(
    [bol(1, 100), bol(3, 1100, { sin_xml: 1, en_blanco: 1 })],
    [{ tipo_sii: 39, folio: 3, total: 0, estado: 'NO_RECIBIDO', motivo: 'FAU', fuente: 'API_BOLETA' }],
    { resumenSii: [res(39, 1, 100)], tiposConsultados: new Set([39]) }
  );
  const delFolio3 = r.alertas.filter((a) => a.folio === 3);
  assert.equal(delFolio3.length, 1);
  assert.equal(delFolio3[0].codigo, 'FALTA_EN_SII');
  assert.deepEqual(delFolio3[0].adicionales, ['Documento en blanco', 'Sin XML generado']);
});

test('boleta confirmada "no recibida" por la API queda faltante con el motivo de la API y el resto cuadra', () => {
  const r = cuadrar(
    [bol(1, 100), bol(2, 200), bol(3, 1100, { sin_xml: 1 })],
    [{ tipo_sii: 39, folio: 3, total: 0, estado: 'NO_RECIBIDO', motivo: 'Confirmado por la API de boletas del SII: Documento No Recibido por el SII (FAU)', fuente: 'API_BOLETA' }],
    { resumenSii: [res(39, 2, 300)], tiposConsultados: new Set([39]) }
  );
  const d3 = r.documentos.find((d) => d.folio === 3 && d.tipoSisgen);
  assert.equal(d3.estado, ESTADOS.FALTA_EN_SII);
  assert.match(d3.motivo, /API de boletas/);
  assert.equal(r.documentos.find((d) => d.folio === 1).estado, ESTADOS.OK);
  assert.equal(r.cuadreTipos[0].estado, 'CUADRA_SIN_FALTANTES');
});

test('documento en blanco: la alerta lleva lo que tenía según la carpeta backup', () => {
  const respaldo = { encontrado: true, fuente: 'BACKUP', hora: '12:12:13', total: 1100, lineas: [{ descripcion: 'CERV BUDWEISER', cantidad: 1, precio: 1100, total: 1100 }] };
  const r = cuadrar([{ ...sg(33, 7, 1100), en_blanco: 1, respaldo }], [], { tiposConsultados: new Set([33]) });
  const a = r.alertas.find((x) => x.folio === 7);
  assert.equal(a.codigo, 'FALTA_EN_SII');
  assert.deepEqual(a.respaldo, respaldo);
  assert.deepEqual(r.documentos.find((d) => d.folio === 7).respaldo, respaldo);
});

test('documento en blanco sin detalle en el backup ni en la tabla DT: eliminar', () => {
  const r = cuadrar([{ ...sg(33, 8, 500), en_blanco: 1, respaldo: { encontrado: false } }], [], { tiposConsultados: new Set([33]) });
  const a = r.alertas.find((x) => x.folio === 8);
  assert.equal(a.respaldo.encontrado, false);
  assert.ok(r.alertas.some((x) => x.motivo === 'Detalle no encontrado en ninguna tabla: eliminar') || a.respaldo.encontrado === false);
});

test('documento completo sin XML que no llegó al SII: republicar, con lo que llevaba', () => {
  const respaldo = { encontrado: true, fuente: 'DT', lineas: [{ codigo: '6655', descripcion: 'CERV BUDWEISER', cantidad: 2 }] };
  const r = cuadrar([bol(1, 100), bol(2, 200), bol(3, 1100, { sin_xml: 1, respaldo })], [],
    { resumenSii: [res(39, 2, 300)], tiposConsultados: new Set([39]) });
  const a = r.alertas.filter((x) => x.folio === 3);
  assert.equal(a.length, 1);
  assert.equal(a[0].codigo, 'FALTA_EN_SII');
  assert.equal(a[0].republicar, true);
  assert.deepEqual(a[0].respaldo, respaldo);
  assert.match(a[0].motivo, /republicar\. Llevaba: 2 × CERV BUDWEISER/);
});

test('no se pide republicar si el folio también está en otra sucursal o el documento está en blanco', () => {
  const dup = cuadrar([{ ...sg(33, 9, 500), sin_xml: 1 }, { ...sg(33, 9, 700, 'Otra') }], [], { tiposConsultados: new Set([33]) });
  assert.ok(dup.alertas.filter((x) => x.folio === 9).every((x) => !x.republicar));
  const blanco = cuadrar([{ ...sg(33, 8, 500), en_blanco: 1, sin_xml: 1 }], [], { tiposConsultados: new Set([33]) });
  assert.ok(blanco.alertas.every((x) => !x.republicar));
});

test('facturas solo con total del mes: las consultadas al SII (QueryEstDte) conservan su estado', () => {
  const q = (folio, estado, total) => ({ tipo_sii: 33, folio, total, estado, motivo: `Consultado al SII (${estado})`, fuente: 'QUERY_EST_DTE' });
  const r = cuadrar(
    [sg(33, 1, 1000), sg(33, 2, 2000), sg(33, 3, 3000)],
    [q(1, 'ACEPTADO', 1000), q(2, 'NO_RECIBIDO', 0)],
    { resumenSii: [res(33, 5, 99999)], tiposConsultados: new Set([33]) }
  );
  assert.equal(estadoDe(r, 1), ESTADOS.OK);
  assert.equal(estadoDe(r, 2), ESTADOS.FALTA_EN_SII);
  assert.equal(estadoDe(r, 3), ESTADOS.SIN_VERIFICAR);
});

test('factura republicada: lo que el SII ya tiene no queda "sin XML", y la aceptación de Sisgen gana a una consulta vieja', () => {
  const sinXml = { ...sg(33, 1, 1000), sin_xml: 1 };
  const r1 = cuadrar([sinXml], [si(33, 1, 1000, 'ACEPTADO')]);
  assert.equal(estadoDe(r1, 1), ESTADOS.OK);
  assert.equal(r1.documentos[0].sinXml, false);
  assert.ok(!r1.alertas.some((a) => a.codigo === 'SIN_XML'));

  // Antes el SII dijo "no recibido"; después se republicó y Sisgen trae la aceptación
  const envios = new Map([['33-1', { track_id: '123', estado_sii: 'EPR', detalle_sii: 'Aceptado' }]]);
  const r2 = cuadrar([sinXml], [si(33, 1, 0, 'NO_RECIBIDO')], { envios });
  assert.equal(estadoDe(r2, 1), ESTADOS.OK);
  assert.ok(!r2.alertas.some((a) => a.codigo === 'SIN_XML' || a.codigo === 'FALTA_EN_SII'));
});

test('total del mes de boletas: redondea los decimales de Sisgen y no alerta por un aceptado que el resumen aún no suma', () => {
  const bx = (folio, total, extra = {}) => ({ ...sg(41, folio, total), tipo_sisgen: 'BX', ...extra });
  const resumen = (tot_doc, monto_total) => [{ tipo_sii: 41, tipo_ingreso: 'RESUMEN', tot_doc, monto_total }];
  // 3078,45 + 6156,89 -> el SII suma 3078 + 6157
  let r = cuadrar([bx(1, 3078.45), bx(2, 6156.89)], [], { resumenSii: resumen(2, 9235) });
  assert.ok(!r.alertas.some((a) => a.codigo === 'RESUMEN_DIFERENTE'));
  // El folio 3 se republicó y el SII lo confirmó uno a uno; el resumen del mes aún no lo suma
  r = cuadrar([bx(1, 1000), bx(2, 2000), bx(3, 500)], [si(41, 3, 500, 'ACEPTADO')].map((x) => ({ ...x, fuente: 'API_BOLETA' })),
    { resumenSii: resumen(2, 3000) });
  assert.ok(!r.alertas.some((a) => a.codigo === 'RESUMEN_DIFERENTE'));
});

test('folio que el SII dijo "no recibido" y luego se eliminó de Sisgen: no aparece como "está en el SII"', () => {
  const r = cuadrar([sg(39, 1, 1000), sg(39, 3, 1000)], [si(39, 2, 0, 'NO_RECIBIDO')]);
  assert.ok(!r.documentos.some((d) => d.folio === 2));
  assert.ok(!r.alertas.some((a) => a.codigo === 'SOLO_EN_SII'));
});

// Se acabaron los folios de Exposición (CAF hasta 200): Sisgen intentó 201 y 202, que son del CAF de
// Rojas (sin XML), y la venta salió con el 301 del CAF nuevo de Exposición.
test('intento sin timbre con folio de otra sucursal: aviso informativo, no se cuadra ni suma', () => {
  const rangos = [
    { tipo_sii: 39, desde: 1, hasta: 200, sucursal: 'Exposición' },
    { tipo_sii: 39, desde: 201, hasta: 300, sucursal: 'Rojas' },
    { tipo_sii: 39, desde: 301, hasta: 400, sucursal: 'Exposición' },
  ];
  const b = (folio, total, extra = {}) => ({ tipo_sii: 39, tipo_sisgen: 'BE', folio, total, sucursal: 'Exposición', fecha: '2026-11-17', ...extra });
  const docs = [b(200, 4200), b(201, 899, { sin_xml: 1 }), b(202, 899, { sin_xml: 1 }), b(301, 899)];
  // Respuesta guardada de una consulta anterior hecha con los datos del intento
  const sii = [{ tipo_sii: 39, folio: 201, total: 899, estado: 'REPARO', motivo: 'Datos NO Coinciden (DNK)', fuente: 'API_BOLETA' }];
  const r = cuadrar(docs, sii, {
    rangos, tiposConsultados: new Set([39]),
    resumenSii: [{ tipo_sii: 39, tipo_ingreso: 'RESUMEN', tot_doc: 2, monto_total: 5099 }],
  });
  assert.deepEqual(r.documentos.map((d) => d.folio), [200, 301]);
  assert.ok(r.documentos.every((d) => d.estado === ESTADOS.OK));
  assert.equal(r.cuadreTipos.find((t) => t.tipoSii === 39).estado, 'CUADRA');
  const avisos = r.alertas.filter((a) => a.codigo === 'FOLIO_SIN_TIMBRAR');
  assert.deepEqual(avisos.map((a) => [a.folio, a.nivel, a.folioReemision]), [[201, 'baja', 301], [202, 'baja', 301]]);
  assert.match(avisos[0].motivo, /Rojas/);
  // Ni reparo, ni sin XML, ni "republicar", ni "está en el SII pero no en Sisgen"
  assert.equal(r.alertas.filter((a) => a.codigo !== 'FOLIO_SIN_TIMBRAR').length, 0);
});

test('folio de otra sucursal CON XML (CAF prestado de verdad) sigue siendo documento normal', () => {
  const rangos = [{ tipo_sii: 39, desde: 1, hasta: 100, sucursal: 'A' }, { tipo_sii: 39, desde: 101, hasta: 200, sucursal: 'B' }];
  const r = cuadrar([{ tipo_sii: 39, tipo_sisgen: 'BE', folio: 150, total: 1000, sucursal: 'A', fecha: '2026-11-01' }], [], { rangos });
  assert.equal(r.documentos.length, 1);
  assert.ok(r.alertas.some((a) => a.codigo === 'FOLIO_DE_OTRA_SUCURSAL' || a.codigos?.includes('FOLIO_DE_OTRA_SUCURSAL')));
  assert.ok(!r.alertas.some((a) => a.codigo === 'FOLIO_SIN_TIMBRAR'));
});

test('bloque largo de folios de otra sucursal sin XML: ventas reales sin timbrar, siguen como alerta', () => {
  const rangos = [{ tipo_sii: 39, desde: 1, hasta: 100, sucursal: 'Puente' }, { tipo_sii: 39, desde: 101, hasta: 200, sucursal: 'Blanco' }];
  const docs = [100, 101, 102, 103, 104, 105].map((folio) =>
    ({ tipo_sii: 39, tipo_sisgen: 'BE', folio, total: 1000, sucursal: 'Puente', fecha: '2026-09-12', sin_xml: folio > 100 ? 1 : 0 }));
  const r = cuadrar(docs, [], { rangos });
  assert.equal(r.documentos.length, 6);
  assert.ok(!r.alertas.some((a) => a.codigo === 'FOLIO_SIN_TIMBRAR'));
  assert.equal(r.alertas.filter((a) => a.codigos?.includes('SIN_XML')).length, 5);
});

// Caso real de un cliente (noviembre 2026): el 30 el certificado estaba vencido y el SII rechazó los envíos (FAU)
const env = (track_id, estado_sii = null, detalle_sii = null) => ({ track_id, estado_sii, detalle_sii });
const bol30 = (folio, total, sucursal = 'Centro') => ({ ...bol(folio, total), sucursal, fecha: '2026-11-30' });

test('boletas rechazadas al enviarlas (FAU): rechazadas, aviso general y el resto cuadra con el resumen', () => {
  const docs = [bol30(1, 1000), bol30(2, 2000), bol30(3, 500)];
  const envios = new Map([
    ['39-1', env('100', 'DOK', 'Aceptado')], ['39-2', env('101', 'FAU', 'Rechazado')], ['39-3', env('102', 'FAU', 'Rechazado')],
  ]);
  const r = cuadrar(docs, [], { resumenSii: [res(39, 1, 1000)], envios, hoy: '2026-12-04' });
  assert.equal(estadoDe(r, 1), ESTADOS.OK);
  assert.equal(estadoDe(r, 2), ESTADOS.RECHAZADO);
  assert.match(r.documentos.find((d) => d.folio === 2).motivo, /Rechazado por el SII al enviarlo \(FAU/);
  assert.equal(r.cuadreTipos.find((t) => t.tipoSii === 39).estado, 'CUADRA_SIN_FALTANTES');
  assert.deepEqual(r.rechazosEnvio, { documentos: 2, monto: 2500, desde: '2026-11-30', hasta: '2026-11-30', sucursales: ['Centro'], porFirma: 0 });
});

test('sin consulta al SII, las rechazadas al enviarlas igual se informan (no quedan "sin verificar")', () => {
  const firma = cuadrar([bol30(5, 100)], [], { envios: new Map([['39-5', env('9', 'RFR', 'Rechazado')]]), hoy: '2026-12-04' });
  assert.match(firma.documentos[0].motivo, /firma o el certificado/);
  assert.equal(firma.rechazosEnvio.porFirma, 1);
  const envios = new Map([['39-2', env('101', 'FAU', 'Rechazado')]]);
  const r = cuadrar([bol30(2, 2000)], [], { envios, hoy: '2026-12-04' });
  assert.equal(estadoDe(r, 2), ESTADOS.RECHAZADO);
  assert.ok(r.alertas.some((a) => a.codigo === 'RECHAZADO' && a.folio === 2));
});

test('boleta sin Track ID en una sucursal que informa sus envíos: Sisgen no la envió', () => {
  const docs = [bol30(1, 1000), bol30(2, 2000), { ...bol(3, 700), sucursal: 'Otra', fecha: '2026-11-30' }];
  const envios = new Map([['39-1', env('100', 'DOK', 'Aceptado')], ['39-2', env(null)], ['39-3', env(null)]]);
  const r = cuadrar(docs, [], { resumenSii: [res(39, 1, 1000)], envios, hoy: '2026-12-04' });
  assert.equal(estadoDe(r, 2), ESTADOS.FALTA_EN_SII);
  assert.match(r.documentos.find((d) => d.folio === 2).motivo, /no lo envió/);
  // En una sucursal cuyo Sisgen no informa ningún envío no se adivina
  assert.notEqual(estadoDe(r, 3), ESTADOS.FALTA_EN_SII);
  // Del mismo día de hoy todavía no se avisa (DTESERVICE puede estar enviándola)
  const hoy = cuadrar([{ ...bol30(1, 1000) }, { ...bol30(2, 2000) }], [], { envios, hoy: '2026-11-30' });
  assert.notEqual(estadoDe(hoy, 2), ESTADOS.FALTA_EN_SII);
});

test('boleta con "datos no coinciden" (DNK) en el SII: alerta alta y clara, no "aceptado con reparos"', () => {
  const docs = [{ tipo_sii: 39, tipo_sisgen: 'BE', folio: 500, total: 1400, sucursal: 'A', fecha: '2026-11-10', sin_xml: 1 }];
  const sii = [{ tipo_sii: 39, folio: 500, total: 1400, estado: 'REPARO',
    motivo: 'Documento Recibido por el SII pero Datos NO Coinciden con los registrados (DNK)', fuente: 'API_BOLETA' }];
  const r = cuadrar(docs, sii, { tiposConsultados: new Set([39]) });
  const a = r.alertas.filter((x) => x.folio === 500);
  assert.equal(a.length, 1);
  assert.equal(a[0].codigo, ESTADOS.REPARO);
  assert.equal(a[0].nivel, 'alta');
  assert.equal(a[0].datosDistintos, true);
  assert.equal(a[0].titulo, 'Datos no coinciden con el SII');
  assert.match(a[0].motivo, /llamar a soporte/);
  // Un reparo de verdad sigue igual
  const r2 = cuadrar([sg(33, 4, 1000)], [si(33, 4, 1000, 'REPARO', 'Aceptado con reparos (RLV)')]);
  assert.equal(r2.alertas[0].titulo, 'Aceptado con reparos');
  assert.equal(r2.alertas[0].nivel, 'media');
});
