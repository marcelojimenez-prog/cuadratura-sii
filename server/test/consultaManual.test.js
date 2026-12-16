import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, reemplazarDocsSisgen, guardarSincronizacionRcv, getDb } from '../db.js';

abrirDb(':memory:');
const { calcularCuadratura } = await import('../lib/cuadratura/resumen.js');
const { iniciarConsulta, estadoConsulta, ESPERA_ENTRE_CONSULTAS_MS } = await import('../consultaManual.js');
const { periodosRecientes, siguienteDeCola } = await import('../programador.js');

const RUT = '55555555-5', MES = '2026-11';
const boleta = (folio, mas = {}) => ({ rutEmisor: RUT, tipoSisgen: 'BE', tipoSii: 39, folio, fecha: '2026-11-10', total: 1000, ...mas });
guardarEmpresa({ rut: RUT, razonSocial: 'Empresa Republica' });
const suc = guardarSucursal({ rutEmpresa: RUT, codigo: 'A', nombre: 'Centro' });
reemplazarDocsSisgen(suc, MES, [boleta(1), boleta(2), boleta(3)]);
// La boleta 2 nunca se envió (sin Track ID); las demás sí
const env = getDb().prepare(`INSERT INTO envios_sii (rut_emisor, tipo_sii, folio, sucursal_id, fecha, track_id, estado_envio, estado_sii, actualizado_en)
  VALUES (?, 39, ?, ?, '2026-11-10', ?, ?, ?, datetime('now'))`);
env.run(RUT, 1, suc, '100', 'REC', 'DOK');
env.run(RUT, 2, suc, null, null, null);
env.run(RUT, 3, suc, '101', 'REC', 'DOK');

const preguntadas = [];
let codigo = 'FAU';
// El Registro de Ventas del SII se actualiza con retraso: sigue con 2 boletas aunque ya aceptó la republicada
const cliente = {
  rcvResumen: async () => [{ tipoSii: 39, nombre: 'Boleta electrónica', tipoIngreso: 'RESUMEN', totDoc: 2, montoNeto: 1681, montoExento: 0, montoIva: 319, montoTotal: 2000 }],
  rcvDetalle: async () => [],
  estadoBoleta: async (b) => { preguntadas.push(b.folio); return { http: 200, respuesta: { codigo, descripcion: 'x' } }; },
};
const estadoDe = (folio) => calcularCuadratura(RUT, MES).documentos.find((d) => d.folio === folio).estado;

test('boleta sin enviar que después se republica: al actualizar se pregunta al SII y la alerta se va', async () => {
  assert.equal(estadoDe(2), 'FALTA_EN_SII');
  // El SII aún no la tiene: sigue en alerta
  await iniciarConsulta(RUT, MES, { cliente });
  assert.deepEqual(preguntadas, [2]); // solo la que está con problema, no todo el mes
  assert.deepEqual(estadoConsulta(RUT, MES).resultado, { verificadas: 1, conProblema: 1, sinRespuesta: 0 });
  assert.equal(estadoDe(2), 'FALTA_EN_SII');
  // Muy seguido no se vuelve a consultar; pasado el minuto, sí
  assert.throws(() => iniciarConsulta(RUT, MES, { cliente }), (e) => e.status === 429);
  codigo = 'DOK';
  await iniciarConsulta(RUT, MES, { cliente, ahora: Date.now() + ESPERA_ENTRE_CONSULTAS_MS + 1000 });
  assert.equal(estadoDe(2), 'OK');
  assert.equal(calcularCuadratura(RUT, MES).alertas.some((a) => a.folio === 2), false);
});

test('boleta que el SII acepta en la primera consulta (nunca antes preguntada): la alerta se va de una vez', async () => {
  codigo = 'DOK';
  reemplazarDocsSisgen(suc, '2026-10', [boleta(10, { fecha: '2026-10-10' }), boleta(11, { fecha: '2026-10-10', sinXml: true })]);
  assert.ok(calcularCuadratura(RUT, '2026-10').alertas.some((a) => a.folio === 11));
  await iniciarConsulta(RUT, '2026-10', { cliente });
  assert.equal(calcularCuadratura(RUT, '2026-10').alertas.some((a) => a.folio === 11), false);
});

test('sin equipo conectado o con error del SII se avisa en palabras simples', async () => {
  assert.throws(() => iniciarConsulta(RUT, '2026-09', { cliente: null }), (e) => e.status === 409);
  await iniciarConsulta(RUT, '2026-09', { cliente: { ...cliente, rcvResumen: async () => { throw new Error('detalle interno'); } } });
  const e = estadoConsulta(RUT, '2026-09');
  assert.equal(e.enCurso, false);
  assert.match(e.error, /^El SII no respondió/);
});

test('el mes anterior se consulta durante el día hasta el plazo del IVA', () => {
  const dia = (n) => new Date(2026, 11, n);
  assert.deepEqual(periodosRecientes(dia(14), 20), ['2026-11', '2026-12']);
  assert.deepEqual(periodosRecientes(dia(21), 20), ['2026-12']);
  assert.deepEqual(periodosRecientes(dia(14)), ['2026-12']); // la revisión completa sigue hasta el 10
});

test('revisión nocturna: los equipos apagados quedan pendientes y no frenan a los demás', () => {
  const cola = [{ emp: { rut: 'A' }, periodo: '2026-10' }, { emp: { rut: 'B' }, periodo: '2026-10' }];
  assert.equal(siguienteDeCola(cola, (r) => r === 'B').emp.rut, 'B');
  assert.equal(siguienteDeCola(cola, (r) => r === 'B'), null);
  assert.equal(cola.length, 1);
  assert.equal(siguienteDeCola(cola, () => true).emp.rut, 'A'); // al conectarse se consulta
});

test('rechazado al enviarlo pero ya incluido en el total del SII: no se pide republicarlo', () => {
  const r2 = '66666661-1';
  guardarEmpresa({ rut: r2, razonSocial: 'Empresa Rechazo' });
  const s2 = guardarSucursal({ rutEmpresa: r2, codigo: 'A', nombre: 'Centro' });
  reemplazarDocsSisgen(s2, MES, [boleta(1, { rutEmisor: r2 })]);
  env.run(r2, 1, s2, '100', 'REC', 'RCH');
  const total = (docs) => guardarSincronizacionRcv(r2, MES, [{ tipoSii: 39, nombre: 'Boleta', tipoIngreso: 'RESUMEN', totDoc: docs, montoNeto: 0, montoExento: 0, montoIva: 0, montoTotal: docs * 1000 }], []);
  total(0);
  assert.equal(calcularCuadratura(r2, MES).rechazosEnvio?.documentos, 1);
  total(1);
  assert.equal(calcularCuadratura(r2, MES).rechazosEnvio, null);
});

test('"Actualizar con el SII" trae primero las ventas de Sisgen: lo eliminado en Sisgen se va al momento', async () => {
  const MES2 = '2026-08';
  reemplazarDocsSisgen(suc, MES2, [boleta(30, { fecha: '2026-08-10' }), boleta(31, { fecha: '2026-08-10', sinXml: true })]);
  assert.ok(calcularCuadratura(RUT, MES2).alertas.some((a) => a.folio === 31));
  // El agente "envía" las ventas del mes, ya sin la boleta 31 (se eliminó en Sisgen)
  let etapaMientras = null;
  const pedir = async (agentes, periodo) => {
    etapaMientras = estadoConsulta(RUT, periodo).etapa;
    reemplazarDocsSisgen(suc, periodo, [boleta(30, { fecha: '2026-08-10' })]);
    return { pedidas: agentes.length, recibidas: agentes.length };
  };
  await iniciarConsulta(RUT, MES2, { cliente, agentes: [1], pedir });
  assert.equal(etapaMientras, 'ventas');
  const e = estadoConsulta(RUT, MES2);
  assert.deepEqual(e.ventas, { pedidas: 1, recibidas: 1 });
  assert.equal(e.etapa, null);
  assert.equal(calcularCuadratura(RUT, MES2).alertas.some((a) => a.folio === 31), false);
});

test('pedir ventas: espera a que el agente envíe el mes; sin respuesta sigue igual; no repite la consulta al SII', async () => {
  const { pedirVentas, mesRecibido, mesesUrgentes, registrarCorreccion, _limpiar } = await import('../correcciones.js');
  const espera = pedirVentas([7, 8], '2026-07', 300);
  assert.deepEqual(mesesUrgentes(7), ['2026-07']); // va en la respuesta del próximo /hola
  // El agente 7 envía el mes; el 8 (antiguo o lento) no responde a tiempo
  assert.equal(mesRecibido({ id: 7, rut: RUT }, '2026-07'), false); // pedido a mano: no programa otra consulta al SII
  assert.deepEqual(await espera, { pedidas: 2, recibidas: 1 });
  assert.deepEqual(mesesUrgentes(7), []);
  // Un documento corregido sí programa la consulta al SII cuando llega el mes
  registrarCorreccion({ id: 9, rut: RUT }, ['2026-07']);
  assert.equal(mesRecibido({ id: 9, rut: RUT }, '2026-07'), true);
  _limpiar();
});
