import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, reemplazarDocsSisgen } from '../db.js';
import { medir, lentitud, registrarPedidos, _limpiarLentitud, UMBRAL_TAREA_MS } from '../lentitud.js';

abrirDb(':memory:');
const { resumenPeriodo, recalcularDespues, olvidarResumen } = await import('../lib/cuadratura/resumen.js');

const ocupar = (ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { /* ocupado */ } };

test('registro de lentitud: anota tareas y pantallas lentas, no las rápidas', async () => {
  _limpiarLentitud();
  medir('rápida', () => ocupar(5));
  medir('cuadratura 1-9 2026-11', () => ocupar(UMBRAL_TAREA_MS + 50));
  // Pedido lento: el middleware lo anota al responder
  const res = { statusCode: 200, al: null, on(ev, f) { this.al = f; } };
  const t0 = Date.now();
  registrarPedidos()({ method: 'GET', path: '/api/inicio' }, res, () => ocupar(1600));
  res.al();
  assert.ok(Date.now() - t0 >= 1600);
  const r = lentitud();
  assert.deepEqual(r.ultimos.map((e) => e.tipo), ['pantalla', 'tarea']);
  assert.match(r.ultimos[0].detalle, /GET \/api\/inicio → 200/);
  assert.match(r.ultimos[1].detalle, /cuadratura/);
  assert.equal(r.resumen.length, 2);
});

test('inicio: muestra al instante lo último calculado y recalcula por detrás cuando llegan datos', async () => {
  const RUT = '44444444-4', P = '2026-11';
  guardarEmpresa({ rut: RUT, razonSocial: 'Rápida' });
  const suc = guardarSucursal({ rutEmpresa: RUT, codigo: 'A', nombre: 'Centro' });
  const b = (folio) => ({ rutEmisor: RUT, tipoSisgen: 'BE', tipoSii: 39, folio, fecha: '2026-11-10', total: 1000 });
  reemplazarDocsSisgen(suc, P, [b(1), b(2)]);
  assert.equal(resumenPeriodo(RUT, P).documentos, 2); // la primera vez se calcula
  reemplazarDocsSisgen(suc, P, [b(1), b(2), b(3)]);
  // Llegó un documento: se sigue mostrando lo calculado (al instante) …
  assert.equal(resumenPeriodo(RUT, P).documentos, 2);
  // … y por detrás se recalcula
  recalcularDespues(RUT, P);
  await new Promise((ok) => setTimeout(ok, 200));
  assert.equal(resumenPeriodo(RUT, P).documentos, 3);
  // Después de "Actualizar con el SII" se olvida lo calculado: la pantalla ve lo nuevo de inmediato
  reemplazarDocsSisgen(suc, P, [b(1)]);
  olvidarResumen(RUT, P);
  assert.equal(resumenPeriodo(RUT, P).documentos, 1);
});
