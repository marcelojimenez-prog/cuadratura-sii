import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, getDb, guardarEmpresa } from '../db.js';
import { facturasParaCeder, crearCesion, anularCesionPorEnviar, cesionariosDe } from '../cesiones.js';

abrirDb(':memory:');
const RUT = '11111111-1';
const hoy = new Date().toISOString().slice(0, 10);
const futuro = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
guardarEmpresa({ rut: RUT, razonSocial: 'Empresa A' });
const d = getDb();
const factura = (folio, total, estado) => {
  d.prepare(`INSERT INTO xml_documentos (rut_emisor, tipo_sii, folio, fecha, rut_receptor, nombre_receptor, total, ruta)
             VALUES (?, 33, ?, ?, '22222222-2', 'Cliente B', ?, 'x')`).run(RUT, folio, hoy, total);
  if (estado) d.prepare(`INSERT INTO docs_sii (rut_emisor, periodo, tipo_sii, folio, fecha, total, estado, fuente)
                         VALUES (?, ?, 33, ?, ?, ?, ?, 'RCV')`).run(RUT, hoy.slice(0, 7), folio, hoy, total, estado);
};
factura(100, 119000, 'REGISTRADO'); // en el Registro de Ventas = aceptada
factura(101, 50000, null);
factura(102, 50000, 'RECHAZADO');

const datos = (extra = {}) => ({
  tipoSii: 33, folio: 100, monto: 119000, vencimiento: futuro, declaracion: true, correoCedente: 'yo@empresa.cl',
  cesionario: { rut: '76.123.456-0', razonSocial: 'Factoring Uno', direccion: 'Calle 1', correo: 'ops@factoring.cl' }, ...extra,
});

test('solo se pueden ceder las facturas aceptadas por el SII', () => {
  const f = Object.fromEntries(facturasParaCeder(RUT).map((x) => [x.folio, x]));
  assert.equal(f[100].cedible, true);
  assert.equal(f[101].cedible, false);
  assert.match(f[101].motivo, /aún no confirma/);
  assert.equal(f[102].cedible, false);
});

test('valida los datos: RUT, monto, vencimiento y declaración', () => {
  assert.throws(() => crearCesion(RUT, datos({ cesionario: { ...datos().cesionario, rut: '76.123.456-1' } })), /RUT del factoring/);
  assert.throws(() => crearCesion(RUT, datos({ monto: 200000 })), /mayor que el total/);
  assert.throws(() => crearCesion(RUT, datos({ vencimiento: '2020-01-01' })), /ya pasó/);
  assert.throws(() => crearCesion(RUT, datos({ declaracion: false })), /declaración/);
  assert.throws(() => crearCesion(RUT, datos({ folio: 101 })), /aún no confirma/);
});

test('una factura cedida no se puede ceder otra vez; la cesión por enviar se puede anular', () => {
  const c = crearCesion(RUT, datos(), 1);
  assert.equal(c.estado, 'por_enviar');
  assert.equal(cesionariosDe(RUT)[0].razonSocial, 'Factoring Uno'); // queda para elegirlo la próxima vez
  assert.throws(() => crearCesion(RUT, datos()), /cesión en curso/);
  anularCesionPorEnviar(RUT, c.id);
  assert.equal(facturasParaCeder(RUT, { folio: 100 })[0].cedible, true);
  d.prepare("UPDATE cesiones SET estado = 'enviada'").run();
});

test('una cesión rechazada por el SII permite volver a ceder', () => {
  const c = crearCesion(RUT, datos(), 1);
  d.prepare("UPDATE cesiones SET estado = 'rechazada', resultado = 'Documento con reclamo' WHERE id = ?").run(c.id);
  assert.equal(facturasParaCeder(RUT, { folio: 100 })[0].cedible, true);
  assert.throws(() => anularCesionPorEnviar(RUT, c.id), /ya se envió/);
});
