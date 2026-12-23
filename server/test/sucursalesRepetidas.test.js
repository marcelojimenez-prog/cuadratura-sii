import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, reemplazarDocsSisgen, reemplazarRangosCaf } from '../db.js';
import { generarLlaveAgente, activarAgente } from '../agentes.js';

abrirDb(':memory:');
const { calcularCuadratura } = await import('../lib/cuadratura/resumen.js');
const P = '2026-12';
const doc = (rut, folio, total = 1000 + folio) => ({ rutEmisor: rut, tipoSisgen: 'BE', tipoSii: 39, folio, fecha: '2026-12-05', total });
const serie = (rut, desde, hasta) => Array.from({ length: hasta - desde + 1 }, (_, i) => doc(rut, desde + i));
const preparar = (rut, copia, original) => {
  guardarEmpresa({ rut, razonSocial: rut });
  // La copia se crea primero: no basta con quedarse con la más antigua
  const a = guardarSucursal({ rutEmpresa: rut, codigo: 'LOCAL2', nombre: 'Copia' });
  const b = guardarSucursal({ rutEmpresa: rut, codigo: 'CENTRO', nombre: 'Original' });
  generarLlaveAgente(a); generarLlaveAgente(b); activarAgente(a, false);
  reemplazarDocsSisgen(a, P, copia);
  reemplazarDocsSisgen(b, P, original);
  return calcularCuadratura(rut, P);
};
const de = (r, codigo) => r.alertas.filter((a) => a.codigo === codigo);

test('misma sucursal conectada dos veces: un solo aviso y los documentos se cuentan una vez', () => {
  const r = preparar('11111111-1', serie('11111111-1', 1, 20), serie('11111111-1', 1, 30));
  assert.equal(de(r, 'FOLIO_DUPLICADO').length, 0);
  assert.equal(r.documentos.length, 30);
  assert.ok(r.documentos.every((d) => d.sucursal === 'Original'));
  const [aviso, ...otros] = de(r, 'SUCURSAL_REPETIDA');
  assert.equal(otros.length, 0);
  assert.equal(aviso.nivel, 'baja');
  assert.match(aviso.motivo, /Sus 20 documentos son los mismos de Original/);
});

test('se conserva la que tiene el agente activo aunque tenga menos documentos', () => {
  const r = preparar('22222222-2', serie('22222222-2', 1, 21), serie('22222222-2', 1, 20));
  assert.equal(de(r, 'SUCURSAL_REPETIDA')[0].sucursal, 'Copia');
  assert.equal(r.documentos.length, 21); // el que solo está en la copia no se esconde
});

test('en una sucursal repetida, el folio con otro monto se sigue avisando', () => {
  const rut = '33333333-3';
  const r = preparar(rut, [...serie(rut, 1, 19), doc(rut, 20, 99999)], serie(rut, 1, 20));
  assert.deepEqual(de(r, 'FOLIO_DUPLICADO').map((a) => a.folio), [20]);
  assert.equal(de(r, 'SUCURSAL_REPETIDA').length, 1);
});

test('dos sucursales distintas que chocan en algunos folios: se mantienen las alertas', () => {
  const rut = '44444444-4';
  const r = preparar(rut, [...serie(rut, 1, 6), ...serie(rut, 100, 120)], [...serie(rut, 1, 6), ...serie(rut, 200, 220)]);
  assert.equal(de(r, 'FOLIO_DUPLICADO').length, 6);
  assert.equal(de(r, 'SUCURSAL_REPETIDA').length, 0);
});

test('los rangos de folios informados solo por la copia no generan "folio de otra sucursal"', () => {
  const rut = '55555555-5';
  guardarEmpresa({ rut, razonSocial: rut });
  const copia = guardarSucursal({ rutEmpresa: rut, codigo: 'LOCAL2', nombre: 'Copia' });
  const original = guardarSucursal({ rutEmpresa: rut, codigo: 'CENTRO', nombre: 'Original' });
  generarLlaveAgente(original);
  reemplazarRangosCaf(copia, rut, [{ tipoSii: 39, desde: 1, hasta: 100 }]);
  reemplazarDocsSisgen(copia, P, serie(rut, 1, 10));
  reemplazarDocsSisgen(original, P, serie(rut, 1, 10));
  const r = calcularCuadratura(rut, P);
  assert.equal(de(r, 'FOLIO_DE_OTRA_SUCURSAL').length, 0);
  assert.equal(de(r, 'SUCURSAL_REPETIDA').length, 1);
});
