// Actualización en línea del Agente Sisgen.
// La versión publicada vive en agente.json (lo crea scripts/publicar-agente.js) junto a su .exe, en dos lugares:
//   - agente/publicado/   va en GitHub: la versión para todos llega al servidor con el `git pull` del portal.
//   - data/actualizaciones/   solo en el equipo/servidor (no va en GitHub): pruebas piloto con algunos agentes.
// A cada agente se le ofrece la versión más nueva de las dos que le corresponda. El agente comprueba la firma
// de Sisgen antes de instalar, así que el .exe en GitHub no permite instalar nada que Sisgen no haya firmado.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CARPETA_ACTUALIZACIONES = path.join(RAIZ, 'data', 'actualizaciones');
export const CARPETA_PUBLICADO = path.join(RAIZ, 'agente', 'publicado');
const CARPETAS = [CARPETA_ACTUALIZACIONES, CARPETA_PUBLICADO];

export function compararVersiones(a, b) {
  const pa = String(a ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b ?? '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** Versiones publicadas (de data/actualizaciones y de agente/publicado), cada una con la carpeta de su .exe. */
export function publicaciones(carpetas = CARPETAS) {
  const lista = [];
  for (const carpeta of carpetas) {
    try { lista.push({ ...JSON.parse(fs.readFileSync(path.join(carpeta, 'agente.json'), 'utf8')), carpeta }); } catch { /* no hay */ }
  }
  return lista;
}

/** La versión publicada más nueva (para mostrar el estado). */
export function versionPublicada(lista = publicaciones()) {
  return lista.reduce((a, b) => (!a || compararVersiones(b.version, a.version) > 0 ? b : a), null);
}

/**
 * La actualización que corresponde a este agente (o null): más nueva que la suya y el agente está habilitado para recibirla.
 * Recibe una publicación o una lista (se elige la más nueva que le corresponda).
 */
export function actualizacionPara(agenteId, versionAgente, manifiesto = publicaciones()) {
  if (Array.isArray(manifiesto)) {
    return manifiesto.map((m) => actualizacionPara(agenteId, versionAgente, m)).filter(Boolean)
      .reduce((a, b) => (!a || compararVersiones(b.version, a.version) > 0 ? b : a), null);
  }
  if (!manifiesto?.version || !manifiesto.sha256 || !manifiesto.firma) return null;
  // Los agentes anteriores a 1.6.0 no saben actualizarse: no se les ofrece nada
  if (!versionAgente || compararVersiones(versionAgente, '1.6.0') < 0) return null;
  if (compararVersiones(manifiesto.version, versionAgente) <= 0) return null;
  const habilitado = manifiesto.agentes === 'todos' || (Array.isArray(manifiesto.agentes) && manifiesto.agentes.includes(agenteId));
  if (!habilitado) return null;
  return { version: manifiesto.version, sha256: manifiesto.sha256, firma: manifiesto.firma };
}

// La actualización se ofrece recién cuando el agente lleva 5 minutos conectado sin cortes: al partir es cuando
// más trabaja (envía lo pendiente), y los agentes hasta la 1.8.0 se reinician con "net stop" + "net start", que
// falla si el agente tarda en detenerse (el servicio quedaba detenido).
const MINUTOS_CONECTADO = 5, MINUTOS_CORTE = 3;
const conexiones = new Map();

/** Se llama en cada saludo del agente; dice si ya está tranquilo para actualizarse. */
export function listoParaActualizar(agenteId, ahora = Date.now()) {
  const c = conexiones.get(agenteId);
  if (!c || ahora - c.ultimo > MINUTOS_CORTE * 60000) conexiones.set(agenteId, { desde: ahora, ultimo: ahora });
  else c.ultimo = ahora;
  return ahora - conexiones.get(agenteId).desde >= MINUTOS_CONECTADO * 60000;
}

/** El .exe de una publicación (o null si falta). */
export function archivoActualizacion(manifiesto) {
  if (!manifiesto?.archivo) return null;
  const ruta = path.join(manifiesto.carpeta ?? CARPETA_ACTUALIZACIONES, path.basename(manifiesto.archivo));
  return fs.existsSync(ruta) ? ruta : null;
}
