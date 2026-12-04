import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDb, guardarEmpresa, guardarSucursal, reemplazarDocsSisgen, guardarSincronizacionRcv, anotarErrorSii, errorSii, getDb } from '../db.js';

abrirDb(':memory:');
const { calcularCuadratura } = await import('../lib/cuadratura/resumen.js');
const { errorDeSalida, armarColaNocturna } = await import('../programador.js');

test('el error del último intento de consulta al SII se muestra hasta que una consulta resulta bien', () => {
  guardarEmpresa({ rut: '22222222-2', razonSocial: 'Empresa B' });
  const s = guardarSucursal({ rutEmpresa: '22222222-2', codigo: 'A', nombre: 'Casa matriz' });
  reemplazarDocsSisgen(s, '2026-12', [{ rutEmisor: '22222222-2', tipoSisgen: 'FE', tipoSii: 33, folio: 10, fecha: '2026-12-01', total: 1000 }]);

  assert.equal(calcularCuadratura('22222222-2', '2026-12').siiError, null);
  anotarErrorSii('22222222-2', '2026-12', 'RCV: 99 sin respuesta');
  const c = calcularCuadratura('22222222-2', '2026-12');
  assert.equal(c.siiConsultadoEn, null);
  assert.equal(c.siiError.mensaje, 'RCV: 99 sin respuesta');

  // Consulta buena posterior: el error ya no se muestra; al borrarlo, desaparece
  guardarSincronizacionRcv('22222222-2', '2026-12', [], []);
  getDb().prepare("UPDATE sii_errores SET intentado_en = datetime('now','localtime','-1 hour')").run();
  assert.equal(calcularCuadratura('22222222-2', '2026-12').siiError, null);
  anotarErrorSii('22222222-2', '2026-12', null);
  assert.equal(errorSii('22222222-2', '2026-12'), null);
});

test('mensaje de error de la consulta hecha con el certificado del servidor', () => {
  assert.equal(errorDeSalida('Consultando…\n  ✗ Token inválido\n', 1), 'Token inválido');
  assert.equal(errorDeSalida('algo\nError final\n', 1), 'Error final');
  assert.equal(errorDeSalida('', 3), 'terminó con código 3');
});

test('la revisión nocturna no repite los meses recientes (esos se consultan en cada ronda)', () => {
  const hoy = new Date(2026, 11, 2); // 2 de diciembre: diciembre y noviembre son recientes
  const cola = armarColaNocturna([{ rut: '1-9', razon_social: 'X' }], () => [{ tipo_sii: 33, fecha_autorizacion: '2026-09-15' }], hoy);
  assert.deepEqual(cola.map((x) => x.periodo), ['2026-09', '2026-10']);
});

test('sucursales que aún no envían sus ventas del mes: el total del mes queda pendiente, sin alerta', async () => {
  const { sucursalesSinVentas } = await import('../lib/cuadratura/resumen.js');
  guardarEmpresa({ rut: '33333333-3', razonSocial: 'Empresa C' });
  const a = guardarSucursal({ rutEmpresa: '33333333-3', codigo: 'A', nombre: 'Al día' });
  const b = guardarSucursal({ rutEmpresa: '33333333-3', codigo: 'B', nombre: 'Atrasada' });
  reemplazarDocsSisgen(a, '2026-12', [{ rutEmisor: '33333333-3', tipoSisgen: 'BE', tipoSii: 39, folio: 1, fecha: '2026-12-09', total: 1000 }]);
  reemplazarDocsSisgen(b, '2026-11', [{ rutEmisor: '33333333-3', tipoSisgen: 'BE', tipoSii: 39, folio: 2, fecha: '2026-11-28', total: 1000 }]);
  const hoy = new Date(2026, 11, 10);
  assert.deepEqual(sucursalesSinVentas('33333333-3', '2026-12', hoy), [{ nombre: 'Atrasada', ultimaVenta: '2026-11-28' }]);
  // Noviembre: "Atrasada" vendió hasta el 28 (dentro de la tolerancia de 2 días); "Al día" no vendía aún
  assert.deepEqual(sucursalesSinVentas('33333333-3', '2026-11', hoy), []);
});

test('plazo del IVA: hasta el día 20 del mes siguiente; después el mes queda declarado', async () => {
  const { plazoIva, mesDeclarado, periodoPorDefecto } = await import('../lib/cuadratura/resumen.js');
  assert.equal(plazoIva('2026-11'), '2026-12-20');
  assert.equal(plazoIva('2026-12'), '2027-01-20');
  assert.equal(mesDeclarado('2026-11', new Date(2026, 11, 20)), false);
  assert.equal(mesDeclarado('2026-11', new Date(2026, 11, 21)), true);
  const e = { periodos: ['2026-12', '2026-11'], ultimoPeriodoSisgen: '2026-12' };
  assert.equal(periodoPorDefecto(e, new Date(2026, 11, 2)), '2026-11');  // 2 de diciembre: se declara noviembre
  assert.equal(periodoPorDefecto(e, new Date(2026, 11, 21)), '2026-12');
});

test('usuarios de cliente con correo: se ingresa con el correo y no se repite', async () => {
  const { guardarCliente, crearUsuario, buscarUsuario, correoEnUso, esCorreo, iniciarSesion } = await import('../usuarios.js');
  const c = guardarCliente('Cliente Correo');
  const u = crearUsuario({ usuario: 'ana@empresa.cl', correo: 'ana@empresa.cl', nombre: 'Ana', clave: 'Clave-segura-123', rol: 'cliente', clienteId: c.id });
  assert.equal(buscarUsuario('ANA@empresa.cl').id, u.id);
  assert.ok(correoEnUso('ana@empresa.cl'));
  assert.equal(correoEnUso('ana@empresa.cl', u.id), null);
  assert.equal(esCorreo('no-es-correo'), false);
  assert.equal(iniciarSesion('ana@empresa.cl', 'Clave-segura-123', null).ok, true);
});

test('ventas de sucursales no conectadas al portal: avisos informativos, no alertas', async () => {
  const { marcarVentasNoConectadas } = await import('../lib/cuadratura/resumen.js');
  const cafs = [{ tipo_sii: 33, desde: 1, hasta: 100 }, { tipo_sii: 39, desde: 1, hasta: 1000 }];
  const alertas = [
    { codigo: 'SOLO_EN_SII', nivel: 'media', tipoSii: 33, folio: 50 },   // folio de una sucursal conectada: sigue siendo alerta
    { codigo: 'SOLO_EN_SII', nivel: 'media', tipoSii: 33, folio: 5000 }, // folio ajeno: aviso
    { codigo: 'FOLIOS_FUERA_DE_SISGEN', nivel: 'alta', tipoSii: 39, folio: 5000, folioHasta: 9000 },
    { codigo: 'RESUMEN_DIFERENTE', nivel: 'alta', tipoSii: 39, sisgenDocs: 10, siiDocs: 500, monto: -1 },
  ];
  assert.equal(marcarVentasNoConectadas(alertas, cafs), true);
  assert.equal(alertas[0].nivel, 'media');
  assert.equal(alertas[1].nivel, 'baja');
  assert.equal(alertas[3].codigo, 'RESUMEN_PENDIENTE');
});
