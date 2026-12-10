import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cifrar, descifrar, estaCifrado } from '../lib/secreto.js';

const llave = crypto.randomBytes(32);

test('cifrar y descifrar la clave del correo', () => {
  const c = cifrar('Clave-De-Ejemplo-123', llave);
  assert.ok(estaCifrado(c));
  assert.ok(!c.includes('Clave-De-Ejemplo-123'));
  assert.notEqual(cifrar('Clave-De-Ejemplo-123', llave), c); // cada vez sale distinto (IV aleatorio)
  assert.equal(descifrar(c, llave), 'Clave-De-Ejemplo-123');
});

test('con otra llave o con el texto alterado no se puede descifrar', () => {
  const c = cifrar('secreto', llave);
  assert.throws(() => descifrar(c, crypto.randomBytes(32)));
  const partes = c.split(':');
  partes[4] = Buffer.from('otra cosa').toString('base64');
  assert.throws(() => descifrar(partes.join(':'), llave));
});
