import express from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { cargarConfig, RAIZ, PROXY_CONFIABLE } from './config.js';
import { abrirDb, hayDatos } from './db.js';
import { cargarDemo } from './lib/demo.js';
import apiRouter from './routes/api.js';
import agenteRouter from './routes/agente.js';
import { iniciarProgramador } from './programador.js';
import { hayUsuarios } from './usuarios.js';
import { registrarPedidos, vigilarBloqueos } from './lentitud.js';
import { precalcularResumenes } from './lib/cuadratura/resumen.js';

const cfg = cargarConfig();
abrirDb(cfg.rutaBaseDatos);

// Los datos de ejemplo son para desarrollo. En producción (NODE_ENV=production) no se cargan: la base
// parte vacía y, si se cargaran, la empresa DEMO quedaría mezclada con las razones sociales reales.
if (!hayDatos() && process.env.NODE_ENV !== 'production') {
  cargarDemo();
  console.log('[demo] Base vacía: se cargaron datos de ejemplo (empresa DEMO).');
}

if (!hayUsuarios()) {
  console.log('[acceso] No hay usuarios. Crea el administrador con:  npm run usuarios -- admin <usuario> "<Nombre>"');
}

const app = express();
app.disable('x-powered-by');
// IP real del cliente detrás del proxy: la usan el freno de intentos de inicio de sesión por IP
// y el registro de ingresos y de agentes. Sin esto, todos tendrían la IP del proxy.
app.set('trust proxy', PROXY_CONFIABLE);
// El agente de cada sucursal envía lotes de XML: tiene su propio límite y su propia autenticación
// (el agente envía comprimido con gzip; el límite se aplica al contenido ya descomprimido)
app.use('/api/agente', express.json({ limit: '60mb' }), registrarPedidos('/api/agente'), agenteRouter);
// Respuestas comprimidas (gzip): la cuadratura de un mes grande pesa ~15 MB y comprimida ~1-2 MB
app.use(compression());
app.use(express.json({ limit: '100kb' }));
// Pantallas que tardan (y qué ocupaba al servidor): ver server/lentitud.js
app.use(registrarPedidos());
// Cabeceras básicas de seguridad
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  next();
});
app.use('/api', apiRouter);

// En producción se sirve la interfaz compilada (client/dist)
const dist = path.join(RAIZ, 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  // No se exponen detalles internos (rutas de red, etc.) al navegador
  res.status(500).json({ error: 'Error interno del servidor' });
});

app.listen(cfg.puerto, () => {
  console.log(`Cuadratura SII escuchando en http://localhost:${cfg.puerto}`);
  vigilarBloqueos();
  // El inicio y "Qué revisar" quedan calculados apenas parte el servidor (la primera visita no espera)
  precalcularResumenes();
  if (cfg.tareasAutomaticas !== false && cfg.tieneConfigLocal) iniciarProgramador();
  if (!cfg.tieneConfigLocal) console.log('Sin config/config.local.json: modo demo.');
});
