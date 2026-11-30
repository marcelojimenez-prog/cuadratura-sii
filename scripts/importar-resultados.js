// Importa las respuestas del SII a los envíos (procesos\Correo\Resultados de la casa matriz de Sisgen).
// Solo LEE la carpeta del cliente. Se puede repetir: los archivos ya importados se saltan.
//
//   node --no-warnings scripts/importar-resultados.js "\\25.x.x.x\SisGen\procesos\Correo\Resultados"
import fs from 'node:fs';
import path from 'node:path';
import { abrirDb, getDb, transaccion } from '../server/db.js';
import { cargarConfig } from '../server/config.js';

const carpeta = process.argv[2];
if (!carpeta) { console.error('Indica la carpeta Resultados'); process.exit(1); }
abrirDb(cargarConfig().rutaBaseDatos);

const ya = new Set(getDb().prepare('SELECT archivo FROM resultados_envio').all().map((r) => r.archivo));
const nombres = fs.readdirSync(carpeta).filter((n) => /^resultado_\d+_\d+_\d+\.xml$/i.test(n) && !ya.has(n));
console.log(`${nombres.length} archivos por importar (${ya.size} ya importados)`);

const etiqueta = (xml, t) => xml.match(new RegExp(`<${t}>\\s*([^<]*?)\\s*</${t}>`))?.[1] ?? null;
const suma = (xml, t) => [...xml.matchAll(new RegExp(`<${t}>\\s*(\\d+)\\s*</${t}>`, 'g'))].reduce((a, m) => a + Number(m[1]), 0);
// "23/11/2026 15:24:51" -> "2026-11-23 15:24:51"
const fechaSii = (v) => { const m = v?.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2}:\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}` : null; };

async function leer(nombre) {
  const [, tipo, folio, track] = nombre.match(/^resultado_(\d+)_(\d+)_(\d+)\.xml$/i);
  const xml = await fs.promises.readFile(path.join(carpeta, nombre), 'latin1');
  const rut = etiqueta(xml, 'RUTEMISOR');
  if (!rut) return null;
  return {
    rut: rut.toUpperCase(), tipo: Number(tipo), folio: Number(folio), track: etiqueta(xml, 'TRACKID') ?? track,
    recibido: fechaSii(etiqueta(xml, 'TMSTRECEPCION')), estado: etiqueta(xml, 'ESTADO'),
    informados: suma(xml, 'INFORMADO'), aceptados: suma(xml, 'ACEPTA'), rechazados: suma(xml, 'RECHAZO'), reparos: suma(xml, 'REPARO'),
    archivo: nombre,
  };
}

function guardar(filas) {
  transaccion((d) => {
    const st = d.prepare(`INSERT INTO resultados_envio (rut_emisor, tipo_sii, folio, track_id, recibido_en, estado, informados,
                            aceptados, rechazados, reparos, archivo) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                          ON CONFLICT(rut_emisor, tipo_sii, folio, track_id) DO UPDATE SET recibido_en = excluded.recibido_en,
                            estado = excluded.estado, informados = excluded.informados, aceptados = excluded.aceptados,
                            rechazados = excluded.rechazados, reparos = excluded.reparos, archivo = excluded.archivo`);
    for (const f of filas) st.run(f.rut, f.tipo, f.folio, f.track, f.recibido, f.estado, f.informados, f.aceptados, f.rechazados, f.reparos, f.archivo);
  });
}

const inicio = Date.now();
let lote = [], hechos = 0, errores = 0, i = 0;
// Varias lecturas a la vez: por Hamachi cada archivo tarda lo que tarda la red, no el disco
async function trabajador() {
  while (i < nombres.length) {
    const n = nombres[i++];
    try { const f = await leer(n); if (f) lote.push(f); else errores++; } catch { errores++; }
    hechos++;
    if (lote.length >= 2000) { guardar(lote); lote = []; }
    if (hechos % 5000 === 0) console.log(`  ${hechos}/${nombres.length} (${Math.round((Date.now() - inicio) / 1000)} s)`);
  }
}
await Promise.all(Array.from({ length: 32 }, trabajador));
if (lote.length) guardar(lote);
console.log(`Listo: ${hechos - errores} importados, ${errores} con error, en ${Math.round((Date.now() - inicio) / 1000)} s`);
