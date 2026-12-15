import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, getDb, guardarEmpresa } from '../db.js';
import { sincronizarEmpresa } from '../lib/sii/sincronizar.js';

abrirDb(':memory:');
const RUT = '76000000-1';
const PER = '2026-11';
guardarEmpresa({ rut: RUT, razonSocial: 'Prueba' });
const d = getDb();
const suc = d.prepare("INSERT INTO sucursales (rut_empresa, codigo, nombre) VALUES (?, 'A', 'Local A')").run(RUT).lastInsertRowid;
const boleta = (folio, total) => d.prepare(
  `INSERT INTO docs_sisgen (rut_emisor, sucursal_id, periodo, tipo_sisgen, tipo_sii, folio, fecha, rut_receptor, total)
   VALUES (?, ?, ?, 'BE', 39, ?, '2026-11-10', '66666666-6', ?)`).run(RUT, suc, PER, folio, total);
for (let f = 1; f <= 5; f++) boleta(f, 1000 * f);

/** SII simulado: la boleta 3 llegó con otro monto ($3.700); el total del mes igual cuadra en cantidad. */
function siiFalso() {
  const consultadas = [];
  return {
    consultadas,
    rcvResumen: async () => [{ tipoSii: 39, nombre: 'Boleta', tipoIngreso: 'RESUMEN', totDoc: 5, montoNeto: 13193, montoExento: 0, montoIva: 2507, montoTotal: 15700 }],
    estadoBoleta: async (b) => {
      consultadas.push(b.folio);
      const codigo = b.folio === 3 && b.monto !== 3700 ? 'DNK' : 'DOK';
      return { http: 200, respuesta: { codigo, descripcion: codigo === 'DNK' ? 'Datos NO Coinciden' : 'Datos coinciden' } };
    },
  };
}

test('revisión completa: consulta TODAS las boletas aunque los totales cuadren, y cada una una sola vez', async () => {
  const s1 = siiFalso();
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, s1, () => {}, { barrido: true });
  assert.deepEqual([...s1.consultadas].sort(), [1, 2, 3, 4, 5]);
  const dnk = d.prepare('SELECT estado, motivo FROM docs_sii WHERE rut_emisor = ? AND folio = 3').get(RUT);
  assert.equal(dnk.estado, 'REPARO');
  assert.match(dnk.motivo, /DNK/);

  // Segunda revisión: solo la boleta nueva y la que tenía problema (las confirmadas no se repiten)
  boleta(6, 500);
  const s2 = siiFalso();
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, s2, () => {}, { barrido: true });
  assert.deepEqual([...s2.consultadas].sort(), [3, 6]);

  // Si en Sisgen cambia el monto de una boleta ya confirmada, se vuelve a consultar
  d.prepare('UPDATE docs_sisgen SET total = 999 WHERE folio = 2').run();
  const s3 = siiFalso();
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, s3, () => {}, { barrido: true });
  assert.deepEqual([...s3.consultadas].sort(), [2, 3]);
});

test('consulta rápida: no revisa todas las boletas; un error HTTP no se guarda como respuesta del SII', async () => {
  boleta(7, 700);
  const s = siiFalso();
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, s, () => {}, { barrido: false });
  assert.ok(!s.consultadas.includes(7));

  const caido = { ...siiFalso(), estadoBoleta: async () => ({ http: 429, respuesta: null }) };
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, caido, () => {}, { barrido: true });
  assert.equal(d.prepare('SELECT count(*) n FROM docs_sii WHERE rut_emisor = ? AND folio = 7').get(RUT).n, 0);
  // y sigue pendiente para la próxima revisión
  const s2 = siiFalso();
  await sincronizarEmpresa({ rut: RUT, razonSocial: 'Prueba' }, PER, s2, () => {}, { barrido: true });
  assert.ok(s2.consultadas.includes(7));
});
