import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { PROXY_CONFIABLE } from '../config.js';
import { abrirDb } from '../db.js';
import authRouter from '../routes/auth.js';

const app = express();
app.set('trust proxy', PROXY_CONFIABLE);

/** IP que Express le asigna a una petición que llega desde `remota` con esa cabecera X-Forwarded-For. */
function ipVista(remota, xff) {
  const req = Object.create(app.request);
  req.app = app;
  req.socket = req.connection = { remoteAddress: remota };
  req.headers = xff ? { 'x-forwarded-for': xff } : {};
  return req.ip;
}

test('detrás de Nginx en Docker: la IP real es la última que agrega el proxy', () => {
  // Cloudflare agrega la IP del cliente a lo que este haya enviado; Nginx agrega $remote_addr (la real)
  assert.equal(ipVista('172.18.0.5', '6.6.6.6, 200.1.1.1, 200.1.1.1'), '200.1.1.1');
  assert.equal(ipVista('::ffff:172.18.0.5', '200.1.1.1'), '200.1.1.1');
});

test('detrás de un proxy en la misma máquina (Caddy, túnel)', () => {
  assert.equal(ipVista('127.0.0.1', '200.1.1.1'), '200.1.1.1');
  assert.equal(ipVista('::1', '200.1.1.1'), '200.1.1.1');
});

test('conexión directa desde internet: no se le cree X-Forwarded-For', () => {
  assert.equal(ipVista('200.1.1.1', '6.6.6.6'), '200.1.1.1');
  assert.equal(ipVista('200.1.1.1'), '200.1.1.1');
});

test('el freno de inicios de sesión fallidos es por IP del cliente, no global', async () => {
  abrirDb(':memory:');
  const servidor = express().set('trust proxy', PROXY_CONFIABLE).use(express.json()).use('/api/auth', authRouter)
    .listen(0, '127.0.0.1');
  await new Promise((ok) => servidor.once('listening', ok));
  const url = `http://127.0.0.1:${servidor.address().port}/api/auth/login`;
  const login = (ip, clave) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ usuario: 'nadie', clave }),
  }).then((r) => r.status);
  try {
    for (let i = 0; i < 20; i++) assert.equal(await login('200.1.1.1', 'mala'), 401);
    assert.equal(await login('200.1.1.1', 'mala'), 429);   // la IP que falló 20 veces queda frenada
    assert.equal(await login('200.2.2.2', 'mala'), 401);   // otra IP detrás del mismo proxy, no
  } finally {
    servidor.close();
  }
});
