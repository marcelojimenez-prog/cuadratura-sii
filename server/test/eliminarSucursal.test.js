import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, reemplazarDocsSisgen, getDb } from '../db.js';
import { generarLlaveAgente, activarAgente, eliminarSucursal, generarLlaveInstalacion, agentePorLlave, vincularAgente } from '../agentes.js';

abrirDb(':memory:');
const db = getDb();
const RUT = '66666666-6', P = '2026-12';
guardarEmpresa({ rut: RUT, razonSocial: 'Duplicada' });
const buena = guardarSucursal({ rutEmpresa: RUT, codigo: 'MACUL_4231', nombre: 'Macul 4231' });
const mala = guardarSucursal({ rutEmpresa: RUT, codigo: 'MACUL4231', nombre: 'Macul4231' });
const b = (folio) => ({ rutEmisor: RUT, tipoSisgen: 'BE', tipoSii: 39, folio, fecha: '2026-12-01', total: 1000 });
reemplazarDocsSisgen(buena, P, [b(1), b(2)]);
reemplazarDocsSisgen(mala, P, [b(1), b(2)]);
db.prepare("INSERT INTO xml_documentos (rut_emisor, tipo_sii, folio, sucursal_id, archivo, ruta, recibido_en) VALUES (?, 39, 1, ?, 'a.xml', 'a.xml', datetime('now'))").run(RUT, mala);
generarLlaveAgente(mala);

test('eliminar una sucursal creada por error: solo con su agente desactivado; la verdadera queda intacta', () => {
  assert.throws(() => eliminarSucursal(mala), /agente activo/);
  activarAgente(mala, false);
  assert.deepEqual(eliminarSucursal(mala), { rut: RUT, nombre: 'Macul4231', documentos: 2 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sucursales WHERE rut_empresa = ?').get(RUT).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM docs_sisgen WHERE sucursal_id = ?').get(buena).n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM agentes WHERE sucursal_id = ?').get(mala).n, 0);
  // El XML (uno por folio) no se pierde: queda sin sucursal
  assert.equal(db.prepare('SELECT sucursal_id FROM xml_documentos WHERE folio = 1').get().sucursal_id, null);
});

test('un agente que informa "MACUL4231" se reconoce como la sucursal "Macul 4231" (no crea otra)', () => {
  const cliente = db.prepare("INSERT INTO clientes (nombre) VALUES ('X') RETURNING id").get().id;
  db.prepare('UPDATE empresas SET cliente_id = ? WHERE rut = ?').run(cliente, RUT);
  const ag = agentePorLlave(generarLlaveInstalacion(cliente));
  const r = vincularAgente(ag, { rut: RUT, razonSocial: 'Duplicada', nombreSistema: 'MACUL4231' });
  assert.equal(r.sucursal_id, buena);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sucursales WHERE rut_empresa = ?').get(RUT).n, 1);
});
