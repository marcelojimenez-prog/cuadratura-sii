import { Router } from 'express';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { listarEmpresas } from '../db.js';
import { calcularCuadratura, estadoEmpresa } from '../lib/cuadratura/resumen.js';
import { documentoConSucursal, getDb, respaldoDocumento, comprasPeriodo, rutaCompra, historialEnvio, docSisgen, guardarDocsSii } from '../db.js';
import { clienteLocal } from '../lib/sii/clientes.js';
import { estadoDesdeQuery } from '../lib/sii/estadoDte.js';
import { xmlGuardado } from '../agentes.js';

const datosImpresion = (rut) =>
  getDb().prepare('SELECT oficina_sii, resolucion_numero, resolucion_fecha FROM empresas WHERE rut = ?').get(rut) ?? null;
import { prepararDocumento } from '../lib/documentos/servicio.js';
import { cargarConfig } from '../config.js';
import authRouter, { requiereSesion } from './auth.js';
import adminRouter from './admin.js';
import { rutsPermitidos, puedeVer } from '../usuarios.js';

const r = Router();

r.get('/salud', (_req, res) => res.json({ ok: true }));
r.use('/auth', authRouter);

// Todo lo que sigue exige sesión iniciada
r.use(requiereSesion);
r.use('/admin', adminRouter);

/** Un RUT que el usuario no puede ver se responde igual que uno inexistente. */
const noEncontrado = (res) => res.status(404).json({ error: 'Razón social no encontrada' });

r.get('/empresas', (req, res) => res.json(listarEmpresas(rutsPermitidos(req.usuario))));

/** Resultado completo de cuadratura de una razón social en un periodo. */
r.get('/cuadratura/:rut/:periodo', (req, res) => {
  const { rut, periodo } = req.params;
  if (!/^\d{4}-\d{2}$/.test(periodo)) return res.status(400).json({ error: 'Periodo debe ser YYYY-MM' });
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  res.json(calcularCuadratura(rut, periodo));
});

/** Lo que llevaba un documento en blanco, según la carpeta backup de Sisgen. */
r.get('/respaldo/:rut/:tipo/:folio', (req, res) => {
  const { rut } = req.params;
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  const tipo = String(req.params.tipo).toUpperCase(), folio = parseInt(req.params.folio, 10);
  if (!/^[A-Z]{2}$/.test(tipo) || !Number.isFinite(folio)) return res.status(400).json({ error: 'Documento no válido' });
  const r = respaldoDocumento(rut, tipo, folio);
  if (!r) return res.status(404).json({ error: 'No se encontró este documento en la carpeta backup de Sisgen' });
  res.json(r);
});

/**
 * Página de inicio: estado de todas las razones sociales visibles para el usuario en un periodo
 * (por defecto, el último periodo con datos de cada una).
 */
r.get('/inicio', (req, res) => {
  const periodo = /^\d{4}-\d{2}$/.test(req.query.periodo ?? '') ? req.query.periodo : null;
  const empresas = listarEmpresas(rutsPermitidos(req.usuario));
  const filas = empresas.map((e) => estadoEmpresa(e, periodo));
  const periodos = [...new Set(empresas.flatMap((e) => e.periodos))].sort().reverse();
  res.json({ periodo, periodos, empresas: filas });
});

/**
 * Búsqueda de documentos en todo el historial de una razón social (XML archivados por el agente,
 * desde 2001, y documentos importados de Sisgen). Filtros opcionales: tipo, folio, fecha desde/hasta
 * sucursal y texto (RUT o nombre del receptor). Páginas de 100 filas.
 */
r.get('/buscar/:rut', (req, res) => {
  const { rut } = req.params;
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  const q = req.query;
  const fecha = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? v : null);
  const entero = (v) => (/^\d{1,10}$/.test(v ?? '') ? Number(v) : null);
  const tipo = entero(q.tipo), folio = entero(q.folio), desde = fecha(q.desde), hasta = fecha(q.hasta);
  const texto = String(q.texto ?? '').trim().slice(0, 60);
  const sucursal = entero(q.sucursal);
  const pagina = Math.max(0, entero(q.pagina) ?? 0);
  const POR_PAGINA = 100;
  const filtros = [], args = [];
  if (tipo) { filtros.push('tipo_sii = ?'); args.push(tipo); }
  if (folio) { filtros.push('folio = ?'); args.push(folio); }
  if (sucursal) { filtros.push('sucursal_id = ?'); args.push(sucursal); }
  if (desde) { filtros.push('fecha >= ?'); args.push(desde); }
  if (hasta) { filtros.push('fecha <= ?'); args.push(hasta); }
  if (texto) {
    const rutLimpio = texto.replace(/[.\s]/g, '').toUpperCase();
    filtros.push("(REPLACE(UPPER(COALESCE(rut_receptor,'')), '.', '') LIKE ? OR UPPER(COALESCE(nombre_receptor,'')) LIKE ?)");
    args.push(`%${rutLimpio}%`, `%${texto.toUpperCase()}%`);
  }
  const donde = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
  const union = `SELECT * FROM (
       SELECT x.tipo_sii, x.folio, x.fecha, x.rut_receptor, x.nombre_receptor, x.total, x.sucursal_id, s.nombre AS sucursal, 1 AS en_portal
         FROM xml_documentos x LEFT JOIN sucursales s ON s.id = x.sucursal_id WHERE x.rut_emisor = ?
       UNION ALL
       SELECT d.tipo_sii, d.folio, d.fecha, d.rut_receptor, d.nombre_receptor, d.total, d.sucursal_id, s.nombre, 0
         FROM docs_sisgen d JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.tipo_sii IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM xml_documentos x WHERE x.rut_emisor = d.rut_emisor AND x.tipo_sii = d.tipo_sii AND x.folio = d.folio)
     ) ${donde}`;
  const filas = getDb().prepare(`${union} ORDER BY fecha DESC, folio DESC LIMIT ? OFFSET ?`)
    .all(rut, rut, ...args, POR_PAGINA + 1, pagina * POR_PAGINA);
  const total = getDb().prepare('SELECT COUNT(*) n, MIN(fecha) desde FROM xml_documentos WHERE rut_emisor = ?').get(rut);
  res.json({
    // Se pide una fila de más solo para saber si hay página siguiente (contar todo tarda segundos)
    documentos: filas.slice(0, POR_PAGINA).map((f) => ({ ...f, enPortal: !!f.en_portal, en_portal: undefined })),
    pagina,
    porPagina: POR_PAGINA,
    hayMas: filas.length > POR_PAGINA,
    archivo: { documentos: total.n, desde: total.desde },
  });
});

/** Historial de envío al SII de un documento: traza de Sisgen y respuestas del SII (Correo\Resultados). */
r.get('/envio/:rut/:tipo/:folio', (req, res) => {
  const { rut } = req.params;
  const tipo = Number(req.params.tipo), folio = Number(req.params.folio);
  if (!Number.isInteger(tipo) || !Number.isInteger(folio)) return res.status(400).json({ error: 'Parámetros inválidos' });
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  res.json(historialEnvio(rut, tipo, folio));
});

/**
 * "Actualizar estado" de un documento, como en Sisgen: pregunta al SII (QueryEstDte) con el certificado
 * de la razón social y guarda la respuesta. Solo consulta, no envía nada al SII.
 */
const consultasEnCurso = new Set();
r.post('/estado-sii/:rut/:tipo/:folio', async (req, res) => {
  const { rut } = req.params;
  const tipo = Number(req.params.tipo), folio = Number(req.params.folio);
  if (!Number.isInteger(tipo) || !Number.isInteger(folio)) return res.status(400).json({ error: 'Parámetros inválidos' });
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  if ([35, 38, 39, 41].includes(tipo)) return res.status(400).json({ error: 'Las boletas se verifican solas en la API de boletas del SII' });
  const d = docSisgen(rut, tipo, folio);
  if (!d) return res.status(404).json({ error: 'El documento no está en Sisgen' });
  if (!d.fecha || !d.rut_receptor) return res.status(400).json({ error: 'Al documento le falta la fecha o el RUT del receptor' });
  const cfg = cargarConfig();
  const emp = cfg.empresas.find((e) => e.rut === rut);
  if (!emp?.certificado?.rutaPfx) return res.status(409).json({ error: 'Esta razón social no tiene certificado configurado en el portal' });
  const clave = `${rut}-${tipo}-${folio}`;
  if (consultasEnCurso.has(clave)) return res.status(429).json({ error: 'Ya se está consultando este documento' });
  consultasEnCurso.add(clave);
  try {
    const x = await clienteLocal(emp.certificado, cfg.sii?.ambiente ?? 'produccion').estadoDte({
      rutEmisor: rut, tipoSii: tipo, folio, fecha: d.fecha.slice(0, 10), monto: d.total ?? 0, rutReceptor: d.rut_receptor,
    });
    if (!x.codigo) return res.status(502).json({ error: `El SII no entregó el estado: ${x.error}` });
    const { estado, motivo } = estadoDesdeQuery(x.codigo, x.glosa);
    guardarDocsSii([{ rutEmisor: rut, periodo: d.periodo, tipoSii: tipo, folio, fecha: d.fecha, rutReceptor: d.rut_receptor,
      total: estado === 'NO_RECIBIDO' ? 0 : d.total, estado, motivo, fuente: 'QUERY_EST_DTE' }]);
    res.json({ codigo: x.codigo, glosa: x.glosa, estado, motivo, consultadoEn: new Date().toISOString() });
  } catch (e) {
    const red = /ENOENT|UNKNOWN|EACCES|EBUSY|ETIMEDOUT/.test(e.code ?? e.message);
    res.status(503).json({ error: red ? 'No se pudo abrir el certificado de la empresa (equipo del cliente fuera de línea)' : `No se pudo consultar al SII: ${e.message}` });
  } finally {
    consultasEnCurso.delete(clave);
  }
});

/** Compras del mes: documentos recibidos de proveedores (XML de Correo\Descargas de Sisgen). */
r.get('/compras/:rut/:periodo', (req, res) => {
  const { rut, periodo } = req.params;
  if (!/^\d{4}-\d{2}$/.test(periodo)) return res.status(400).json({ error: 'Periodo debe ser YYYY-MM' });
  if (!puedeVer(req.usuario, rut)) return noEncontrado(res);
  res.json({ rut, periodo, documentos: comprasPeriodo(rut, periodo) });
});

/** XML o PDF de una compra. GET /api/compra/:rut/:emisor/:tipo/:folio/xml|pdf */
r.get('/compra/:rut/:emisor/:tipo/:folio/:formato', async (req, res, next) => {
  try {
    const { rut, emisor, formato } = req.params;
    const tipo = Number(req.params.tipo), folio = Number(req.params.folio);
    if (!/^\d{7,8}-[\dkK]$/.test(rut) || !/^\d{1,8}-[\dkK]$/.test(emisor) || !Number.isInteger(tipo) || !Number.isInteger(folio) || !['xml', 'pdf'].includes(formato)) {
      return res.status(400).json({ error: 'Parámetros inválidos' });
    }
    if (!puedeVer(req.usuario, rut)) return res.status(404).json({ error: 'Documento no encontrado' });
    const ruta = rutaCompra(rut, emisor.toUpperCase(), tipo, folio);
    let xmlTexto = null;
    try { xmlTexto = ruta ? zlib.gunzipSync(fs.readFileSync(ruta)).toString('latin1') : null; } catch { xmlTexto = null; }
    if (!xmlTexto) return res.status(404).json({ error: 'Documento no encontrado' });
    const nombre = `${emisor}_T${tipo}F${folio}`;
    if (formato === 'xml') {
      res.set('Content-Type', 'application/xml; charset=ISO-8859-1');
      res.set('Content-Disposition', `attachment; filename="${nombre}.xml"`);
      return res.send(Buffer.from(xmlTexto, 'latin1'));
    }
    const pdf = await prepararDocumento({ formato: 'pdf', tipo, folio, sucursal: 'compras', xmlTexto, extrasBase: {}, mostrarLogo: false });
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${nombre}.pdf"`);
    res.send(pdf);
  } catch (e) { next(e); }
});

/**
 * Descarga del XML o del PDF (representación impresa) de un documento.
 * GET /api/documento/:rut/:tipo/:folio/xml|pdf?sucursal=Nombre
 */
r.get('/documento/:rut/:tipo/:folio/:formato', async (req, res, next) => {
  try {
    const { rut, formato } = req.params;
    const tipo = Number(req.params.tipo), folio = Number(req.params.folio);
    if (!/^\d{7,8}-[\dkK]$/.test(rut) || !Number.isInteger(tipo) || !Number.isInteger(folio) || !['xml', 'pdf'].includes(formato)) {
      return res.status(400).json({ error: 'Parámetros inválidos' });
    }
    if (!puedeVer(req.usuario, rut)) throw Object.assign(new Error('Documento no encontrado'), { status: 404 });
    const doc = documentoConSucursal(rut, tipo, folio, req.query.sucursal || null);
    // Primero el XML archivado en el portal (no depende de que la sucursal esté encendida)
    const xmlTexto = xmlGuardado(rut, tipo, folio);
    if (!doc && !xmlTexto) throw Object.assign(new Error('Documento no encontrado'), { status: 404 });
    if (!xmlTexto && !doc.ruta_procesos) throw Object.assign(new Error('El XML de este documento aún no está en el portal'), { status: 404 });
    if (formato === 'xml' && xmlTexto) {
      res.set('Content-Type', 'application/xml; charset=ISO-8859-1');
      res.set('Content-Disposition', `attachment; filename="T${tipo}F${folio}.xml"`);
      return res.send(Buffer.from(xmlTexto, 'latin1'));
    }
    const emp = datosImpresion(rut);
    // La lectura por red y el armado se hacen en un hilo aparte con tiempo máximo:
    // una sucursal sin conexión nunca bloquea el portal
    const datos = await prepararDocumento({
      formato, tipo, folio, fecha: doc?.fecha, periodo: doc?.periodo, tipoSisgen: doc?.tipo_sisgen,
      sucursal: doc?.sucursal ?? 'archivo', rutaDatos: doc?.ruta_datos, rutaProcesos: doc?.ruta_procesos, xmlTexto,
      extrasBase: { oficinaSii: emp?.oficina_sii, resolucionNumero: emp?.resolucion_numero, resolucionAnio: emp?.resolucion_fecha?.slice(0, 4) },
      mostrarLogo: cargarConfig().empresas.find((e) => e.rut === rut)?.pdf?.mostrarLogo === true,
    });
    const nombre = `T${tipo}F${folio}`;
    if (formato === 'xml') {
      res.set('Content-Type', 'application/xml; charset=ISO-8859-1');
      res.set('Content-Disposition', `attachment; filename="${nombre}.xml"`);
    } else {
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename="${nombre}.pdf"`);
    }
    return res.send(datos);
  } catch (e) {
    if (!e.status) return next(e);
    // Abierto desde el portal en una pestaña: página legible en vez de JSON
    if (req.accepts(['html', 'json']) === 'html') {
      const msg = String(e.message).replace(/[<>&]/g, '');
      return res.status(e.status).type('html').send(
        `<!doctype html><meta charset="utf-8"><title>Documento no disponible</title>` +
        `<body style="font-family:system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 16px;color:#333">` +
        `<h2 style="color:#0b3c5d">Documento no disponible</h2><p>${msg}</p>` +
        `<p style="color:#777;font-size:14px">Puedes cerrar esta pestaña e intentarlo nuevamente en unos minutos.</p></body>`
      );
    }
    return res.status(e.status).json({ error: e.message });
  }
});

export default r;
