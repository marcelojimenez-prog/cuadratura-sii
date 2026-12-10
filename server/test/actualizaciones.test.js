import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actualizacionPara, compararVersiones, listoParaActualizar } from '../actualizaciones.js';

const m = { version: '1.6.1', sha256: 'ab', firma: 'x', archivo: 'SisgenAgente-1.6.1.exe', agentes: [3] };

test('compara versiones por número', () => {
  assert.equal(compararVersiones('1.10.0', '1.9.9'), 1);
  assert.equal(compararVersiones('1.6', '1.6.0'), 0);
  assert.equal(compararVersiones('1.5.0', '1.6.0'), -1);
});

test('se ofrece solo al agente piloto y solo si tiene una versión más antigua', () => {
  assert.deepEqual(actualizacionPara(3, '1.6.0', m), { version: '1.6.1', sha256: 'ab', firma: 'x' });
  assert.equal(actualizacionPara(4, '1.6.0', m), null);   // no está en la lista
  assert.equal(actualizacionPara(3, '1.6.1', m), null);   // ya la tiene
  assert.equal(actualizacionPara(3, '1.5.0', m), null);   // no sabe actualizarse
  assert.ok(actualizacionPara(4, '1.6.0', { ...m, agentes: 'todos' }));
  assert.equal(actualizacionPara(3, '1.6.0', null), null);
});

test('con dos publicaciones se ofrece la más nueva que le corresponda al agente', () => {
  const github = { version: '1.8.0', sha256: 'a8', firma: 'f8', agentes: 'todos' };
  const piloto = { version: '1.9.0', sha256: 'a9', firma: 'f9', agentes: [3] };
  assert.equal(actualizacionPara(3, '1.7.0', [github, piloto]).version, '1.9.0');
  assert.equal(actualizacionPara(4, '1.7.0', [github, piloto]).version, '1.8.0');
  assert.equal(actualizacionPara(4, '1.8.0', [github, piloto]), null);
  assert.equal(actualizacionPara(4, '1.7.0', []), null);
});

test('la actualización se ofrece tras 5 minutos de conexión sin cortes', () => {
  const min = 60000, t0 = 1e12;
  assert.equal(listoParaActualizar(901, t0), false);            // recién parte
  assert.equal(listoParaActualizar(901, t0 + 2 * min), false);
  assert.equal(listoParaActualizar(901, t0 + 4 * min), false);
  assert.equal(listoParaActualizar(901, t0 + 5 * min), true);   // 5 minutos seguidos
  assert.equal(listoParaActualizar(901, t0 + 10 * min), false); // 5 min sin saludar: volvió a partir
  assert.equal(listoParaActualizar(901, t0 + 15 * min), false); // de nuevo sin saludar
  assert.equal(listoParaActualizar(901, t0 + 17 * min), false);
  assert.equal(listoParaActualizar(901, t0 + 19 * min), false);
  assert.equal(listoParaActualizar(901, t0 + 20 * min), true);
});
