import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, getDb } from '../db.js';
import { generarLlaveInstalacion, generarLlaveAgente, activarAgentePorId, borrarLlavesSinUsar } from '../agentes.js';

abrirDb(':memory:');
const db = getDb();
const cliente = db.prepare("INSERT INTO clientes (nombre) VALUES ('Prueba') RETURNING id").get().id;
const ids = () => db.prepare('SELECT id FROM agentes ORDER BY id').all().map((a) => a.id);
const ultimo = () => db.prepare('SELECT MAX(id) AS id FROM agentes').get().id;

test('llaves de instalación sin usar: desactivar las borra; las que esperan más de 7 días se borran solas', () => {
  generarLlaveInstalacion(cliente);
  const sinUsar = ultimo();
  generarLlaveInstalacion(cliente);
  const vieja = ultimo();
  db.prepare("UPDATE agentes SET creado_en = datetime('now', '-8 days') WHERE id = ?").run(vieja);
  generarLlaveInstalacion(cliente);
  const reciente = ultimo();
  // Un agente que sí se conectó (con su sucursal), desactivado: se mantiene
  guardarEmpresa({ rut: '55555555-5', razonSocial: 'Conectada' });
  const suc = guardarSucursal({ rutEmpresa: '55555555-5', codigo: 'A', nombre: 'Centro' });
  generarLlaveAgente(suc);
  const conectado = ultimo();
  db.prepare("UPDATE agentes SET ultimo_contacto = datetime('now', '-30 days'), creado_en = datetime('now', '-30 days') WHERE id = ?").run(conectado);
  assert.equal(activarAgentePorId(conectado, false), true);

  assert.equal(activarAgentePorId(sinUsar, false), true);
  assert.deepEqual(ids(), [vieja, reciente, conectado]); // desactivar la llave sin usar la borró
  assert.equal(borrarLlavesSinUsar(), 1);
  assert.deepEqual(ids(), [reciente, conectado]); // la de 8 días se fue; la reciente y el agente real quedan
  assert.equal(db.prepare('SELECT activo FROM agentes WHERE id = ?').get(conectado).activo, 0);
});
