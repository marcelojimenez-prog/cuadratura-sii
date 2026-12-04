// Cesión de facturas (factoring), como la pantalla "Cesión" de Sisgen: el cliente elige la factura y el
// factoring (cesionario); el portal guarda la cesión "por enviar" y el agente de la razón social la firma
// con su certificado (que nunca sale de su servidor), la envía al SII y el portal consulta su Track ID.
import { getDb, transaccion } from './db.js';
import { rutValido } from './solicitudes.js';
import { esCorreo } from './usuarios.js';

/** Tipos que se pueden ceder: factura afecta y exenta. */
export const TIPOS_CEDIBLES = new Set([33, 34]);
/** Facturas que se listan para ceder: las de los últimos días (el resto se busca por folio). */
export const DIAS_LISTA = 120;
// REGISTRADO = ya está en el Registro de Ventas del SII (aceptada)
const ESTADOS_SII_CEDIBLES = new Set(['ACEPTADO', 'REPARO', 'REGISTRADO']);

const hoy = () => new Date().toISOString().slice(0, 10);
const haceDias = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const texto = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

/** Última cesión de cada documento (la vigente, o la rechazada si fue la última). */
const ULTIMA_CESION = `SELECT c.* FROM cesiones c
  WHERE c.id = (SELECT MAX(id) FROM cesiones x WHERE x.rut_emisor = c.rut_emisor AND x.tipo_sii = c.tipo_sii AND x.folio = c.folio)`;

/**
 * Facturas de la razón social para la pantalla "Ceder documentos", con su estado en el SII y su cesión.
 * @param {string} rut
 * @param {{ folio?: number }} [filtro] con folio busca esa factura en cualquier fecha
 */
export function facturasParaCeder(rut, filtro = {}) {
  const porFolio = Number.isInteger(filtro.folio) && filtro.folio > 0;
  const filas = getDb().prepare(
    `SELECT x.tipo_sii, x.folio, x.fecha, x.rut_receptor, x.nombre_receptor, x.total, s.nombre AS sucursal,
            d.estado AS estado_sii, d.motivo AS motivo_sii,
            c.id AS cesion_id, c.estado AS cesion_estado, c.cesionario_razon, c.monto AS cesion_monto, c.resultado AS cesion_resultado,
            c.track_id AS cesion_track, c.creado_en AS cesion_creada
       FROM xml_documentos x
       LEFT JOIN sucursales s ON s.id = x.sucursal_id
       LEFT JOIN docs_sii d ON d.rut_emisor = x.rut_emisor AND d.tipo_sii = x.tipo_sii AND d.folio = x.folio
       LEFT JOIN (${ULTIMA_CESION}) c ON c.rut_emisor = x.rut_emisor AND c.tipo_sii = x.tipo_sii AND c.folio = x.folio
      WHERE x.rut_emisor = ? AND x.tipo_sii IN (33, 34)
        AND ${porFolio ? 'x.folio = ?' : 'x.fecha >= ?'}
      ORDER BY x.fecha DESC, x.folio DESC
      LIMIT 500`
  ).all(rut, porFolio ? filtro.folio : haceDias(DIAS_LISTA));
  return filas.map((f) => ({
    tipoSii: f.tipo_sii, folio: f.folio, fecha: f.fecha, rutReceptor: f.rut_receptor, receptor: f.nombre_receptor,
    total: f.total, sucursal: f.sucursal, estadoSii: f.estado_sii ?? null, motivoSii: f.motivo_sii ?? null,
    cesion: f.cesion_id ? {
      id: f.cesion_id, estado: f.cesion_estado, cesionario: f.cesionario_razon, monto: f.cesion_monto,
      resultado: f.cesion_resultado, trackId: f.cesion_track, creada: f.cesion_creada,
    } : null,
    ...motivoNoCedible(f),
  }));
}

/** Por qué una factura no se puede ceder ahora (o cedible: true). */
function motivoNoCedible(f) {
  if (f.cesion_id && f.cesion_estado !== 'rechazada') {
    return { cedible: false, motivo: f.cesion_estado === 'aceptada' ? 'Ya fue cedida' : 'Tiene una cesión en curso' };
  }
  if (!f.estado_sii) return { cedible: false, motivo: 'El SII aún no confirma esta factura' };
  if (!ESTADOS_SII_CEDIBLES.has(f.estado_sii)) return { cedible: false, motivo: 'El SII no la tiene aceptada' };
  return { cedible: true, motivo: null };
}

/** Factorings que la razón social ya usó (los más recientes primero), para elegirlos de una lista. */
export const cesionariosDe = (rut) => getDb().prepare(
  'SELECT rut, razon_social AS razonSocial, direccion, correo FROM cesionarios WHERE rut_empresa = ? ORDER BY usado_en DESC LIMIT 50'
).all(rut);

const error = (msg) => Object.assign(new Error(msg), { status: 400 });

/**
 * Guarda la cesión de una factura ("por enviar": la enviará el agente de la razón social).
 * Revisa lo mismo que Sisgen antes de ceder: que la factura exista y esté aceptada, y que no esté ya cedida.
 */
export function crearCesion(rut, datos, usuarioId) {
  const tipo = Number(datos?.tipoSii), folio = Number(datos?.folio);
  if (!TIPOS_CEDIBLES.has(tipo) || !Number.isInteger(folio) || folio <= 0) throw error('Factura no válida');

  const cesRut = rutValido(datos.cesionario?.rut);
  if (!cesRut) throw error('El RUT del factoring no es válido');
  if (cesRut === rut) throw error('No puedes ceder la factura a tu misma empresa');
  const cesionario = {
    rut: cesRut,
    razonSocial: texto(datos.cesionario?.razonSocial, 100),
    direccion: texto(datos.cesionario?.direccion, 80),
    correo: texto(datos.cesionario?.correo, 80).toLowerCase(),
  };
  if (!cesionario.razonSocial) throw error('Falta la razón social del factoring');
  if (!cesionario.direccion) throw error('Falta la dirección del factoring');
  if (!esCorreo(cesionario.correo)) throw error('El correo del factoring no es válido');

  const correoCedente = texto(datos.correoCedente, 80).toLowerCase();
  if (!esCorreo(correoCedente)) throw error('Tu correo de contacto no es válido');
  const correoDeudor = texto(datos.correoDeudor, 80).toLowerCase() || null;
  if (correoDeudor && !esCorreo(correoDeudor)) throw error('El correo del deudor no es válido');
  const vencimiento = String(datos.vencimiento ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimiento) || Number.isNaN(Date.parse(vencimiento))) throw error('La fecha de vencimiento no es válida');
  if (vencimiento < hoy()) throw error('La fecha de vencimiento ya pasó');
  if (datos.declaracion !== true) throw error('Debes aceptar la declaración jurada');

  return transaccion((d) => {
    const [f] = facturasParaCeder(rut, { folio }).filter((x) => x.tipoSii === tipo);
    if (!f) throw error('No encontramos esa factura en el portal');
    if (!f.cedible) throw error(`No se puede ceder: ${f.motivo.toLowerCase()}`);
    const monto = Math.round(Number(datos.monto));
    if (!Number.isFinite(monto) || monto <= 0) throw error('El monto no es válido');
    if (monto > Math.round(f.total ?? 0)) throw error('El monto no puede ser mayor que el total de la factura');

    d.prepare(`INSERT INTO cesionarios (rut_empresa, rut, razon_social, direccion, correo) VALUES (?,?,?,?,?)
               ON CONFLICT(rut_empresa, rut) DO UPDATE SET razon_social = excluded.razon_social, direccion = excluded.direccion,
                 correo = excluded.correo, usado_en = datetime('now','localtime')`)
      .run(rut, cesionario.rut, cesionario.razonSocial, cesionario.direccion, cesionario.correo);
    const r = d.prepare(`INSERT INTO cesiones (rut_emisor, tipo_sii, folio, monto, vencimiento, cesionario_rut, cesionario_razon,
                           cesionario_direccion, cesionario_correo, correo_cedente, correo_deudor, otras_condiciones, usuario_id)
                         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rut, tipo, folio, monto, vencimiento, cesionario.rut, cesionario.razonSocial, cesionario.direccion, cesionario.correo,
        correoCedente, correoDeudor, texto(datos.otrasCondiciones, 250) || null, usuarioId ?? null);
    return { id: Number(r.lastInsertRowid), estado: 'por_enviar' };
  });
}

/** Anula una cesión que aún no se envía al SII (una enviada ya no se puede deshacer). */
export function anularCesionPorEnviar(rut, id) {
  const r = getDb().prepare("DELETE FROM cesiones WHERE id = ? AND rut_emisor = ? AND estado = 'por_enviar'").run(id, rut);
  if (!r.changes) throw error('Esa cesión ya se envió al SII o no existe');
}
