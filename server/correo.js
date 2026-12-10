// Envío de correos del portal (avisos a soporte y a los clientes).
// La cuenta de envío va solo en config/config.local.json -> "correo": { "smtp": { host, port, secure, usuario, clave }, "de": … }.
// Sin esa cuenta, los correos no se envían pero quedan anotados (tabla correos) para verlos y reenviarlos.
// Nunca se guarda en la tabla el contenido con claves: solo el asunto y un resumen.
import nodemailer from 'nodemailer';
import { cargarConfig } from './config.js';
import { getDb } from './db.js';
import { estaCifrado, descifrar } from './lib/secreto.js';

let transporte = null;
let firma = null;

/** Clave de la cuenta: cifrada (lo normal, ver scripts/clave-correo.js) o, por compatibilidad, en texto. */
function claveSmtp(smtp) {
  return estaCifrado(smtp.clave) ? descifrar(smtp.clave) : smtp.clave;
}

function obtenerTransporte(smtp) {
  const f = JSON.stringify([smtp.host, smtp.port, smtp.secure, smtp.usuario, smtp.clave]);
  if (transporte && firma === f) return transporte;
  transporte = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port ?? 587,
    secure: smtp.secure ?? smtp.port === 465,
    auth: smtp.usuario ? { user: smtp.usuario, pass: claveSmtp(smtp) } : undefined,
  });
  firma = f;
  return transporte;
}

/** Datos de correo de la configuración (con valores por defecto). */
export function configCorreo() {
  const c = cargarConfig().correo ?? {};
  return {
    // PORTAL_SIN_CORREO=1 (pruebas automáticas): nunca se envía nada de verdad
    smtp: c.smtp?.host && process.env.PORTAL_SIN_CORREO !== '1' ? c.smtp : null,
    de: c.de ?? 'Portal Sisgen <avisos@sisgenchile.cl>',
    soporte: c.soporte ?? 'soporte@sisgenchile.cl',
    urlPortal: (c.urlPortal ?? 'https://portal.visoft.cl').replace(/\/+$/, ''),
  };
}

function anotar(para, asunto, tipo, estado, detalle) {
  try {
    getDb().prepare('INSERT INTO correos (para, asunto, tipo, estado, detalle) VALUES (?,?,?,?,?)')
      .run(para, asunto.slice(0, 200), tipo, estado, detalle ? String(detalle).slice(0, 300) : null);
  } catch (e) {
    console.error(`[correo] no se pudo anotar: ${e.message}`);
  }
}

const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Correo con el diseño del portal: título, párrafos y (opcional) un botón. */
export function plantilla({ titulo, parrafos, boton }) {
  const ps = parrafos.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#333">${p}</p>`).join('');
  const b = boton
    ? `<p style="margin:22px 0 6px;text-align:center"><a href="${escapar(boton.url)}" style="display:inline-block;background:#3697D9;color:#fff;text-decoration:none;padding:11px 24px;border-radius:8px;font-weight:600;font-size:15px">${escapar(boton.texto)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f2f4f7;font-family:Segoe UI,Arial,sans-serif">
<div style="max-width:560px;margin:24px auto;background:#fff;border:1px solid #e3e6ea;border-radius:12px;overflow:hidden">
<div style="padding:16px 24px;border-bottom:1px solid #eef0f3;font-weight:700;letter-spacing:1px;color:#1D1D1B">SIS<span style="color:#93B5E5">GEN</span>
<span style="font-weight:400;letter-spacing:0;color:#77777B;font-size:13px;margin-left:6px">Portal Sisgen · Cuadratura SII</span></div>
<div style="padding:24px"><h1 style="margin:0 0 16px;font-size:19px;color:#1D1D1B">${escapar(titulo)}</h1>${ps}${b}</div>
<div style="padding:12px 24px;background:#fafbfc;color:#8a9096;font-size:12px">Correo automático del Portal Sisgen. Sisgen Chile · Sistemas Integrales de Gestión.</div>
</div></body></html>`;
}

/**
 * Envía un correo (sin bloquear a quien lo llama: los errores solo se anotan).
 * `resumen` es lo que queda anotado en la tabla (nunca el cuerpo, que puede llevar una clave).
 */
export async function enviarCorreo({ para, asunto, html, texto, tipo, resumen }) {
  const cfg = configCorreo();
  if (!cfg.smtp) {
    anotar(para, asunto, tipo, 'sin_configurar', resumen ?? 'Falta la cuenta de envío (correo.smtp en config.local.json)');
    console.log(`[correo] sin cuenta de envío configurada: no se envió "${asunto}" a ${para}`);
    return { enviado: false, motivo: 'sin_configurar' };
  }
  try {
    await obtenerTransporte(cfg.smtp).sendMail({ from: cfg.de, to: para, subject: asunto, html, text: texto });
    anotar(para, asunto, tipo, 'enviado', resumen);
    return { enviado: true };
  } catch (e) {
    anotar(para, asunto, tipo, 'error', e.message);
    console.error(`[correo] error al enviar "${asunto}" a ${para}: ${e.message}`);
    return { enviado: false, motivo: 'error', error: e.message };
  }
}

/** Últimos correos (para el panel). */
export const listarCorreos = (limite = 200) =>
  getDb().prepare('SELECT id, para, asunto, tipo, estado, detalle, creado_en FROM correos ORDER BY id DESC LIMIT ?').all(limite);
