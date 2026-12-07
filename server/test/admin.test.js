import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { abrirDb, guardarEmpresa } from '../db.js';
import { guardarCliente, asignarEmpresasACliente, crearUsuario, fijarClave, buscarUsuario } from '../usuarios.js';

process.env.PORTAL_SIN_CORREO = '1'; // las pruebas nunca envían correos de verdad
process.env.PORTAL_SOLICITUDES = '1'; // la solicitud de acceso está apagada en el portal, pero se sigue probando
abrirDb(':memory:');
const { default: apiRouter } = await import('../routes/api.js');

let servidor, base;
const CLAVE = 'ClavePrueba1';
before(async () => {
  guardarEmpresa({ rut: '11111111-1', razonSocial: 'Empresa A' });
  guardarEmpresa({ rut: '22222222-2', razonSocial: 'Empresa B' });
  const c = guardarCliente('Cliente A');
  asignarEmpresasACliente(c.id, ['11111111-1']);
  for (const [usuario, rol, clienteId] of [['jefe', 'admin', null], ['clientea', 'cliente', c.id]]) {
    const u = crearUsuario({ usuario, nombre: usuario, clave: CLAVE, rol, clienteId });
    fijarClave(u.id, CLAVE, { temporal: false });
  }
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => servidor.close());

async function sesion(usuario, clave = CLAVE) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario, clave }) });
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  return async (ruta, metodo = 'GET', cuerpo) => {
    const x = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', cookie }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: x.status, json: await x.json().catch(() => null) };
  };
}

test('un usuario de cliente no puede usar el panel de administración', async () => {
  const pedir = await sesion('clientea');
  assert.equal((await pedir('/api/admin/datos')).status, 403);
  assert.equal((await pedir('/api/admin/usuarios', 'POST', { usuario: 'otro', nombre: 'x', rol: 'admin' })).status, 403);
});

test('introducción: un usuario nuevo no la ha visto; al terminarla queda anotada y no vuelve a abrirse sola', async () => {
  const pedir = await sesion('clientea');
  assert.equal((await pedir('/api/auth/yo')).json.usuario.induccionVista, false);
  const r = await pedir('/api/auth/induccion-vista', 'POST');
  assert.equal(r.status, 200);
  assert.equal(r.json.usuario.induccionVista, true);
  assert.equal((await pedir('/api/auth/yo')).json.usuario.induccionVista, true);
});

test('el administrador ve clientes, razones sociales y usuarios', async () => {
  const pedir = await sesion('jefe');
  const d = (await pedir('/api/admin/datos')).json;
  assert.equal(d.clientes.length, 1);
  assert.equal(d.empresas.length, 2);
  assert.equal(d.usuarios.length, 2);
});

test('crear usuario devuelve una clave temporal que sirve para ingresar', async () => {
  const pedir = await sesion('jefe');
  const cliente = (await pedir('/api/admin/datos')).json.clientes[0];
  // Los usuarios de cliente se crean con su correo, que es su usuario para entrar
  assert.equal((await pedir('/api/admin/usuarios', 'POST', { usuario: 'sin.correo', nombre: 'Sin correo', rol: 'cliente', clienteId: cliente.id })).status, 400);
  const r = await pedir('/api/admin/usuarios', 'POST', { correo: 'Nuevo@Empresa.cl', nombre: 'Nuevo', rol: 'cliente', clienteId: cliente.id });
  assert.equal(r.status, 201);
  assert.equal(r.json.usuario, 'nuevo@empresa.cl');
  assert.ok(r.json.claveTemporal.length >= 10);
  assert.equal((await pedir('/api/admin/usuarios', 'POST', { correo: 'nuevo@empresa.cl', nombre: 'Otra vez', rol: 'cliente', clienteId: cliente.id })).status, 409);
  const nuevo = await sesion('nuevo@empresa.cl', r.json.claveTemporal);
  assert.equal((await nuevo('/api/empresas')).status, 403); // debe cambiar la clave temporal primero
});

test('asignar una razón social al cliente la hace visible para sus usuarios', async () => {
  const admin = await sesion('jefe');
  const cliente = await sesion('clientea');
  assert.deepEqual((await cliente('/api/empresas')).json.map((e) => e.rut), ['11111111-1']);
  const cid = (await admin('/api/admin/datos')).json.clientes[0].id;
  assert.equal((await admin('/api/admin/empresas/22222222-2/cliente', 'PUT', { clienteId: cid })).status, 200);
  assert.deepEqual((await cliente('/api/empresas')).json.map((e) => e.rut).sort(), ['11111111-1', '22222222-2']);
  await admin('/api/admin/empresas/22222222-2/cliente', 'PUT', { clienteId: null });
  assert.deepEqual((await cliente('/api/empresas')).json.map((e) => e.rut), ['11111111-1']);
});

test('desactivar un cliente: sus usuarios pierden la sesión', async () => {
  const admin = await sesion('jefe');
  const cliente = await sesion('clientea');
  const cid = (await admin('/api/admin/datos')).json.clientes[0].id;
  await admin(`/api/admin/clientes/${cid}`, 'PATCH', { activo: false });
  assert.equal((await cliente('/api/empresas')).status, 401);
  const otra = await sesion('clientea');
  assert.deepEqual((await otra('/api/empresas')).json, []); // cliente inactivo: no ve datos
  await admin(`/api/admin/clientes/${cid}`, 'PATCH', { activo: true });
});

test('tabla de clientes y ficha: solo para el equipo Sisgen', async () => {
  const admin = await sesion('jefe');
  const t = (await admin('/api/admin/tabla')).json;
  assert.equal(t.clientes.length, 1);
  assert.deepEqual(t.clientes[0].ruts, ['11111111-1']);
  assert.equal(t.clientes[0].estado, 'sinDatos');
  assert.deepEqual(t.sinCliente.map((e) => e.rut), ['22222222-2']);
  const f = await admin(`/api/admin/clientes/${t.clientes[0].id}/ficha`);
  assert.equal(f.status, 200);
  assert.equal(f.json.razones[0].rut, '11111111-1');
  assert.ok(f.json.usuarios.some((u) => u.usuario === 'clientea'));
  assert.equal((await admin('/api/admin/clientes/999/ficha')).status, 404);
  const cliente = await sesion('clientea');
  assert.equal((await cliente('/api/admin/tabla')).status, 403);
  assert.equal((await cliente(`/api/admin/clientes/${t.clientes[0].id}/ficha`)).status, 403);
});

test('protecciones: no desactivarse a sí mismo ni dejar el portal sin administradores', async () => {
  const admin = await sesion('jefe');
  const yo = buscarUsuario('jefe');
  assert.equal((await admin(`/api/admin/usuarios/${yo.id}`, 'PATCH', { activo: false })).status, 400);
  assert.equal((await admin(`/api/admin/usuarios/${yo.id}/restablecer`, 'POST')).status, 400);
});

test('restablecer clave entrega una nueva clave temporal y cierra la sesión del usuario', async () => {
  const admin = await sesion('jefe');
  const cliente = await sesion('clientea');
  const r = await admin(`/api/admin/usuarios/${buscarUsuario('clientea').id}/restablecer`, 'POST');
  assert.equal(r.status, 200);
  assert.equal((await cliente('/api/empresas')).status, 401);
  assert.equal((await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: 'clientea', clave: CLAVE }) })).status, 401);
});

test('solicitud de acceso: queda pendiente, el cliente se sugiere por el RUT y al aprobar se entra con el correo', async () => {
  const { rutValido } = await import('../solicitudes.js');
  assert.equal(rutValido('11.111.111-1'), '11111111-1');
  assert.equal(rutValido('11.111.111-2'), null); // dígito verificador incorrecto
  const publico = async (cuerpo) => {
    const x = await fetch(`${base}/api/auth/solicitar-acceso`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    return x.status;
  };
  assert.equal(await publico({ nombre: 'Rosa Pérez', correo: 'no-es-correo', rutEmpresa: '11.111.111-1' }), 400);
  assert.equal(await publico({ nombre: 'Rosa Pérez', correo: 'rosa@empresa-a.cl', rutEmpresa: '11.111.111-2' }), 400);
  assert.equal(await publico({ nombre: 'Rosa Pérez', correo: 'rosa@empresa-a.cl', rutEmpresa: '11.111.111-1' }), 200);
  // Repetirla no crea otra; un RUT que no está en el portal se responde igual (no se revela qué empresas existen)
  assert.equal(await publico({ nombre: 'Rosa Pérez', correo: 'rosa@empresa-a.cl', rutEmpresa: '11.111.111-1' }), 200);
  assert.equal(await publico({ nombre: 'Juan Soto', correo: 'juan@otra.cl', rutEmpresa: '33.333.333-3' }), 200);

  // Sin aprobar, no puede entrar
  const sinAprobar = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'rosa@empresa-a.cl', clave: 'x' }) });
  assert.equal(sinAprobar.status, 401);

  const admin = await sesion('jefe');
  assert.equal((await admin('/api/admin/datos')).json.solicitudesPendientes, 2);
  const lista = (await admin('/api/admin/solicitudes')).json;
  const rosa = lista.find((x) => x.correo === 'rosa@empresa-a.cl');
  assert.equal(lista.filter((x) => x.correo === 'rosa@empresa-a.cl').length, 1);
  assert.equal(rosa.razon_social, 'Empresa A');
  assert.ok(rosa.cliente_sugerido);
  assert.equal(lista.find((x) => x.correo === 'juan@otra.cl').razon_social, null);
  // Un cliente no puede aprobar (403; o 401 si una prueba anterior desactivó su cliente)
  assert.ok([401, 403].includes((await (await sesion('clientea'))(`/api/admin/solicitudes/${rosa.id}/aprobar`, 'POST', { clienteId: rosa.cliente_sugerido })).status));

  const r = await admin(`/api/admin/solicitudes/${rosa.id}/aprobar`, 'POST', { clienteId: rosa.cliente_sugerido });
  assert.equal(r.status, 200);
  assert.equal(r.json.usuario, 'rosa@empresa-a.cl');
  assert.equal((await admin(`/api/admin/solicitudes/${rosa.id}/aprobar`, 'POST', { clienteId: rosa.cliente_sugerido })).status, 400); // ya resuelta
  const nueva = await sesion('rosa@empresa-a.cl', r.json.claveTemporal);
  assert.equal((await nueva('/api/empresas')).status, 403); // debe cambiar la clave temporal primero
  const juan = lista.find((x) => x.correo === 'juan@otra.cl');
  assert.equal((await admin(`/api/admin/solicitudes/${juan.id}/rechazar`, 'POST')).status, 200);
  assert.equal((await admin('/api/admin/datos')).json.solicitudesPendientes, 0);
});

test('sin cuenta de envío configurada, los correos no salen pero quedan anotados (sin la clave)', async () => {
  const { enviarCorreo, listarCorreos } = await import('../correo.js');
  const r = await enviarCorreo({ para: 'x@y.cl', asunto: 'Prueba', html: '<p>clave: SECRETA</p>', tipo: 'prueba', resumen: 'Prueba' });
  assert.equal(r.enviado, false);
  const anotado = listarCorreos().find((c) => c.tipo === 'prueba');
  assert.equal(anotado.estado, 'sin_configurar');
  assert.ok(!JSON.stringify(anotado).includes('SECRETA'));
});
