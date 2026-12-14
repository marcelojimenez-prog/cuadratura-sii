// Cifrado de claves guardadas en la configuración (por ahora, la clave de la cuenta de correo).
// AES-256-GCM: sin la llave no se puede leer ni alterar sin que se note.
// La llave va APARTE de la configuración, para que copiar config.local.json no baste para leer la clave:
//   1) variable de entorno PORTAL_LLAVE (64 caracteres hex o base64 de 32 bytes), o
//   2) archivo config/llave-portal.key (se crea solo la primera vez; está en .gitignore).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ } from '../config.js';

const PREFIJO = 'cifrado:v1:';
export const ARCHIVO_LLAVE = path.join(RAIZ, 'config', 'llave-portal.key');

function leerLlave(texto) {
  const t = String(texto ?? '').trim();
  const llave = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  if (llave.length !== 32) throw new Error('La llave del portal debe tener 32 bytes (64 caracteres hex o base64)');
  return llave;
}

/** Llave del portal. Con `crear`, si no existe se genera una nueva en config/llave-portal.key. */
export function llavePortal({ crear = false } = {}) {
  if (process.env.PORTAL_LLAVE) return leerLlave(process.env.PORTAL_LLAVE);
  if (fs.existsSync(ARCHIVO_LLAVE)) return leerLlave(fs.readFileSync(ARCHIVO_LLAVE, 'utf8'));
  if (!crear) throw new Error(`Falta la llave del portal (${path.relative(RAIZ, ARCHIVO_LLAVE)} o la variable PORTAL_LLAVE)`);
  fs.mkdirSync(path.dirname(ARCHIVO_LLAVE), { recursive: true });
  fs.writeFileSync(ARCHIVO_LLAVE, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  return leerLlave(fs.readFileSync(ARCHIVO_LLAVE, 'utf8'));
}

export const estaCifrado = (v) => typeof v === 'string' && v.startsWith(PREFIJO);

/** Cifra un texto: "cifrado:v1:<iv>:<etiqueta>:<datos>" (base64). */
export function cifrar(texto, llave = llavePortal({ crear: true })) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', llave, iv);
  const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return PREFIJO + [iv, c.getAuthTag(), datos].map((b) => b.toString('base64')).join(':');
}

/** Descifra lo que dejó `cifrar` (error si la llave no corresponde o el texto fue alterado). */
export function descifrar(valor, llave = llavePortal()) {
  if (!estaCifrado(valor)) throw new Error('El valor no está cifrado');
  const [iv, etiqueta, datos] = valor.slice(PREFIJO.length).split(':').map((p) => Buffer.from(p, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', llave, iv);
  d.setAuthTag(etiqueta);
  return Buffer.concat([d.update(datos), d.final()]).toString('utf8');
}
