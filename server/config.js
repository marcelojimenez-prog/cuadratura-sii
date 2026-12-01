import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Proxies inversos de confianza (opción 'trust proxy' de Express). Detrás de Nginx, Caddy o un túnel,
 * la IP del cliente llega en X-Forwarded-For y la conexión viene del proxy, que está en la misma máquina
 * o en una red privada (Docker). Solo a esas direcciones se les cree la cabecera: un cliente que se
 * conecta directo desde internet no puede cambiar su IP con ella.
 */
export const PROXY_CONFIABLE = 'loopback, uniquelocal';

const DEFECTO = {
  puerto: 4100,
  baseDatos: 'data/cuadratura.db',
  sii: { ambiente: 'produccion' },
  empresas: [],
};

/** Carga config/config.local.json si existe; si no, usa valores por defecto (modo demo). */
export function cargarConfig() {
  const archivo = path.join(RAIZ, 'config', 'config.local.json');
  let local = {};
  if (fs.existsSync(archivo)) {
    local = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  }
  const cfg = { ...DEFECTO, ...local, sii: { ...DEFECTO.sii, ...(local.sii || {}) } };
  cfg.rutaBaseDatos = path.resolve(RAIZ, cfg.baseDatos);
  cfg.tieneConfigLocal = fs.existsSync(archivo);
  return cfg;
}
