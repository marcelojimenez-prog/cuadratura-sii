// Configura la cuenta que envía los correos del portal y guarda su clave CIFRADA en config/config.local.json.
//
//   node scripts/clave-correo.js [--usuario soporte@sisgenchile.cl] [--host smtp.gmail.com] [--puerto 587]
//
// La clave se pide por teclado (no se ve al escribirla) o se lee de la entrada estándar; nunca va como
// argumento, para que no quede en el historial de la consola. Queda cifrada con AES-256-GCM usando la
// llave de config/llave-portal.key (o la variable PORTAL_LLAVE), que se crea sola si no existe.
// Ese archivo de llave NO se sube a GitHub: en el servidor se genera uno propio al correr este script allá.
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ } from '../server/config.js';
import { cifrar, llavePortal, ARCHIVO_LLAVE } from '../server/lib/secreto.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split(/\s*--/).filter(Boolean).map((a) => a.split(/\s+/)));
const usuario = args.usuario ?? 'soporte@sisgenchile.cl';
const host = args.host ?? 'smtp.gmail.com';
const puerto = Number(args.puerto ?? 587);

function leerClave() {
  if (!process.stdin.isTTY) {
    return new Promise((ok) => { let t = ''; process.stdin.on('data', (d) => { t += d; }).on('end', () => ok(t.replace(/\r?\n$/, ''))); });
  }
  // Por teclado sin mostrar lo que se escribe
  return new Promise((ok) => {
    process.stdout.write(`Clave de ${usuario}: `);
    let t = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (b) => {
      for (const c of b.toString('utf8')) {
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); return ok(t); }
        if (c === '\u0003') process.exit(1);
        if (c === '\u007f' || c === '\b') t = t.slice(0, -1); else t += c;
      }
    });
  });
}

const clave = await leerClave();
if (!clave) { console.error('No se ingresó ninguna clave.'); process.exit(1); }

const archivo = path.join(RAIZ, 'config', 'config.local.json');
const cfg = fs.existsSync(archivo) ? JSON.parse(fs.readFileSync(archivo, 'utf8')) : {};
const llaveNueva = !process.env.PORTAL_LLAVE && !fs.existsSync(ARCHIVO_LLAVE);
const llave = llavePortal({ crear: true });
cfg.correo = {
  ...(cfg.correo ?? {}),
  de: cfg.correo?.de ?? `Portal Sisgen <${usuario}>`,
  soporte: cfg.correo?.soporte ?? usuario,
  urlPortal: cfg.correo?.urlPortal ?? 'https://portal.visoft.cl',
  smtp: { host, port: puerto, secure: puerto === 465, usuario, clave: cifrar(clave, llave) },
};
fs.writeFileSync(archivo, JSON.stringify(cfg, null, 2) + '\n');
console.log(`Listo: cuenta ${usuario} (${host}:${puerto}) guardada en config/config.local.json con la clave cifrada.`);
if (llaveNueva) console.log(`Se creó la llave ${path.relative(RAIZ, ARCHIVO_LLAVE)}: sin ella no se puede leer la clave. No la subas a GitHub.`);
