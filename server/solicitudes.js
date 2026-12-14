// Solicitudes de acceso: una persona pide su usuario desde la pantalla de ingreso (nombre, correo y RUT de
// la empresa). El portal sugiere el cliente según el RUT, pero nadie entra hasta que el equipo Sisgen la
// aprueba: así una persona externa no puede asociarse sola a una empresa escribiendo su RUT.
import { getDb, transaccion } from './db.js';
import { esCorreo, crearUsuario, correoEnUso } from './usuarios.js';
import { enviarCorreo, plantilla, configCorreo } from './correo.js';

/**
 * La solicitud de acceso ("Solicitar nuevo usuario" en la pantalla de ingreso) está encendida.
 * Para apagarla: PORTAL_SOLICITUDES=0, y SOLICITAR_ACCESO = false en client/src/util.js.
 */
export const solicitudesActivas = () => process.env.PORTAL_SOLICITUDES !== '0';

/** RUT "76.530.879-8" -> "76530879-8"; null si el dígito verificador no corresponde. */
export function rutValido(rut) {
  const limpio = String(rut ?? '').replace(/[^0-9kK]/g, '').toUpperCase();
  if (limpio.length < 2 || limpio.length > 9) return null;
  const cuerpo = limpio.slice(0, -1), dv = limpio.slice(-1);
  let suma = 0, mul = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { suma += Number(cuerpo[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const r = 11 - (suma % 11);
  const esperado = r === 11 ? '0' : r === 10 ? 'K' : String(r);
  return dv === esperado ? `${parseInt(cuerpo, 10)}-${dv}` : null;
}

const MAX_PENDIENTES_POR_CORREO = 1;

/**
 * Guarda una solicitud. Si ese correo ya tiene una pendiente, la actualiza (no se acumulan).
 * Si el correo ya es de un usuario, no se guarda nada (la respuesta al público es la misma).
 */
export function guardarSolicitud({ nombre, correo, rutEmpresa, empresaNombre = null, telefono, ip }) {
  const d = getDb();
  if (correoEnUso(correo)) return { guardada: false, motivo: 'existe' };
  const pendiente = d.prepare("SELECT id FROM solicitudes_acceso WHERE correo = ? AND estado = 'pendiente'").get(correo);
  if (pendiente && MAX_PENDIENTES_POR_CORREO <= 1) {
    d.prepare(`UPDATE solicitudes_acceso SET nombre = ?, rut_empresa = ?, empresa_nombre = ?, telefono = ?, ip = ?, creado_en = datetime('now','localtime')
                WHERE id = ?`).run(nombre, rutEmpresa, empresaNombre, telefono, ip, pendiente.id);
    return { guardada: true, id: pendiente.id, nueva: false };
  }
  const r = d.prepare(`INSERT INTO solicitudes_acceso (nombre, correo, rut_empresa, empresa_nombre, telefono, ip) VALUES (?,?,?,?,?,?)`)
    .run(nombre, correo, rutEmpresa, empresaNombre, telefono, ip);
  return { guardada: true, id: Number(r.lastInsertRowid), nueva: true };
}

/** Solicitudes (las pendientes primero) con la razón social y el cliente que corresponden a su RUT. */
export function listarSolicitudes() {
  return getDb().prepare(
    `SELECT s.id, s.nombre, s.correo, s.rut_empresa, s.empresa_nombre, s.telefono, s.estado, s.creado_en, s.resuelto_en,
            r.nombre AS resuelto_por, e.razon_social, e.cliente_id AS cliente_sugerido, c.nombre AS cliente_nombre
       FROM solicitudes_acceso s
       LEFT JOIN empresas e ON e.rut = s.rut_empresa
       LEFT JOIN clientes c ON c.id = e.cliente_id
       LEFT JOIN usuarios r ON r.id = s.resuelto_por
      ORDER BY s.estado = 'pendiente' DESC, s.creado_en DESC
      LIMIT 200`
  ).all();
}

/** Una solicitud con la razón social y el cliente que corresponden a su RUT. */
export const detalleSolicitud = (id) => getDb().prepare(
  `SELECT s.*, e.razon_social, c.nombre AS cliente_nombre FROM solicitudes_acceso s
     LEFT JOIN empresas e ON e.rut = s.rut_empresa LEFT JOIN clientes c ON c.id = e.cliente_id WHERE s.id = ?`
).get(id) ?? null;

export const solicitudesPendientes = () =>
  getDb().prepare("SELECT COUNT(*) AS n FROM solicitudes_acceso WHERE estado = 'pendiente'").get().n;

/** Aprueba: crea el usuario de cliente con su correo y devuelve su clave temporal. */
export function aprobarSolicitud(id, { clienteId, clave, adminId }) {
  return transaccion((d) => {
    const s = d.prepare("SELECT * FROM solicitudes_acceso WHERE id = ? AND estado = 'pendiente'").get(id);
    if (!s) throw new Error('La solicitud no existe o ya fue resuelta');
    if (!esCorreo(s.correo)) throw new Error('El correo de la solicitud no es válido');
    if (correoEnUso(s.correo)) throw new Error('Ese correo ya tiene usuario');
    const u = crearUsuario({ usuario: s.correo, correo: s.correo, nombre: s.nombre, clave, rol: 'cliente', clienteId });
    d.prepare(`UPDATE solicitudes_acceso SET estado = 'aprobada', resuelto_en = datetime('now','localtime'), resuelto_por = ?,
                usuario_id = ? WHERE id = ?`).run(adminId, u.id, id);
    return u;
  });
}

export function rechazarSolicitud(id, adminId) {
  const r = getDb().prepare(`UPDATE solicitudes_acceso SET estado = 'rechazada', resuelto_en = datetime('now','localtime'), resuelto_por = ?
                              WHERE id = ? AND estado = 'pendiente'`).run(adminId, id);
  if (!r.changes) throw new Error('La solicitud no existe o ya fue resuelta');
}

// ---------- Correos ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rutLegible = (r) => { const [c, dv] = String(r).split('-'); return `${Number(c).toLocaleString('es-CL')}-${dv}`; };

/** Aviso a soporte de una solicitud nueva (con el cliente que sugiere el RUT). */
export function avisarSolicitudASoporte(id) {
  const s = detalleSolicitud(id);
  if (!s) return Promise.resolve();
  const { soporte, urlPortal } = configCorreo();
  const empresa = (s.razon_social
    ? `<strong>${esc(s.razon_social)}</strong> (cliente ${esc(s.cliente_nombre ?? 'sin cliente asignado')})`
    : '<strong>un RUT que no está en el portal</strong>')
    + (s.empresa_nombre ? `. La persona escribió como empresa: <strong>${esc(s.empresa_nombre)}</strong>` : '');
  return enviarCorreo({
    para: soporte,
    tipo: 'solicitud_soporte',
    asunto: `Nueva solicitud de acceso: ${s.nombre} · RUT ${rutLegible(s.rut_empresa)}`,
    resumen: `Solicitud ${s.id} de ${s.correo}`,
    html: plantilla({
      titulo: 'Nueva solicitud de acceso al portal',
      parrafos: [
        `<strong>${esc(s.nombre)}</strong> (${esc(s.correo)}${s.telefono ? ` · ${esc(s.telefono)}` : ''}) pidió acceso para el RUT ${rutLegible(s.rut_empresa)}, que corresponde a ${empresa}.`,
        'Antes de aprobar, confirma que esta persona trabaja en la empresa. Al aprobarla en Usuarios y accesos → Solicitudes se crea su usuario y le llega su clave temporal por correo.',
      ],
      boton: { texto: 'Revisar solicitud', url: urlPortal },
    }),
    texto: `${s.nombre} (${s.correo}) pidió acceso al Portal Sisgen para el RUT ${rutLegible(s.rut_empresa)}. Revísala en ${urlPortal} → Usuarios y accesos → Solicitudes.`,
  });
}

/**
 * Correo de bienvenida con la clave temporal (la persona deberá cambiarla al entrar).
 * `usuario` es con lo que entra (para los clientes, su mismo correo); `cliente` y `razones` dicen a qué
 * tiene acceso (sin cliente = equipo Sisgen, ve todos los clientes).
 */
export function enviarBienvenida({ correo, nombre, clave, usuario = correo, cliente = null, razones = [], creadoPorSisgen = false }) {
  const { urlPortal, soporte } = configCorreo();
  const acceso = cliente
    ? `Tienes acceso al cliente <strong>${esc(cliente)}</strong>${razones.length
      ? `, con ${razones.length === 1 ? 'la razón social' : `sus ${razones.length} razones sociales`}:<br>${razones.map((r) => `• ${esc(r)}`).join('<br>')}`
      : '.'}`
    : 'Eres parte del <strong>equipo Sisgen</strong>: tienes acceso a todos los clientes del portal.';
  const accesoTexto = cliente
    ? `Cliente: ${cliente}${razones.length ? ` (razones sociales: ${razones.join(', ')})` : ''}.`
    : 'Equipo Sisgen: acceso a todos los clientes.';
  return enviarCorreo({
    para: correo,
    tipo: 'bienvenida',
    asunto: 'Bienvenido al Portal Sisgen: tu acceso está listo',
    resumen: `Bienvenida a ${correo}${cliente ? ` (${cliente})` : ''} (la clave temporal no se guarda)`,
    html: plantilla({
      titulo: `Hola, ${nombre.split(' ')[0]}: ya tienes acceso`,
      parrafos: [
        creadoPorSisgen ? 'El equipo Sisgen creó tu acceso al Portal Sisgen · Cuadratura SII.' : 'El equipo Sisgen aprobó tu solicitud.',
        acceso,
        `Para entrar usa:<br>Usuario: <strong>${esc(usuario)}</strong><br>Contraseña temporal: <strong style="font-family:Consolas,monospace;font-size:16px">${esc(clave)}</strong>`,
        'Al entrar por primera vez el portal te pedirá crear tu propia contraseña. La contraseña temporal deja de servir apenas la cambies.',
        `Si no esperabas este correo o tienes dudas, escríbenos a ${esc(soporte)}.`,
      ],
      boton: { texto: 'Entrar al portal', url: urlPortal },
    }),
    texto: `Ya tienes acceso al Portal Sisgen (${urlPortal}). ${accesoTexto} Usuario: ${usuario}. Contraseña temporal: ${clave}. Al entrar por primera vez te pedirá crear tu propia contraseña. Dudas: ${soporte}.`,
  });
}

/**
 * "Olvidé mi contraseña": nueva clave temporal al correo registrado (debe cambiarla al entrar)
 * y aviso a soporte (sin la clave).
 */
export async function enviarRecuperacion({ correo, nombre, usuario, clave, ip }) {
  const { urlPortal, soporte } = configCorreo();
  const envio = await enviarCorreo({
    para: correo,
    tipo: 'recuperar_clave',
    asunto: 'Tu nueva contraseña temporal del Portal Sisgen',
    resumen: `Recuperación de contraseña para ${correo} (la clave temporal no se guarda)`,
    html: plantilla({
      titulo: `Hola, ${String(nombre).split(' ')[0]}: restablecimos tu contraseña`,
      parrafos: [
        'Pediste recuperar tu contraseña del Portal Sisgen · Cuadratura SII. Para entrar usa:',
        `Usuario: <strong>${esc(usuario)}</strong><br>Contraseña temporal: <strong style="font-family:Consolas,monospace;font-size:16px">${esc(clave)}</strong>`,
        'Al entrar el portal te pedirá crear una contraseña nueva. Tu contraseña anterior ya no sirve.',
        `Si no fuiste tú, avísanos de inmediato a ${esc(soporte)}.`,
      ],
      boton: { texto: 'Entrar al portal', url: urlPortal },
    }),
    texto: `Restablecimos tu contraseña del Portal Sisgen (${urlPortal}). Usuario: ${usuario}. Contraseña temporal: ${clave}. Al entrar te pedirá crear una nueva. Si no fuiste tú, escribe a ${soporte}.`,
  });
  enviarCorreo({
    para: soporte,
    tipo: 'recuperar_clave_soporte',
    asunto: `Recuperación de contraseña: ${nombre} (${correo})`,
    resumen: `Aviso de recuperación de ${correo}`,
    html: plantilla({
      titulo: 'Un usuario recuperó su contraseña',
      parrafos: [
        `<strong>${esc(nombre)}</strong> (usuario <strong>${esc(usuario)}</strong>) pidió recuperar su contraseña desde la pantalla de ingreso${ip ? ` (IP ${esc(ip)})` : ''}.`,
        envio.enviado
          ? `Se le envió una contraseña temporal a ${esc(correo)}; deberá cambiarla al entrar.`
          : `<strong>No se pudo enviar el correo a ${esc(correo)}.</strong> Restablécela desde Usuarios y accesos y entrégasela.`,
      ],
    }),
    texto: `${nombre} (${usuario}) recuperó su contraseña. ${envio.enviado ? `Se le envió una clave temporal a ${correo}.` : `No se pudo enviar el correo a ${correo}.`}`,
  }).catch(() => {});
  return envio;
}
