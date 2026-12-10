// Inicio y cierre de sesión. La sesión viaja en una cookie HttpOnly (el navegador no la expone a JS).
import { Router } from 'express';
import { iniciarSesion, usuarioDeSesion, cerrarSesion, cambiarClavePropia, marcarInduccionVista, HORAS_SESION, fijarClave } from '../usuarios.js';
import { problemaClave, claveTemporal } from '../lib/auth/claves.js';
import { getDb } from '../db.js';
import { esCorreo } from '../usuarios.js';
import { guardarSolicitud, rutValido, avisarSolicitudASoporte, solicitudesActivas, enviarRecuperacion } from '../solicitudes.js';

export const COOKIE = 'cs_sesion';

export function leerCookie(req, nombre) {
  for (const parte of String(req.headers.cookie ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}

const ipDe = (req) => req.ip ?? req.socket?.remoteAddress ?? null;

function fijarCookie(req, res, token) {
  const segura = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const partes = [`${COOKIE}=${token ? encodeURIComponent(token) : ''}`, 'Path=/', 'HttpOnly', 'SameSite=Lax',
    token ? `Max-Age=${HORAS_SESION * 3600}` : 'Max-Age=0'];
  if (segura) partes.push('Secure');
  res.setHeader('Set-Cookie', partes.join('; '));
}

/** Middleware: exige sesión vigente; deja el usuario en req.usuario. */
export function requiereSesion(req, res, next) {
  const u = usuarioDeSesion(leerCookie(req, COOKIE));
  if (!u) return res.status(401).json({ error: 'Debes iniciar sesión' });
  req.usuario = u;
  // Con clave temporal solo se permite cambiarla
  if (u.debeCambiarClave && !req.originalUrl.startsWith('/api/auth/')) {
    return res.status(403).json({ error: 'Debes cambiar tu contraseña temporal', debeCambiarClave: true });
  }
  next();
}

export function requiereAdmin(req, res, next) {
  if (req.usuario?.rol !== 'admin') return res.status(403).json({ error: 'Solo administradores' });
  next();
}

// Freno por IP ante muchos intentos fallidos (además del bloqueo por cuenta)
const fallosPorIp = new Map();
const VENTANA_MS = 15 * 60000, MAX_FALLOS_IP = 20;
function ipFrenada(ip) {
  const f = fallosPorIp.get(ip);
  if (!f || Date.now() - f.desde > VENTANA_MS) return false;
  return f.n >= MAX_FALLOS_IP;
}
function anotarFallo(ip) {
  const f = fallosPorIp.get(ip);
  if (!f || Date.now() - f.desde > VENTANA_MS) fallosPorIp.set(ip, { n: 1, desde: Date.now() });
  else f.n++;
}

const r = Router();

r.post('/login', (req, res) => {
  const ip = ipDe(req);
  if (ipFrenada(ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' });
  const { usuario, clave } = req.body ?? {};
  if (typeof usuario !== 'string' || typeof clave !== 'string' || !usuario || !clave) {
    return res.status(400).json({ error: 'Ingresa tu usuario y contraseña' });
  }
  const resultado = iniciarSesion(usuario.slice(0, 60), clave.slice(0, 200), ip);
  if (!resultado.ok) {
    anotarFallo(ip);
    const msg = {
      credenciales: 'Usuario o contraseña incorrectos',
      bloqueado: `Cuenta bloqueada temporalmente por intentos fallidos. Inténtalo en ${resultado.minutos} minutos o contacta a Sisgen.`,
      inactivo: 'Tu cuenta está desactivada. Contacta a Sisgen.',
    }[resultado.motivo];
    return res.status(401).json({ error: msg });
  }
  fijarCookie(req, res, resultado.token);
  res.json({ usuario: resultado.usuario });
});

// Solicitudes de acceso: público (sin sesión), con freno por IP. La respuesta es la misma aunque el correo ya
// exista o el RUT no esté en el portal: así nadie puede averiguar qué empresas o correos están registrados.
const solicitudesPorIp = new Map();
const MAX_SOLICITUDES_IP = 5, VENTANA_SOLICITUDES_MS = 60 * 60000;
r.post('/solicitar-acceso', (req, res) => {
  if (!solicitudesActivas()) return res.status(404).json({ error: 'La solicitud de acceso no está disponible. Contacta a Sisgen.' });
  const ip = ipDe(req);
  const ahora = Date.now();
  const previas = (solicitudesPorIp.get(ip) ?? []).filter((t) => ahora - t < VENTANA_SOLICITUDES_MS);
  if (previas.length >= MAX_SOLICITUDES_IP) return res.status(429).json({ error: 'Demasiadas solicitudes. Inténtalo más tarde.' });
  const texto = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const nombre = texto(req.body?.nombre, 80);
  const correo = texto(req.body?.correo, 120).toLowerCase();
  const telefono = texto(req.body?.telefono, 30) || null;
  const rut = rutValido(req.body?.rutEmpresa);
  const empresaNombre = texto(req.body?.empresa, 120);
  if (nombre.length < 3) return res.status(400).json({ error: 'Ingresa tu nombre' });
  if (!esCorreo(correo)) return res.status(400).json({ error: 'Ingresa un correo válido (ej: nombre@empresa.cl)' });
  if (empresaNombre.length < 2) return res.status(400).json({ error: 'Ingresa el nombre de la empresa' });
  if (!rut) return res.status(400).json({ error: 'El RUT de la empresa no es válido' });
  previas.push(ahora);
  solicitudesPorIp.set(ip, previas);
  const g = guardarSolicitud({ nombre, correo, rutEmpresa: rut, empresaNombre, telefono, ip });
  // Aviso a soporte solo de las nuevas (si la persona repite la solicitud, no se vuelve a avisar)
  if (g.nueva) avisarSolicitudASoporte(g.id).catch(() => {});
  res.json({ ok: true });
});

// "Olvidé mi contraseña": público, con freno por IP y por cuenta. La respuesta es siempre la misma (exista o no
// el correo) y el correo sale después de responder, para que nadie pueda averiguar qué correos están registrados.
const recuperacionesPorIp = new Map();
const ultimaRecuperacion = new Map(); // id de usuario -> cuándo se le envió la última
const MAX_RECUPERACIONES_IP = 5, VENTANA_RECUPERACION_MS = 60 * 60000, ESPERA_POR_CUENTA_MS = 10 * 60000;
r.post('/recuperar-clave', (req, res) => {
  const ip = ipDe(req);
  const ahora = Date.now();
  const previas = (recuperacionesPorIp.get(ip) ?? []).filter((t) => ahora - t < VENTANA_RECUPERACION_MS);
  if (previas.length >= MAX_RECUPERACIONES_IP) return res.status(429).json({ error: 'Demasiados intentos. Inténtalo más tarde.' });
  const correo = String(req.body?.correo ?? '').trim().toLowerCase().slice(0, 120);
  if (!esCorreo(correo)) return res.status(400).json({ error: 'Ingresa un correo válido (ej: nombre@empresa.cl)' });
  previas.push(ahora);
  recuperacionesPorIp.set(ip, previas);
  res.json({ ok: true });

  const u = getDb().prepare('SELECT id, usuario, nombre, correo FROM usuarios WHERE activo = 1 AND (correo = ? OR usuario = ?) LIMIT 1').get(correo, correo);
  if (!u || ahora - (ultimaRecuperacion.get(u.id) ?? 0) < ESPERA_POR_CUENTA_MS) return;
  ultimaRecuperacion.set(u.id, ahora);
  const clave = claveTemporal();
  fijarClave(u.id, clave, { temporal: true });
  enviarRecuperacion({ correo: u.correo ?? correo, nombre: u.nombre, usuario: u.usuario, clave, ip }).catch(() => {});
});

r.post('/logout', (req, res) => {
  cerrarSesion(leerCookie(req, COOKIE));
  fijarCookie(req, res, null);
  res.json({ ok: true });
});

r.get('/yo', requiereSesion, (req, res) => res.json({ usuario: req.usuario }));

/** El usuario terminó o saltó la introducción del portal. */
r.post('/induccion-vista', requiereSesion, (req, res) => {
  marcarInduccionVista(req.usuario.id);
  res.json({ usuario: { ...req.usuario, induccionVista: true } });
});

r.post('/cambiar-clave', requiereSesion, (req, res) => {
  const { actual, nueva } = req.body ?? {};
  const problema = problemaClave(nueva, req.usuario.usuario);
  if (problema) return res.status(400).json({ error: problema });
  if (actual === nueva) return res.status(400).json({ error: 'La contraseña nueva debe ser distinta de la actual' });
  if (!cambiarClavePropia(req.usuario.id, actual, nueva, leerCookie(req, COOKIE))) {
    return res.status(400).json({ error: 'La contraseña actual no es correcta' });
  }
  res.json({ usuario: { ...req.usuario, debeCambiarClave: false } });
});

export default r;
