// Capa de base de datos.
// Piloto: SQLite (node:sqlite, incluido en Node >= 22.5). Todo el acceso pasa por este
// módulo para poder migrar a PostgreSQL sin tocar el resto del sistema.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS empresas (
  rut            TEXT PRIMARY KEY,          -- RUT emisor con DV, ej: 11111111-1
  razon_social   TEXT NOT NULL,
  es_demo        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sucursales (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  rut_empresa    TEXT NOT NULL REFERENCES empresas(rut),
  codigo         TEXT NOT NULL,
  nombre         TEXT NOT NULL,
  ruta_datos     TEXT,                      -- carpeta datos* de Sisgen
  ruta_procesos  TEXT,                      -- carpeta procesos de Sisgen (XML, timbres, CAF)
  UNIQUE (rut_empresa, codigo)
);

-- Lo que Sisgen dice que se emitió (tablas F1 de cada sucursal)
CREATE TABLE IF NOT EXISTS docs_sisgen (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  rut_emisor     TEXT NOT NULL REFERENCES empresas(rut),
  sucursal_id    INTEGER NOT NULL REFERENCES sucursales(id),
  periodo        TEXT NOT NULL,             -- YYYY-MM
  tipo_sisgen    TEXT NOT NULL,             -- FE, BE, NE, ...
  tipo_sii       INTEGER,                   -- 33, 39, 61, ... (NULL si no es tributario)
  folio          INTEGER NOT NULL,
  fecha          TEXT,                      -- YYYY-MM-DD
  rut_receptor   TEXT,
  nombre_receptor TEXT,
  neto           REAL DEFAULT 0,
  exento         REAL DEFAULT 0,
  iva            REAL DEFAULT 0,
  total          REAL DEFAULT 0,
  en_blanco      INTEGER NOT NULL DEFAULT 0, -- no quedó completo en F1/F2 (se reconstruyó de CLIDOCTO/CLIPAGOS/XML)
  sin_xml        INTEGER NOT NULL DEFAULT 0, -- registrado en Sisgen pero sin XML en procesos\\DTE
  importado_en   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sucursal_id, periodo, tipo_sisgen, folio)
);
CREATE INDEX IF NOT EXISTS ix_sisgen_periodo ON docs_sisgen (rut_emisor, periodo);

-- XML de DTE generados en los meses vecinos al periodo importado (explican "saltos" de folio)
CREATE TABLE IF NOT EXISTS xml_otros_meses (
  sucursal_id    INTEGER NOT NULL REFERENCES sucursales(id),
  rut_empresa    TEXT NOT NULL,
  periodo        TEXT NOT NULL,             -- periodo importado al que se asocian
  tipo_sii       INTEGER NOT NULL,
  folio          INTEGER NOT NULL,
  fecha          TEXT,
  PRIMARY KEY (sucursal_id, periodo, tipo_sii, folio)
);

-- Rangos de folios (CAF) cargados en cada sucursal (procesos\\Folios)
CREATE TABLE IF NOT EXISTS caf_rangos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  sucursal_id    INTEGER NOT NULL REFERENCES sucursales(id),
  rut_empresa    TEXT NOT NULL REFERENCES empresas(rut),
  tipo_sii       INTEGER NOT NULL,
  desde          INTEGER NOT NULL,
  hasta          INTEGER NOT NULL,
  archivo        TEXT,
  UNIQUE (sucursal_id, tipo_sii, desde)
);
CREATE INDEX IF NOT EXISTS ix_caf_rut ON caf_rangos (rut_empresa, tipo_sii);

-- Totales del Registro de Ventas (RCV) por tipo: única fuente del SII para boletas (vienen resumidas)
CREATE TABLE IF NOT EXISTS sii_resumen (
  rut_emisor     TEXT NOT NULL,
  periodo        TEXT NOT NULL,
  tipo_sii       INTEGER NOT NULL,
  nombre         TEXT,
  tipo_ingreso   TEXT,                      -- RESUMEN (boletas) | DET_ELE (detalle electrónico) | …
  tot_doc        INTEGER NOT NULL DEFAULT 0,
  monto_neto     REAL DEFAULT 0,
  monto_exento   REAL DEFAULT 0,
  monto_iva      REAL DEFAULT 0,
  monto_total    REAL DEFAULT 0,
  PRIMARY KEY (rut_emisor, periodo, tipo_sii)
);

-- Registro de cada sincronización con el SII (sirve para saber qué periodos ya se consultaron)
CREATE TABLE IF NOT EXISTS sii_sincronizaciones (
  rut_emisor     TEXT NOT NULL,
  periodo        TEXT NOT NULL,
  consultado_en  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (rut_emisor, periodo)
);

-- Lo que el SII tiene registrado (RCV, consulta estado DTE, API boletas)
CREATE TABLE IF NOT EXISTS docs_sii (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  rut_emisor     TEXT NOT NULL REFERENCES empresas(rut),
  periodo        TEXT NOT NULL,
  tipo_sii       INTEGER NOT NULL,
  folio          INTEGER NOT NULL,
  fecha          TEXT,
  rut_receptor   TEXT,
  total          REAL DEFAULT 0,
  estado         TEXT NOT NULL,             -- REGISTRADO | ACEPTADO | REPARO | RECHAZADO | ANULADO
  motivo         TEXT,                      -- glosa del SII cuando hay rechazo/reparo
  fuente         TEXT NOT NULL,             -- RCV | ESTADO_DTE | ESTADO_ENVIO | API_BOLETA | DEMO
  consultado_en  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (rut_emisor, tipo_sii, folio)
);
CREATE INDEX IF NOT EXISTS ix_sii_periodo ON docs_sii (rut_emisor, periodo);

-- Boletas que la API de boletas del SII confirmó (DOK) con la fecha y el monto de Sisgen: no se vuelven a
-- consultar. Si en Sisgen cambia la fecha o el monto, se consultan de nuevo.
CREATE TABLE IF NOT EXISTS boletas_verificadas (
  rut_emisor     TEXT NOT NULL,
  tipo_sii       INTEGER NOT NULL,
  folio          INTEGER NOT NULL,
  fecha          TEXT,
  total          REAL,
  verificado_en  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rut_emisor, tipo_sii, folio)
);

-- ===== Acceso al portal =====
-- Cliente = la empresa (grupo) con que trabaja Sisgen; agrupa una o varias razones sociales.
CREATE TABLE IF NOT EXISTS clientes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  activo         INTEGER NOT NULL DEFAULT 1,
  creado_en      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Usuarios creados por Sisgen (no hay registro abierto).
-- rol 'admin' = equipo Sisgen (ve todo); 'cliente' = ve solo las razones sociales de su cliente.
CREATE TABLE IF NOT EXISTS usuarios (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre             TEXT NOT NULL,
  clave_hash         TEXT NOT NULL,
  rol                TEXT NOT NULL CHECK (rol IN ('admin', 'cliente')),
  cliente_id         INTEGER REFERENCES clientes(id),
  activo             INTEGER NOT NULL DEFAULT 1,
  debe_cambiar_clave INTEGER NOT NULL DEFAULT 1,
  intentos_fallidos  INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta    TEXT,
  creado_en          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  ultimo_ingreso     TEXT,
  CHECK (rol = 'admin' OR cliente_id IS NOT NULL)
);

-- Sesiones: solo se guarda el hash del token (la cookie lleva el token).
CREATE TABLE IF NOT EXISTS sesiones (
  token_hash     TEXT PRIMARY KEY,
  usuario_id     INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  creada_en      TEXT NOT NULL,
  expira_en      TEXT NOT NULL,
  ip             TEXT
);

-- Registro de intentos de ingreso (auditoría)
CREATE TABLE IF NOT EXISTS ingresos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario        TEXT,
  usuario_id     INTEGER,
  exito          INTEGER NOT NULL,
  motivo         TEXT,
  ip             TEXT,
  fecha          TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Bloques de folios recibidos por el SII que no pertenecen a ningún CAF de las sucursales
-- (boletas emitidas fuera de Sisgen). Se recalculan en cada sincronización del periodo.
CREATE TABLE IF NOT EXISTS sii_folios_externos (
  rut_emisor     TEXT NOT NULL,
  periodo        TEXT NOT NULL,
  tipo_sii       INTEGER NOT NULL,
  desde          INTEGER NOT NULL,
  ultimo         INTEGER NOT NULL,
  cantidad       INTEGER NOT NULL,
  caf_antes      TEXT,                      -- sucursal dueña del CAF anterior al bloque
  caf_despues    TEXT,                      -- sucursal dueña del CAF posterior al bloque
  consultado_en  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (rut_emisor, periodo, tipo_sii, desde)
);

-- ===== Agente Sisgen (servicio de Windows en cada sucursal) =====
-- Cada sucursal tiene a lo más un agente; solo se guarda el hash de su llave.
-- Llave de instalación: se genera para un cliente (sucursal_id NULL); al conectarse por primera vez
-- el agente informa su razón social y sucursal (empres.dbf) y queda asociado a ella.
CREATE TABLE IF NOT EXISTS agentes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  sucursal_id      INTEGER UNIQUE REFERENCES sucursales(id),
  cliente_id       INTEGER REFERENCES clientes(id),
  llave_hash       TEXT NOT NULL UNIQUE,
  activo           INTEGER NOT NULL DEFAULT 1,
  creado_en        TEXT NOT NULL DEFAULT (datetime('now')),
  ultimo_contacto  TEXT,                    -- UTC
  version          TEXT,
  equipo           TEXT,
  ip               TEXT,
  ultimo_error     TEXT
);

-- Compras: documentos recibidos de proveedores (XML de procesos\Correo\Descargas de Sisgen, subidos por el agente)
CREATE TABLE IF NOT EXISTS compras_documentos (
  rut_receptor   TEXT NOT NULL,             -- la razón social del portal
  rut_emisor     TEXT NOT NULL,             -- proveedor
  tipo_sii       INTEGER NOT NULL,
  folio          INTEGER NOT NULL,
  sucursal_id    INTEGER REFERENCES sucursales(id),
  razon_social   TEXT,                      -- del proveedor
  fecha          TEXT,
  neto           REAL NOT NULL DEFAULT 0,
  exento         REAL NOT NULL DEFAULT 0,
  iva            REAL NOT NULL DEFAULT 0,
  total          REAL NOT NULL DEFAULT 0,
  archivo        TEXT,
  ruta           TEXT NOT NULL,             -- relativa a la carpeta de XML del portal
  recibido_en    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rut_receptor, rut_emisor, tipo_sii, folio)
);
CREATE INDEX IF NOT EXISTS idx_compras_fecha ON compras_documentos (rut_receptor, fecha);

-- Lo que llevaba un documento "en blanco", recuperado de la carpeta backup de Sisgen (AAAAMMDD.dbf)
CREATE TABLE IF NOT EXISTS respaldo_documentos (
  rut_emisor    TEXT NOT NULL,
  tipo_sisgen   TEXT NOT NULL,
  folio         INTEGER NOT NULL,
  sucursal_id   INTEGER REFERENCES sucursales(id),
  encontrado    INTEGER NOT NULL DEFAULT 0,
  archivo       TEXT,
  hora          TEXT,
  rut_cliente   TEXT,
  total         REAL,
  lineas        TEXT,                      -- JSON [{codigo, descripcion, cantidad, precio, descuento, total}]
  fuente        TEXT,                      -- BACKUP (carpeta backup de la estación) o DT (tabla DTMMAAAA)
  buscado_en    TEXT NOT NULL,
  PRIMARY KEY (rut_emisor, tipo_sisgen, folio)
);

-- Envío de cada documento al SII según DTESERVICE (tablas trazadte / trazabol de la sucursal)
CREATE TABLE IF NOT EXISTS envios_sii (
  rut_emisor     TEXT NOT NULL,
  tipo_sii       INTEGER NOT NULL,
  folio          INTEGER NOT NULL,
  sucursal_id    INTEGER REFERENCES sucursales(id),
  fecha          TEXT,
  emitido_en     TEXT,                      -- como lo anota DTESERVICE (dd-mm-aaaa hh:mm:ss)
  enviado_en     TEXT,
  track_id       TEXT,
  estado_envio   TEXT,
  estado_sii     TEXT,                      -- DOK, EPR, RCH, …
  detalle_sii    TEXT,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rut_emisor, tipo_sii, folio)
);

-- Respuestas del SII a cada envío (archivos resultado_<tipo>_<folio>_<trackid>.xml de procesos\Correo\Resultados,
-- que Sisgen guarda en la casa matriz). Un documento reenviado tiene una fila por cada Track ID: es su historial.
CREATE TABLE IF NOT EXISTS resultados_envio (
  rut_emisor   TEXT NOT NULL,
  tipo_sii     INTEGER NOT NULL,
  folio        INTEGER NOT NULL,
  track_id     TEXT NOT NULL,
  recibido_en  TEXT,                        -- recepción en el SII (aaaa-mm-dd hh:mm:ss)
  estado       TEXT,                        -- p. ej. "EPR - Envio Procesado"
  informados   INTEGER,
  aceptados    INTEGER,
  rechazados   INTEGER,
  reparos      INTEGER,
  archivo      TEXT,
  importado_en TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rut_emisor, tipo_sii, folio, track_id)
);

-- Archivo de XML de documentos subidos por el agente (en línea e historial desde 2001): permite
-- descargar XML/PDF de cualquier documento sin acceso a la sucursal. El XML va comprimido en disco
-- (carpeta xml junto a la base); aquí quedan los datos para buscarlo.
CREATE TABLE IF NOT EXISTS xml_documentos (
  rut_emisor      TEXT NOT NULL,
  tipo_sii        INTEGER NOT NULL,
  folio           INTEGER NOT NULL,
  sucursal_id     INTEGER REFERENCES sucursales(id),
  fecha           TEXT,
  rut_receptor    TEXT,
  nombre_receptor TEXT,
  total           REAL,
  archivo         TEXT,                     -- nombre original en la sucursal
  ruta            TEXT NOT NULL,            -- relativa a la carpeta xml del portal
  recibido_en     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (rut_emisor, tipo_sii, folio)
);
`;

let db;
let carpetaXmlActual = null;

/** Carpeta donde se guardan los XML comprimidos (junto a la base de datos). */
export function carpetaXml() {
  if (!carpetaXmlActual) throw new Error('Base de datos no inicializada');
  return carpetaXmlActual;
}

export function abrirDb(rutaArchivo) {
  if (db) return db;
  carpetaXmlActual = rutaArchivo === ':memory:'
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'cuadratura-xml-'))
    : path.join(path.dirname(path.resolve(rutaArchivo)), 'xml');
  if (rutaArchivo !== ':memory:') fs.mkdirSync(path.dirname(rutaArchivo), { recursive: true });
  db = new DatabaseSync(rutaArchivo);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 30000;');
  db.exec(ESQUEMA);
  migrar(db);
  return db;
}

/** Cambios de esquema sobre bases ya creadas. */
function migrar(d) {
  const cols = d.prepare('PRAGMA table_info(docs_sisgen)').all().map((c) => c.name);
  if (!cols.includes('en_blanco')) d.exec('ALTER TABLE docs_sisgen ADD COLUMN en_blanco INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('sin_xml')) d.exec('ALTER TABLE docs_sisgen ADD COLUMN sin_xml INTEGER NOT NULL DEFAULT 0');
  const colsSuc = d.prepare('PRAGMA table_info(sucursales)').all().map((c) => c.name);
  if (!colsSuc.includes('ruta_procesos')) d.exec('ALTER TABLE sucursales ADD COLUMN ruta_procesos TEXT');
  // Solicitudes de acceso hechas desde la pantalla de ingreso (las aprueba el equipo Sisgen)
  d.exec(`CREATE TABLE IF NOT EXISTS solicitudes_acceso (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre       TEXT NOT NULL,
    correo       TEXT NOT NULL COLLATE NOCASE,
    rut_empresa  TEXT NOT NULL,
    telefono     TEXT,
    estado       TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
    ip           TEXT,
    creado_en    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    resuelto_en  TEXT,
    resuelto_por INTEGER REFERENCES usuarios(id),
    usuario_id   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
  )`);
  const colsSol = d.prepare('PRAGMA table_info(solicitudes_acceso)').all().map((c) => c.name);
  if (!colsSol.includes('empresa_nombre')) d.exec('ALTER TABLE solicitudes_acceso ADD COLUMN empresa_nombre TEXT');
  // Cesión de facturas (factoring): la pide el cliente en el portal y el agente la firma y envía al SII
  d.exec(`CREATE TABLE IF NOT EXISTS cesionarios (
    rut_empresa   TEXT NOT NULL,              -- quien cede (la razón social del portal)
    rut           TEXT NOT NULL,              -- el factoring
    razon_social  TEXT NOT NULL,
    direccion     TEXT NOT NULL,
    correo        TEXT NOT NULL,
    usado_en      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (rut_empresa, rut)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS cesiones (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    rut_emisor          TEXT NOT NULL,
    tipo_sii            INTEGER NOT NULL,
    folio               INTEGER NOT NULL,
    monto               REAL NOT NULL,
    vencimiento         TEXT NOT NULL,
    cesionario_rut      TEXT NOT NULL,
    cesionario_razon    TEXT NOT NULL,
    cesionario_direccion TEXT NOT NULL,
    cesionario_correo   TEXT NOT NULL,
    correo_cedente      TEXT NOT NULL,
    correo_deudor       TEXT,
    otras_condiciones   TEXT,
    estado              TEXT NOT NULL DEFAULT 'por_enviar', -- por_enviar | enviada | aceptada | rechazada
    track_id            TEXT,
    resultado           TEXT,
    usuario_id          INTEGER,
    creado_en           TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    enviado_en          TEXT,
    resuelto_en         TEXT
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS ix_cesiones_doc ON cesiones (rut_emisor, tipo_sii, folio);');
  // Registro de correos enviados (o que no se pudieron enviar): sin el cuerpo, que puede llevar una clave
  d.exec(`CREATE TABLE IF NOT EXISTS correos (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    para      TEXT NOT NULL,
    asunto    TEXT NOT NULL,
    tipo      TEXT,
    estado    TEXT NOT NULL,
    detalle   TEXT,
    creado_en TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`);
  // Correo de cada usuario: para los avisos del portal (en los usuarios de cliente nuevos, es también su usuario)
  const colsUsu = d.prepare('PRAGMA table_info(usuarios)').all().map((c) => c.name);
  if (!colsUsu.includes('correo')) d.exec('ALTER TABLE usuarios ADD COLUMN correo TEXT COLLATE NOCASE');
  // Cuándo vio (o saltó) la introducción del portal: sin fecha, se le muestra al entrar
  // (los que ya usaban el portal no la ven sola: es para los usuarios nuevos; igual pueden abrirla desde su cuenta)
  if (!colsUsu.includes('induccion_vista')) {
    d.exec('ALTER TABLE usuarios ADD COLUMN induccion_vista TEXT');
    d.exec('UPDATE usuarios SET induccion_vista = ultimo_ingreso WHERE ultimo_ingreso IS NOT NULL');
  }
  const colsEmp = d.prepare('PRAGMA table_info(empresas)').all().map((c) => c.name);
  if (!colsEmp.includes('cliente_id')) d.exec('ALTER TABLE empresas ADD COLUMN cliente_id INTEGER REFERENCES clientes(id)');
  // origen: F1 (importación de tablas Sisgen) | AGENTE (llegó en línea desde la sucursal)
  if (!cols.includes('origen')) d.exec("ALTER TABLE docs_sisgen ADD COLUMN origen TEXT NOT NULL DEFAULT 'F1'");
  // agentes: primera versión exigía sucursal_id; ahora admite llave de instalación por cliente
  const colsAg = d.prepare('PRAGMA table_info(agentes)').all().map((c) => c.name);
  if (!colsAg.includes('cliente_id')) {
    d.exec(`BEGIN;
      ALTER TABLE agentes RENAME TO agentes_v1;
      ${ESQUEMA.match(/CREATE TABLE IF NOT EXISTS agentes \([\s\S]*?\n\);/)[0]}
      INSERT INTO agentes (id, sucursal_id, llave_hash, activo, creado_en, ultimo_contacto, version, equipo, ip, ultimo_error)
        SELECT id, sucursal_id, llave_hash, activo, creado_en, ultimo_contacto, version, equipo, ip, ultimo_error FROM agentes_v1;
      DROP TABLE agentes_v1;
      COMMIT;`);
  }
  const colsRes = d.prepare('PRAGMA table_info(respaldo_documentos)').all().map((c) => c.name);
  if (colsRes.length && !colsRes.includes('fuente')) d.exec('ALTER TABLE respaldo_documentos ADD COLUMN fuente TEXT');
  if (!colsAg.includes('historial')) d.exec('ALTER TABLE agentes ADD COLUMN historial TEXT');
  // Estado del certificado que informa cada agente, y último mes de ventas que envió (para detectar
  // un agente que lee una carpeta de Sisgen equivocada, p. ej. un respaldo antiguo)
  if (!colsAg.includes('certificado')) d.exec('ALTER TABLE agentes ADD COLUMN certificado TEXT');
  if (!colsAg.includes('ventas_mes')) d.exec('ALTER TABLE agentes ADD COLUMN ventas_mes TEXT');
  // Último nombre de la sucursal en empres.dbf (EMPNOM): si cambia en Sisgen, se renombra la sucursal del portal
  if (!colsAg.includes('nombre_sistema')) d.exec('ALTER TABLE agentes ADD COLUMN nombre_sistema TEXT');
  // Cuándo se republicó un documento en Sisgen (Track ID nuevo): se verifica al SII en seguida, uno por uno
  const colsEnv = d.prepare('PRAGMA table_info(envios_sii)').all().map((c) => c.name);
  if (!colsEnv.includes('reenviado_en')) d.exec('ALTER TABLE envios_sii ADD COLUMN reenviado_en TEXT');
  // Fecha de autorización del CAF (<FA>): facturas y notas vencen a los 180 días
  const colsCaf = d.prepare('PRAGMA table_info(caf_rangos)').all().map((c) => c.name);
  if (!colsCaf.includes('fecha_autorizacion')) d.exec('ALTER TABLE caf_rangos ADD COLUMN fecha_autorizacion TEXT');
  // Datos impresos en los documentos (vienen de empres.dbf vía agente)
  const colsEmp2 = d.prepare('PRAGMA table_info(empresas)').all().map((c) => c.name);
  for (const c of ['oficina_sii', 'resolucion_numero', 'resolucion_fecha']) {
    if (!colsEmp2.includes(c)) d.exec(`ALTER TABLE empresas ADD COLUMN ${c} TEXT`);
  }
  // xml_documentos v1 guardaba el XML dentro de la base: se pasa a archivos en disco
  const colsXml = d.prepare('PRAGMA table_info(xml_documentos)').all().map((c) => c.name);
  if (colsXml.includes('xml_gz')) {
    const viejos = d.prepare('SELECT * FROM xml_documentos').all();
    d.exec('ALTER TABLE xml_documentos RENAME TO xml_documentos_v1;');
    d.exec(ESQUEMA.match(/CREATE TABLE IF NOT EXISTS xml_documentos \([\s\S]*?\n\);/)[0]);
    const ins = d.prepare(`INSERT INTO xml_documentos (rut_emisor, tipo_sii, folio, sucursal_id, archivo, ruta, recibido_en)
                           VALUES (?,?,?,?,?,?,?)`);
    for (const v of viejos) {
      const rel = rutaRelativaXml(v.rut_emisor, v.tipo_sii, v.folio);
      fs.mkdirSync(path.dirname(path.join(carpetaXml(), rel)), { recursive: true });
      fs.writeFileSync(path.join(carpetaXml(), rel), v.xml_gz);
      ins.run(v.rut_emisor, v.tipo_sii, v.folio, v.sucursal_id, v.archivo, rel, v.recibido_en);
    }
    d.exec('DROP TABLE xml_documentos_v1');
  }
  d.exec('CREATE INDEX IF NOT EXISTS ix_xml_fecha ON xml_documentos (rut_emisor, fecha);');
  // Búsquedas de un documento por tipo y folio en todos los meses (folios de otro mes, buscar documento…)
  // y de los XML de meses vecinos por razón social: sin estos índices se recorren millones de filas.
  // La primera vez que se crean tarda unos segundos (una sola vez).
  d.exec('CREATE INDEX IF NOT EXISTS ix_sisgen_folio ON docs_sisgen (rut_emisor, tipo_sii, folio);');
  d.exec('CREATE INDEX IF NOT EXISTS ix_xml_otros_rut ON xml_otros_meses (rut_empresa, periodo);');
  // Último intento fallido de consultar al SII un periodo (para mostrar por qué no se ha consultado)
  d.exec(`CREATE TABLE IF NOT EXISTS sii_errores (
    rut_emisor   TEXT NOT NULL,
    periodo      TEXT NOT NULL,
    error        TEXT NOT NULL,
    intentado_en TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (rut_emisor, periodo)
  );`);
}

/** Ruta (relativa a la carpeta xml) donde se guarda el XML comprimido de un documento. */
export const rutaRelativaXml = (rut, tipo, folio) => path.join(rut, String(tipo), `${folio}.xml.gz`);
export const rutaRelativaCompra = (rut, emisor, tipo, folio) => path.join('compras', rut, emisor, String(tipo), `${folio}.xml.gz`);

/** Compras de una razón social en un periodo (YYYY-MM). */
export function comprasPeriodo(rut, periodo) {
  return getDb().prepare(`
    SELECT c.rut_emisor AS rutEmisor, c.razon_social AS razonSocial, c.tipo_sii AS tipoSii, c.folio, c.fecha,
           c.neto, c.exento, c.iva, c.total, s.nombre AS sucursal
      FROM compras_documentos c LEFT JOIN sucursales s ON s.id = c.sucursal_id
     WHERE c.rut_receptor = ? AND c.fecha LIKE ? || '%'
     ORDER BY c.fecha DESC, c.razon_social, c.folio`).all(rut, periodo).map((x) => ({ ...x }));
}

/** Ruta en disco del XML de una compra, o null. */
export function rutaCompra(rut, emisor, tipo, folio) {
  const f = getDb().prepare('SELECT ruta FROM compras_documentos WHERE rut_receptor = ? AND rut_emisor = ? AND tipo_sii = ? AND folio = ?')
    .get(rut, emisor, tipo, folio);
  return f ? path.join(carpetaXml(), f.ruta) : null;
}

export function getDb() {
  if (!db) throw new Error('Base de datos no inicializada');
  return db;
}

/** Ejecuta fn dentro de una transacción. */
export function transaccion(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try {
    const r = fn(d);
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

// ---------- Consultas ----------

/** @param {Set<string>|null} [soloRuts] null = todas */
export function listarEmpresas(soloRuts = null) {
  const d = getDb();
  const empresas = d
    .prepare(`SELECT e.rut, e.razon_social, e.es_demo, e.cliente_id, c.nombre AS cliente
                FROM empresas e LEFT JOIN clientes c ON c.id = e.cliente_id ORDER BY e.razon_social`)
    .all()
    .filter((e) => !soloRuts || soloRuts.has(e.rut));
  const sucs = d.prepare('SELECT id, codigo, nombre FROM sucursales WHERE rut_empresa = ? ORDER BY nombre');
  // Meses con ventas de Sisgen: se salta de mes en mes por el índice (rut_emisor, periodo) en vez de
  // recorrer los millones de documentos (con 200 clientes, "DISTINCT periodo" tardaba varios segundos).
  // Parámetros "?" simples (el RUT se pasa tres veces): node:sqlite de Node 22.x no acepta "?1" con
  // argumentos posicionales ("column index out of range").
  const periodos = d.prepare(
    `WITH RECURSIVE p(x) AS (
       SELECT MAX(periodo) FROM docs_sisgen WHERE rut_emisor = ?
       UNION ALL SELECT (SELECT MAX(periodo) FROM docs_sisgen WHERE rut_emisor = ? AND periodo < x) FROM p WHERE x IS NOT NULL
     )
     SELECT x AS periodo FROM p WHERE x IS NOT NULL
     UNION SELECT DISTINCT periodo FROM docs_sii WHERE rut_emisor = ? ORDER BY periodo DESC`
  );
  const ultimoSisgen = d.prepare('SELECT MAX(periodo) AS p FROM docs_sisgen WHERE rut_emisor = ?');
  return empresas.map((e) => ({
    rut: e.rut,
    razonSocial: e.razon_social,
    esDemo: !!e.es_demo,
    clienteId: e.cliente_id ?? null,
    cliente: e.cliente ?? null,
    sucursales: sucs.all(e.rut),
    periodos: periodos.all(e.rut, e.rut, e.rut).map((p) => p.periodo),
    // Último mes con ventas cargadas desde Sisgen (el "último mes disponible" por defecto)
    ultimoPeriodoSisgen: ultimoSisgen.get(e.rut)?.p ?? null,
  }));
}

export function docsSisgen(rut, periodo) {
  return getDb()
    .prepare(
      `SELECT d.*, s.nombre AS sucursal, s.codigo AS sucursal_codigo
         FROM docs_sisgen d JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.periodo = ?`
    )
    .all(rut, periodo);
}

/** Ids de las sucursales de una razón social cuyo agente está activo. */
export function sucursalesConAgenteActivo(rut) {
  return new Set(getDb()
    .prepare('SELECT s.id FROM sucursales s JOIN agentes a ON a.sucursal_id = s.id WHERE s.rut_empresa = ? AND a.activo = 1')
    .all(rut).map((s) => s.id));
}

/** Documento de Sisgen con la carpeta procesos de su sucursal (para ubicar XML y timbre). */
export function documentoConSucursal(rut, tipoSii, folio, sucursal) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.tipo_sisgen, d.folio, d.fecha, d.periodo, s.nombre AS sucursal, s.ruta_procesos, s.ruta_datos
         FROM docs_sisgen d JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.tipo_sii = ? AND d.folio = ? AND (? IS NULL OR s.nombre = ?)
        ORDER BY d.periodo DESC LIMIT 1`
    )
    .get(rut, tipoSii, folio, sucursal ?? null, sucursal ?? null);
}

export function docsSii(rut, periodo) {
  return getDb().prepare('SELECT * FROM docs_sii WHERE rut_emisor = ? AND periodo = ?').all(rut, periodo);
}

export function guardarEmpresa({ rut, razonSocial, esDemo = false }) {
  getDb()
    .prepare(
      `INSERT INTO empresas (rut, razon_social, es_demo) VALUES (?, ?, ?)
       ON CONFLICT(rut) DO UPDATE SET razon_social = excluded.razon_social`
    )
    .run(rut, razonSocial, esDemo ? 1 : 0);
}

export function guardarSucursal({ rutEmpresa, codigo, nombre, rutaDatos = null, rutaProcesos = null }) {
  const d = getDb();
  d.prepare(
    `INSERT INTO sucursales (rut_empresa, codigo, nombre, ruta_datos, ruta_procesos) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(rut_empresa, codigo) DO UPDATE SET nombre = excluded.nombre, ruta_datos = excluded.ruta_datos,
       ruta_procesos = excluded.ruta_procesos`
  ).run(rutEmpresa, codigo, nombre, rutaDatos, rutaProcesos);
  return d.prepare('SELECT id FROM sucursales WHERE rut_empresa = ? AND codigo = ?').get(rutEmpresa, codigo).id;
}

/**
 * Reemplaza los documentos Sisgen de una sucursal/periodo (reimportación idempotente).
 * Los que llegaron en línea desde el agente (origen AGENTE) se conservan si la importación no los
 * trae (p. ej. emitidos después de leer F1); si los trae, pasan a tener los datos de F1.
 */
export function reemplazarDocsSisgen(sucursalId, periodo, docs) {
  return transaccion((d) => {
    d.prepare("DELETE FROM docs_sisgen WHERE sucursal_id = ? AND periodo = ? AND origen = 'F1'").run(sucursalId, periodo);
    const ins = d.prepare(
      `INSERT INTO docs_sisgen (rut_emisor, sucursal_id, periodo, tipo_sisgen, tipo_sii, folio, fecha,
         rut_receptor, nombre_receptor, neto, exento, iva, total, en_blanco, sin_xml)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(sucursal_id, periodo, tipo_sisgen, folio) DO UPDATE SET
         rut_emisor = excluded.rut_emisor, tipo_sii = excluded.tipo_sii, fecha = excluded.fecha,
         rut_receptor = excluded.rut_receptor, nombre_receptor = excluded.nombre_receptor, neto = excluded.neto,
         exento = excluded.exento, iva = excluded.iva, total = excluded.total, en_blanco = excluded.en_blanco,
         sin_xml = excluded.sin_xml, origen = 'F1', importado_en = datetime('now')`
    );
    for (const x of docs) {
      ins.run(x.rutEmisor, sucursalId, periodo, x.tipoSisgen, x.tipoSii, x.folio, x.fecha ?? null,
        x.rutReceptor ?? null, x.nombreReceptor ?? null, x.neto ?? 0, x.exento ?? 0, x.iva ?? 0, x.total ?? 0,
        x.enBlanco ? 1 : 0, x.sinXml ? 1 : 0);
    }
    return docs.length;
  });
}

/**
 * Guarda una sincronización completa del RCV de un periodo: resumen por tipo + detalle.
 * Reemplaza lo anterior de esa fuente para que documentos eliminados del RCV no queden.
 */
export function guardarSincronizacionRcv(rut, periodo, resumen, detalle) {
  return transaccion((d) => {
    d.prepare('DELETE FROM sii_resumen WHERE rut_emisor = ? AND periodo = ?').run(rut, periodo);
    const insR = d.prepare(
      `INSERT INTO sii_resumen (rut_emisor, periodo, tipo_sii, nombre, tipo_ingreso, tot_doc, monto_neto, monto_exento, monto_iva, monto_total)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    );
    for (const r of resumen) {
      insR.run(rut, periodo, r.tipoSii, r.nombre, r.tipoIngreso, r.totDoc, r.montoNeto, r.montoExento, r.montoIva, r.montoTotal);
    }
    d.prepare("DELETE FROM docs_sii WHERE rut_emisor = ? AND periodo = ? AND fuente = 'RCV'").run(rut, periodo);
    const insD = d.prepare(
      `INSERT INTO docs_sii (rut_emisor, periodo, tipo_sii, folio, fecha, rut_receptor, total, estado, motivo, fuente)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(rut_emisor, tipo_sii, folio) DO UPDATE SET
         periodo = excluded.periodo, fecha = excluded.fecha, rut_receptor = excluded.rut_receptor,
         total = excluded.total, estado = excluded.estado, motivo = excluded.motivo,
         fuente = excluded.fuente, consultado_en = datetime('now')`
    );
    for (const x of detalle) {
      insD.run(rut, periodo, x.tipoSii, x.folio, x.fecha ?? null, x.rutReceptor ?? null, x.total ?? 0, x.estado, x.motivo ?? null, x.fuente);
    }
    d.prepare(
      `INSERT INTO sii_sincronizaciones (rut_emisor, periodo) VALUES (?, ?)
       ON CONFLICT(rut_emisor, periodo) DO UPDATE SET consultado_en = datetime('now','localtime')`
    ).run(rut, periodo);
    return { tipos: resumen.length, documentos: detalle.length };
  });
}

/** Boletas sospechosas (sin XML o en blanco) que conviene verificar una a una en la API de boletas. */
export function boletasSospechosas(rut, periodo) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, d.fecha, d.total, d.rut_receptor, d.sin_xml, s.nombre AS sucursal FROM docs_sisgen d
         JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.periodo = ? AND d.tipo_sii IN (39, 41) AND (d.sin_xml = 1 OR d.en_blanco = 1)`
    )
    .all(rut, periodo);
}

/** Boletas del mes republicadas en Sisgen hace poco (Track ID nuevo): se verifican una por una al SII. */
export function boletasReenviadas(rut, periodo, horas = 48) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, d.fecha, d.total, d.rut_receptor, d.sin_xml, s.nombre AS sucursal FROM envios_sii e
         JOIN docs_sisgen d ON d.rut_emisor = e.rut_emisor AND d.tipo_sii = e.tipo_sii AND d.folio = e.folio AND d.periodo = ?
         JOIN sucursales s ON s.id = d.sucursal_id
        WHERE e.rut_emisor = ? AND e.fecha LIKE ? || '%' AND e.tipo_sii IN (39, 41)
          AND e.reenviado_en >= datetime('now', ?)`
    )
    .all(periodo, rut, periodo, `-${horas} hours`);
}

/** Sucursales de una razón social con la última vez que se leyeron sus datos de Sisgen. */
export function sucursalesConLectura(rut) {
  // Último mes de cada sucursal por el índice (sucursal_id, periodo, …). La última lectura se busca solo en
  // ese mes (es el que se lee en cada pasada) y no en todo su historial, que son millones de documentos.
  return getDb()
    .prepare(
      `SELECT x.id, x.codigo, x.nombre, x.ultimo_periodo,
              (SELECT MAX(importado_en) FROM docs_sisgen d WHERE d.sucursal_id = x.id AND d.periodo = x.ultimo_periodo) AS ultima_lectura
         FROM (SELECT s.id, s.codigo, s.nombre, (SELECT MAX(periodo) FROM docs_sisgen d WHERE d.sucursal_id = s.id) AS ultimo_periodo
                 FROM sucursales s WHERE s.rut_empresa = ?) x
        ORDER BY x.nombre`
    )
    .all(rut);
}

/**
 * Última venta de cada sucursal que vendió entre `desde` y `hasta` (periodos YYYY-MM): sirve para saber
 * qué sucursales aún no envían sus ventas de un mes. Usa el índice (sucursal_id, periodo, …).
 */
export function ultimaVentaSucursales(rut, desde, hasta) {
  return getDb()
    .prepare(
      `SELECT s.id, s.nombre,
              (SELECT MAX(d.fecha) FROM docs_sisgen d WHERE d.sucursal_id = s.id AND d.periodo BETWEEN ? AND ?) AS ultima_venta
         FROM sucursales s WHERE s.rut_empresa = ? ORDER BY s.nombre`
    )
    .all(desde, hasta, rut)
    .filter((x) => x.ultima_venta);
}

/**
 * Huella de los datos de una razón social en un periodo: cambia cada vez que se reimporta
 * desde Sisgen o se vuelve a consultar el SII (sirve para no recalcular la cuadratura sin necesidad).
 */
export function huellaDatos(rut, periodo) {
  const d = getDb();
  const a = d.prepare('SELECT COUNT(*) AS n, MAX(importado_en) AS m FROM docs_sisgen WHERE rut_emisor = ? AND periodo = ?').get(rut, periodo);
  const b = d.prepare('SELECT COUNT(*) AS n, MAX(consultado_en) AS m FROM docs_sii WHERE rut_emisor = ? AND periodo = ?').get(rut, periodo);
  const c = sincronizacionSii(rut, periodo);
  const f = d.prepare('SELECT COUNT(*) AS n, MAX(consultado_en) AS m FROM sii_folios_externos WHERE rut_emisor = ? AND periodo = ?').get(rut, periodo);
  const g = d.prepare("SELECT COUNT(*) AS n, MAX(actualizado_en) AS m FROM envios_sii WHERE rut_emisor = ? AND fecha LIKE ? || '%'").get(rut, periodo);
  const h = d.prepare('SELECT COUNT(*) AS n, MAX(buscado_en) AS m FROM respaldo_documentos WHERE rut_emisor = ?').get(rut);
  return [a.n, a.m, b.n, b.m, c?.consultado_en, f.n, f.m, g.n, g.m, h.n, h.m, errorSii(rut, periodo)?.intentado_en].join('|');
}

const cacheVentas = new Map();
const CACHE_VENTAS_MS = 5 * 60 * 1000;

/**
 * Venta mensual (según Sisgen) de una razón social entre dos periodos (YYYY-MM), para el gráfico del inicio.
 * Igual que el "Total vendido" de la cuadratura: facturas, boletas y notas de débito suman, las notas de crédito restan.
 */
export function ventasPorMes(rut, desde, hasta) {
  const st = getDb().prepare(
    `SELECT periodo,
            SUM(CASE WHEN tipo_sii = 61 THEN -total WHEN tipo_sii IN (33, 34, 39, 41, 56, 110) THEN total ELSE 0 END) AS monto,
            SUM(CASE WHEN tipo_sii IN (33, 34, 39, 41, 56, 61, 110) THEN 1 ELSE 0 END) AS documentos
       FROM docs_sisgen INDEXED BY ix_sisgen_periodo
      WHERE rut_emisor = ? AND periodo BETWEEN ? AND ?
      GROUP BY periodo`
  );
  // Se guarda unos minutos en memoria: recorrer un año de ventas toma casi medio segundo por razón social
  const clave = `${rut}|${desde}|${hasta}`;
  let c = cacheVentas.get(clave);
  if (!c || Date.now() - c.en > CACHE_VENTAS_MS) cacheVentas.set(clave, c = { en: Date.now(), filas: st.all(rut, desde, hasta) });
  return new Map(c.filas.map((f) => [f.periodo, { periodo: f.periodo, monto: f.monto ?? 0, documentos: f.documentos ?? 0 }]));
}

export function resumenSii(rut, periodo) {
  return getDb().prepare('SELECT * FROM sii_resumen WHERE rut_emisor = ? AND periodo = ?').all(rut, periodo);
}

/** Anota (o borra, con error null) el último intento fallido de consultar al SII un periodo. */
export function anotarErrorSii(rut, periodo, error) {
  if (error == null) return getDb().prepare('DELETE FROM sii_errores WHERE rut_emisor = ? AND periodo = ?').run(rut, periodo);
  getDb().prepare(
    `INSERT INTO sii_errores (rut_emisor, periodo, error) VALUES (?, ?, ?)
     ON CONFLICT(rut_emisor, periodo) DO UPDATE SET error = excluded.error, intentado_en = datetime('now','localtime')`
  ).run(rut, periodo, String(error).slice(0, 500));
}

/** Último error al consultar al SII un periodo ({ error, intentado_en }) o null. */
export function errorSii(rut, periodo) {
  return getDb().prepare('SELECT error, intentado_en FROM sii_errores WHERE rut_emisor = ? AND periodo = ?').get(rut, periodo) ?? null;
}

export function sincronizacionSii(rut, periodo) {
  return getDb().prepare('SELECT consultado_en FROM sii_sincronizaciones WHERE rut_emisor = ? AND periodo = ?').get(rut, periodo) ?? null;
}

/** Reemplaza el índice de XML de meses vecinos de una sucursal/periodo. */
export function reemplazarXmlOtrosMeses(sucursalId, rutEmpresa, periodo, lista) {
  return transaccion((d) => {
    d.prepare('DELETE FROM xml_otros_meses WHERE sucursal_id = ? AND periodo = ?').run(sucursalId, periodo);
    const ins = d.prepare(
      'INSERT OR IGNORE INTO xml_otros_meses (sucursal_id, rut_empresa, periodo, tipo_sii, folio, fecha) VALUES (?,?,?,?,?,?)'
    );
    for (const x of lista) ins.run(sucursalId, rutEmpresa, periodo, x.tipoSii, x.folio, x.fecha ?? null);
    return lista.length;
  });
}

/** Map 'tipo-folio' -> fecha de XML emitidos en meses vecinos (cualquier sucursal del RUT). */
export function xmlOtrosMeses(rut, periodo) {
  const filas = getDb()
    .prepare('SELECT tipo_sii, folio, fecha FROM xml_otros_meses WHERE rut_empresa = ? AND periodo = ?')
    .all(rut, periodo);
  return new Map(filas.map((f) => [`${f.tipo_sii}-${f.folio}`, f.fecha]));
}

/** Los mismos XML de meses vecinos, con su sucursal: Set 'sucursal_id|tipo-folio'. */
export function xmlOtrosMesesPorSucursal(rut, periodo) {
  const filas = getDb()
    .prepare('SELECT sucursal_id, tipo_sii, folio FROM xml_otros_meses WHERE rut_empresa = ? AND periodo = ?')
    .all(rut, periodo);
  return new Set(filas.map((f) => `${f.sucursal_id}|${f.tipo_sii}-${f.folio}`));
}

/** Envíos al SII (Track ID y respuesta según DTESERVICE) de los documentos de un periodo. */
/** Guarda lo encontrado (o no) en la carpeta backup para documentos en blanco. resultados: Map 'BE-123' -> {encontrado,…} */
export function guardarRespaldos(rut, sucursalId, resultados) {
  return transaccion((d) => {
    const ins = d.prepare(`INSERT INTO respaldo_documentos (rut_emisor, tipo_sisgen, folio, sucursal_id, encontrado, archivo, hora, rut_cliente, total, lineas, buscado_en, fuente)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (rut_emisor, tipo_sisgen, folio) DO UPDATE SET sucursal_id = excluded.sucursal_id, encontrado = excluded.encontrado,
        archivo = excluded.archivo, hora = excluded.hora, rut_cliente = excluded.rut_cliente, total = excluded.total,
        lineas = excluded.lineas, buscado_en = excluded.buscado_en, fuente = excluded.fuente
      WHERE excluded.encontrado = 1 OR respaldo_documentos.encontrado = 0`);
    let n = 0;
    for (const [k, r] of resultados) {
      const [tipo, folio] = k.split('-');
      ins.run(rut, tipo, parseInt(folio, 10), sucursalId ?? null, r.encontrado ? 1 : 0, r.archivo ?? null, r.hora ?? null,
        r.rutCliente ?? null, r.total ?? null, r.encontrado ? JSON.stringify(r.lineas ?? []) : null, new Date().toISOString().replace('T', ' ').slice(0, 19), r.encontrado ? (r.fuente ?? 'BACKUP') : null);
      if (r.encontrado) n++;
    }
    return n;
  });
}

/** Búsquedas del detalle de documentos en blanco: Map 'BE-123' -> {encontrado, fuente, …} (también las no encontradas). */
export function respaldosDocumentos(rut) {
  const filas = getDb().prepare('SELECT * FROM respaldo_documentos WHERE rut_emisor = ?').all(rut);
  return new Map(filas.map((f) => [`${f.tipo_sisgen}-${f.folio}`, f.encontrado
    ? { encontrado: true, fuente: f.fuente ?? 'BACKUP', archivo: f.archivo, hora: f.hora, rutCliente: f.rut_cliente, total: f.total, lineas: JSON.parse(f.lineas ?? '[]') }
    : { encontrado: false }]));
}

/** Un documento en blanco con lo que llevaba según la carpeta backup (o null si no se encontró). */
export function respaldoDocumento(rut, tipoSisgen, folio) {
  const f = getDb().prepare(`
    SELECT r.*, d.fecha, d.total AS total_sisgen, d.en_blanco, d.sin_xml, s.nombre AS sucursal, e.razon_social
      FROM respaldo_documentos r
      LEFT JOIN docs_sisgen d ON d.rut_emisor = r.rut_emisor AND d.tipo_sisgen = r.tipo_sisgen AND d.folio = r.folio
      LEFT JOIN sucursales s ON s.id = COALESCE(d.sucursal_id, r.sucursal_id)
      LEFT JOIN empresas e ON e.rut = r.rut_emisor
     WHERE r.rut_emisor = ? AND r.tipo_sisgen = ? AND r.folio = ? AND r.encontrado = 1
     ORDER BY d.fecha DESC LIMIT 1`).get(rut, tipoSisgen, folio);
  if (!f) return null;
  return {
    rut, razonSocial: f.razon_social, sucursal: f.sucursal, tipoSisgen, folio, fecha: f.fecha,
    total: f.total ?? f.total_sisgen, fuente: f.fuente ?? 'BACKUP', archivo: f.archivo, lineas: JSON.parse(f.lineas ?? '[]'),
    enBlanco: !!f.en_blanco, sinXml: !!f.sin_xml,
  };
}

/**
 * Documentos en blanco (y completos pero sin XML de los últimos 90 días) de una sucursal que aún no se buscan en la carpeta backup / tabla DT
 * (o que no se encontraron y son de los últimos 3 días: el respaldo del día se sigue escribiendo).
 */
export function blancosSinRespaldo(sucursalId, limite = 200) {
  return getDb().prepare(`
    SELECT d.tipo_sisgen AS tipoSisgen, d.folio, d.fecha FROM docs_sisgen d
      LEFT JOIN respaldo_documentos r ON r.rut_emisor = d.rut_emisor AND r.tipo_sisgen = d.tipo_sisgen AND r.folio = d.folio
     WHERE d.sucursal_id = ? AND d.fecha IS NOT NULL
       AND (d.en_blanco = 1 OR (d.sin_xml = 1 AND d.fecha >= date('now', '-90 days') AND d.fecha < date('now', 'localtime')))
       AND (r.folio IS NULL OR (r.encontrado = 0 AND d.fecha >= date('now', '-3 days') AND r.buscado_en < datetime('now', '-1 hour')))
     ORDER BY d.fecha DESC LIMIT ?`).all(sucursalId, limite).map((x) => ({ ...x }));
}

export function enviosSii(rut, periodo) {
  const filas = getDb()
    .prepare("SELECT tipo_sii, folio, emitido_en, enviado_en, track_id, estado_envio, estado_sii, detalle_sii, actualizado_en FROM envios_sii WHERE rut_emisor = ? AND fecha LIKE ? || '%'")
    .all(rut, periodo);
  return new Map(filas.map((f) => [`${f.tipo_sii}-${f.folio}`, f]));
}

/**
 * Respuestas del SII a los envíos (carpeta Correo\Resultados) de los documentos de Sisgen del periodo.
 * Por documento: la última respuesta que lo aceptó (un reenvío corrige un rechazo); si ninguna lo aceptó, la última.
 */
export function resultadosEnvioPeriodo(rut, periodo) {
  const filas = getDb().prepare(
    `SELECT r.tipo_sii, r.folio, r.track_id, r.recibido_en, r.estado, r.aceptados, r.rechazados, r.reparos
       -- CROSS JOIN fija el orden: primero los documentos del mes y luego sus respuestas por la clave
       -- (rut, tipo, folio); al revés recorre todas las respuestas de la razón social
       FROM (SELECT DISTINCT tipo_sii, folio FROM docs_sisgen INDEXED BY ix_sisgen_periodo WHERE rut_emisor = ? AND periodo = ?) s
       CROSS JOIN resultados_envio r
      WHERE r.rut_emisor = ? AND r.tipo_sii = s.tipo_sii AND r.folio = s.folio
      ORDER BY (r.aceptados + r.reparos > 0), r.recibido_en`
  ).all(rut, periodo, rut);
  const mapa = new Map();
  for (const f of filas) {
    const ok = f.aceptados + f.reparos > 0;
    mapa.set(`${f.tipo_sii}-${f.folio}`, {
      origen: 'resultado',
      track_id: f.track_id,
      enviado_en: f.recibido_en,
      estado_sii: String(f.estado ?? '').slice(0, 3),
      detalle_sii: ok ? (f.reparos > 0 ? 'Aceptado con reparos' : 'Aceptado')
        : f.rechazados > 0 ? 'Rechazado' : String(f.estado ?? '').replace(/^\w{3}\s*-\s*/, ''),
      respuesta: ok ? 'aceptado' : 'rechazado',
    });
  }
  return mapa;
}

/**
 * Documentos (tipo-folio) registrados en Sisgen (F1, no en blanco) en OTRO mes que el indicado.
 * Sirve para no contar como "en blanco" un XML regenerado después para un documento de otro mes.
 */
export function registradosEnOtroMes(rut, periodo, claves) {
  if (!claves.length) return new Map();
  const st = getDb().prepare(
    // Solo cuenta si en ese otro mes está con una fecha de ese mismo mes: un registro guardado en un mes
    // que no es el de su fecha (p. ej. en las tablas de octubre con fecha 2 de noviembre) no manda.
    `SELECT periodo FROM docs_sisgen WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ? AND periodo <> ? AND en_blanco = 0
        AND (fecha IS NULL OR substr(fecha, 1, 7) = periodo) LIMIT 1`
  );
  const r = new Map();
  for (const k of claves) {
    const [tipo, folio] = k.split('-').map(Number);
    const f = st.get(rut, tipo, folio, periodo);
    if (f) r.set(k, f.periodo);
  }
  return r;
}

/**
 * Documentos guardados en las tablas de un mes que no es el de su fecha y que también están registrados
 * en el mes de su fecha: Set de 'tipo-folio' (ese registro es el que vale; esta copia no se cuenta).
 */
export function registradosEnSuMes(rut, periodo, docs) {
  const fuera = docs.filter((d) => d.tipo_sii && d.fecha && d.fecha.slice(0, 7) !== periodo);
  if (!fuera.length) return new Set();
  const st = getDb().prepare('SELECT 1 FROM docs_sisgen WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ? AND periodo = ? LIMIT 1');
  return new Set(fuera.filter((d) => st.get(rut, d.tipo_sii, d.folio, d.fecha.slice(0, 7))).map((d) => `${d.tipo_sii}-${d.folio}`));
}

/**
 * Documentos en blanco guardados en las tablas de un mes que no es el de su fecha y que el SII tiene
 * recibidos en el mes de su fecha: Set de 'tipo-folio' (se cuadran en ese mes, no aquí).
 */
export function enBlancoConSiiEnSuMes(rut, periodo, docs) {
  const fuera = docs.filter((d) => d.en_blanco && d.tipo_sii && d.fecha && d.fecha.slice(0, 7) !== periodo);
  if (!fuera.length) return new Set();
  const st = getDb().prepare(`SELECT 1 FROM docs_sii WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ?
      AND substr(fecha, 1, 7) = ? AND estado IN ('REGISTRADO', 'ACEPTADO', 'REPARO') LIMIT 1`);
  return new Set(fuera.filter((d) => st.get(rut, d.tipo_sii, d.folio, d.fecha.slice(0, 7))).map((d) => `${d.tipo_sii}-${d.folio}`));
}

/** Reemplaza los rangos CAF de una sucursal. */
export function reemplazarRangosCaf(sucursalId, rutEmpresa, rangos) {
  return transaccion((d) => {
    d.prepare('DELETE FROM caf_rangos WHERE sucursal_id = ?').run(sucursalId);
    const ins = d.prepare(
      `INSERT OR IGNORE INTO caf_rangos (sucursal_id, rut_empresa, tipo_sii, desde, hasta, archivo, fecha_autorizacion)
       VALUES (?,?,?,?,?,?,?)`
    );
    for (const r of rangos) {
      const fa = /^\d{4}-\d{2}-\d{2}$/.test(r.fechaAutorizacion ?? '') ? r.fechaAutorizacion : null;
      ins.run(sucursalId, rutEmpresa, r.tipoSii, r.desde, r.hasta, r.archivo ?? null, fa);
    }
    return rangos.length;
  });
}

export function rangosCaf(rut) {
  return getDb()
    .prepare(
      `SELECT c.tipo_sii, c.desde, c.hasta, c.fecha_autorizacion, s.nombre AS sucursal
         FROM caf_rangos c JOIN sucursales s ON s.id = c.sucursal_id
        WHERE c.rut_empresa = ?`
    )
    .all(rut);
}

/** Folio más alto emitido (en cualquier mes) dentro de un rango, o null si no se ha usado. */
export function ultimoFolioUsado(rut, tipoSii, desde, hasta) {
  return getDb()
    .prepare('SELECT MAX(folio) AS f FROM docs_sisgen WHERE rut_emisor = ? AND tipo_sii = ? AND folio BETWEEN ? AND ?')
    .get(rut, tipoSii, desde, hasta)?.f ?? null;
}

/** Cantidad de documentos Sisgen por tipo SII en un periodo. */
export function conteoSisgenPorTipo(rut, periodo) {
  const filas = getDb()
    .prepare('SELECT tipo_sii, COUNT(*) AS n FROM docs_sisgen WHERE rut_emisor = ? AND periodo = ? AND tipo_sii IS NOT NULL GROUP BY tipo_sii')
    .all(rut, periodo);
  return new Map(filas.map((f) => [f.tipo_sii, f.n]));
}

/** Boletas (u otro tipo) de Sisgen de un periodo, para verificarlas una a una. */
export function docsSisgenDeTipo(rut, periodo, tipoSii) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, d.fecha, d.total, d.rut_receptor, d.sin_xml, s.nombre AS sucursal FROM docs_sisgen d
         JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.periodo = ? AND d.tipo_sii = ?`
    )
    .all(rut, periodo, tipoSii);
}

/**
 * Documentos de Sisgen del periodo y tipo que hay que consultar uno a uno al SII (QueryEstDte):
 * los que aún no tienen una respuesta final (aceptado o anulado) de esa consulta.
 */
export function docsParaConsultarEstado(rut, periodo, tipoSii) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, max(d.fecha) AS fecha, max(d.total) AS total, max(d.rut_receptor) AS rut_receptor
         FROM docs_sisgen d
         LEFT JOIN docs_sii a ON a.rut_emisor = d.rut_emisor AND a.tipo_sii = d.tipo_sii AND a.folio = d.folio
        WHERE d.rut_emisor = ? AND d.periodo = ? AND d.tipo_sii = ? AND d.en_blanco = 0
          AND NOT (a.fuente = 'QUERY_EST_DTE' AND a.estado IN ('ACEPTADO', 'ANULADO'))
          AND (a.fuente IS NULL OR a.fuente = 'QUERY_EST_DTE')
        GROUP BY d.tipo_sii, d.folio`
    )
    .all(rut, periodo, tipoSii);
}

/** Un documento de Sisgen (para consultar su estado al SII). */
/** Dónde están registrados en Sisgen unos folios fuera del periodo dado (folios "emitidos en otro mes"). */
export function foliosEnOtrosPeriodos(rut, tipoSii, desde, hasta, periodo) {
  return getDb()
    .prepare(
      `SELECT d.periodo, d.folio, d.fecha, d.total, s.nombre AS sucursal FROM docs_sisgen d JOIN sucursales s ON s.id = d.sucursal_id
        WHERE d.rut_emisor = ? AND d.tipo_sii = ? AND d.folio BETWEEN ? AND ? AND d.periodo <> ? ORDER BY d.folio`
    )
    .all(rut, tipoSii, desde, hasta, periodo);
}

export function docSisgen(rut, tipoSii, folio) {
  return getDb()
    .prepare(
      `SELECT tipo_sii, folio, periodo, fecha, total, rut_receptor FROM docs_sisgen
        WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ? AND en_blanco = 0 ORDER BY periodo DESC LIMIT 1`
    )
    .get(rut, tipoSii, folio) ?? null;
}

/**
 * Boletas de Sisgen del periodo y tipo que aún no se han confirmado en la API de boletas del SII con su fecha y
 * monto actuales (las nuevas, y las que cambiaron en Sisgen después de confirmarlas).
 */
export function boletasSinVerificar(rut, periodo, tipoSii) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, d.fecha, d.total, d.rut_receptor, d.sin_xml, s.nombre AS sucursal FROM docs_sisgen d
         JOIN sucursales s ON s.id = d.sucursal_id
         LEFT JOIN boletas_verificadas v ON v.rut_emisor = d.rut_emisor AND v.tipo_sii = d.tipo_sii AND v.folio = d.folio
        WHERE d.rut_emisor = ? AND d.periodo = ? AND d.tipo_sii = ? AND d.fecha IS NOT NULL
          AND (v.folio IS NULL OR v.fecha IS NOT d.fecha OR abs(coalesce(v.total, 0) - coalesce(d.total, 0)) > 1)
        ORDER BY d.folio`
    )
    .all(rut, periodo, tipoSii);
}

/** Anota boletas confirmadas por la API de boletas (DOK) con la fecha y el monto con que se consultaron. */
export function marcarBoletasVerificadas(rut, boletas) {
  if (!boletas.length) return 0;
  return transaccion((d) => {
    const up = d.prepare(
      `INSERT INTO boletas_verificadas (rut_emisor, tipo_sii, folio, fecha, total) VALUES (?,?,?,?,?)
       ON CONFLICT(rut_emisor, tipo_sii, folio) DO UPDATE SET fecha = excluded.fecha, total = excluded.total,
         verificado_en = datetime('now')`
    );
    for (const b of boletas) up.run(rut, b.tipo_sii, b.folio, b.fecha ?? null, b.total ?? 0);
    return boletas.length;
  });
}

/** Boletas del periodo que la API de boletas dejó con algún problema (se vuelven a consultar). */
export function boletasConProblemaApi(rut, periodo) {
  return getDb()
    .prepare(
      `SELECT d.tipo_sii, d.folio, d.fecha, d.total, d.rut_receptor, d.sin_xml, s.nombre AS sucursal FROM docs_sii a
         JOIN docs_sisgen d ON d.rut_emisor = a.rut_emisor AND d.tipo_sii = a.tipo_sii AND d.folio = a.folio AND d.periodo = a.periodo
         JOIN sucursales s ON s.id = d.sucursal_id
        WHERE a.rut_emisor = ? AND a.periodo = ? AND a.fuente = 'API_BOLETA' AND a.estado <> 'ACEPTADO'`
    )
    .all(rut, periodo);
}

/**
 * Borra las respuestas de la API de boletas guardadas para intentos sin timbre (folios de otra sucursal que
 * Sisgen no timbró): se consultaron con los datos del intento, pero ese folio en el SII es otro documento.
 */
export function borrarConsultasDeIntentos(rut, periodo, intentos) {
  if (!intentos.length) return 0;
  const st = getDb().prepare(
    `DELETE FROM docs_sii WHERE rut_emisor = ? AND periodo = ? AND tipo_sii = ? AND folio = ? AND fuente = 'API_BOLETA' AND fecha IS ?`
  );
  return transaccion(() => intentos.reduce((n, b) => n + Number(st.run(rut, periodo, b.tipo_sii, b.folio, b.fecha ?? null).changes), 0));
}

/** Reemplaza los bloques de folios externos detectados para un RUT/periodo/tipo. */
export function reemplazarFoliosExternos(rut, periodo, tipoSii, bloques) {
  return transaccion((d) => {
    d.prepare('DELETE FROM sii_folios_externos WHERE rut_emisor = ? AND periodo = ? AND tipo_sii = ?').run(rut, periodo, tipoSii);
    const ins = d.prepare(
      `INSERT INTO sii_folios_externos (rut_emisor, periodo, tipo_sii, desde, ultimo, cantidad, caf_antes, caf_despues)
       VALUES (?,?,?,?,?,?,?,?)`
    );
    for (const b of bloques) ins.run(rut, periodo, tipoSii, b.desde, b.ultimo, b.cantidad, b.antes ?? null, b.despues ?? null);
    return bloques.length;
  });
}

export function foliosExternos(rut, periodo) {
  return getDb().prepare('SELECT * FROM sii_folios_externos WHERE rut_emisor = ? AND periodo = ? ORDER BY tipo_sii, desde').all(rut, periodo);
}

/** Inserta o actualiza el estado SII de documentos. */
export function guardarDocsSii(docs) {
  return transaccion((d) => {
    const up = d.prepare(
      `INSERT INTO docs_sii (rut_emisor, periodo, tipo_sii, folio, fecha, rut_receptor, total, estado, motivo, fuente)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(rut_emisor, tipo_sii, folio) DO UPDATE SET
         periodo = excluded.periodo, fecha = excluded.fecha, rut_receptor = excluded.rut_receptor,
         total = excluded.total, estado = excluded.estado, motivo = excluded.motivo,
         fuente = excluded.fuente, consultado_en = datetime('now')`
    );
    for (const x of docs) {
      up.run(x.rutEmisor, x.periodo, x.tipoSii, x.folio, x.fecha ?? null, x.rutReceptor ?? null,
        x.total ?? 0, x.estado, x.motivo ?? null, x.fuente);
    }
    return docs.length;
  });
}

export function hayDatos() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM empresas').get().n > 0;
}

/** Historial de envío de un documento: traza de Sisgen (envios_sii) y respuestas del SII (resultados_envio). */
export function historialEnvio(rut, tipo, folio) {
  const d = getDb();
  return {
    traza: d.prepare('SELECT emitido_en, enviado_en, track_id, estado_envio, estado_sii, detalle_sii, actualizado_en FROM envios_sii WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ?')
      .get(rut, tipo, folio) ?? null,
    resultados: d.prepare(`SELECT track_id, recibido_en, estado, informados, aceptados, rechazados, reparos
                             FROM resultados_envio WHERE rut_emisor = ? AND tipo_sii = ? AND folio = ? ORDER BY recibido_en`)
      .all(rut, tipo, folio).map((r) => ({ ...r })),
  };
}
