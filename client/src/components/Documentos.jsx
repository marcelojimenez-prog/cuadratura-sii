import { useEffect, useMemo, useState } from 'react';
import { api, pesos, numero, fecha, ESTADO_INFO, descargarCsv } from '../util.js';
import { urlDocumentoEnBlanco } from './DocumentoEnBlanco.jsx';

const TAMANOS = [25, 50, 75, 100];
// Cantidad por página elegida por el usuario (se recuerda en este navegador)
const leerPorPagina = () => { try { const n = Number(localStorage.getItem('detalle-por-pagina')); return TAMANOS.includes(n) ? n : 25; } catch { return 25; } };

/** URL de descarga del XML o PDF; null si el documento no tiene archivos (sin XML o solo en el SII). */
export function urlArchivo(rut, d, formato) {
  if (!d.tipoSisgen || !d.sucursal || d.sinXml) return null;
  return `/api/documento/${encodeURIComponent(rut)}/${d.tipoSii}/${d.folio}/${formato}?sucursal=${encodeURIComponent(d.sucursal)}`;
}

function BotonesArchivo({ rut, d, chico }) {
  const pdf = urlArchivo(rut, d, 'pdf');
  const xml = urlArchivo(rut, d, 'xml');
  const cls = `btn ${chico ? 'btn-sm py-0 px-2' : 'btn-sm'} btn-outline-primary`;
  if (!pdf) {
    return <span className="small text-secondary" title="No hay XML generado para este documento">—</span>;
  }
  return (
    <span className="d-inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
      <a className={cls} href={pdf} target="_blank" rel="noreferrer" title="Ver PDF">PDF</a>
      <a className={cls} href={xml} download title="Descargar XML">XML</a>
    </span>
  );
}
const folioAjeno = (d) => !!(d.sucursal && d.cafSucursal && d.cafSucursal !== d.sucursal);
const VACIO = { sucursal: '', tipo: '', estado: '', buscar: '' };

/**
 * Filtro de estado simple para el cliente. "Rechazado" agrupa lo que el SII no aceptó (rechazado o
 * no recibido), salvo los de CAF vencido, que tienen su propia opción. El detalle se ve en cada fila.
 * Los de folio de otra sucursal tienen una opción por sucursal: "OTRA:<nombre>".
 */
function cumpleEstado(d, filtro) {
  switch (filtro) {
    case 'ACEPTADO': return d.estado === 'OK';
    case 'RECHAZADO': return (d.estado === 'RECHAZADO' || d.estado === 'FALTA_EN_SII') && !d.cafVencido;
    case 'CAF_VENCIDO': return !!d.cafVencido;
    case 'MONTO_DISTINTO': return d.estado === 'MONTO_DISTINTO';
    case 'EN_BLANCO': return d.enBlanco;
    // filtros específicos que pueden llegar desde el resumen o las alertas
    case 'SIN_XML': return d.sinXml;
    case 'OTRA_SUCURSAL': return folioAjeno(d);
    default:
      if (filtro.startsWith('OTRA:')) return folioAjeno(d) && d.cafSucursal === filtro.slice(5);
      return d.estado === filtro;
  }
}

export default function Documentos({ datos, filtroInicial }) {
  const [f, setF] = useState(VACIO);
  const [pagina, setPagina] = useState(0);
  const [porPagina, setPorPagina] = useState(leerPorPagina);
  const [detalle, setDetalle] = useState(null);

  useEffect(() => {
    if (filtroInicial) {
      const { _t, ...resto } = filtroInicial;
      setF({ ...VACIO, ...resto });
    }
  }, [filtroInicial]);
  useEffect(() => setPagina(0), [f, datos, porPagina]);

  const docs = datos.documentos;
  const sucursales = useMemo(() => [...new Set(docs.map((d) => d.sucursal).filter(Boolean))].sort(), [docs]);
  const tipos = useMemo(() => [...new Map(docs.map((d) => [d.tipoSii, d.tipoNombre])).entries()], [docs]);
  // Sucursales dueñas de folios usados por otra sucursal (una opción de filtro por cada una)
  const sucursalesDuenas = useMemo(() => [...new Set(docs.filter(folioAjeno).map((d) => d.cafSucursal))].sort(), [docs]);

  const filtrados = useMemo(() => {
    const q = f.buscar.trim().toLowerCase();
    return docs.filter((d) =>
      (!f.sucursal || d.sucursal === f.sucursal) &&
      (!f.tipo || String(d.tipoSii) === f.tipo) &&
      (!f.estado || cumpleEstado(d, f.estado)) &&
      (!q || String(d.folio).includes(q) || (d.rutReceptor ?? '').toLowerCase().includes(q) || (d.nombreReceptor ?? '').toLowerCase().includes(q))
    );
  }, [docs, f]);

  const paginas = Math.max(1, Math.ceil(filtrados.length / porPagina));
  const vista = filtrados.slice(pagina * porPagina, (pagina + 1) * porPagina);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  // Conteo y cambio de página: van arriba y abajo de la tabla
  const conteo = (
    <span className="text-secondary">
      {filtrados.length ? `${numero(pagina * porPagina + 1)} a ${numero(pagina * porPagina + vista.length)} de ` : ''}{numero(filtrados.length)} documentos
    </span>
  );
  const navegacion = (
    <div className="btn-group btn-group-sm">
      <button className="btn btn-outline-secondary" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
      <span className="btn btn-outline-secondary disabled">{pagina + 1} / {paginas}</span>
      <button className="btn btn-outline-secondary" disabled={pagina >= paginas - 1} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
    </div>
  );

  const exportar = () =>
    descargarCsv(`cuadratura_${datos.rut}_${datos.periodo}.csv`, filtrados, [
      { titulo: 'Tipo', valor: (d) => d.tipoNombre },
      { titulo: 'Cod SII', valor: (d) => d.tipoSii },
      { titulo: 'Folio', valor: (d) => d.folio },
      { titulo: 'Fecha', valor: (d) => d.fecha },
      { titulo: 'Sucursal', valor: (d) => d.sucursal },
      { titulo: 'RUT receptor', valor: (d) => d.rutReceptor },
      { titulo: 'Receptor', valor: (d) => d.nombreReceptor },
      { titulo: 'Monto Sisgen', valor: (d) => d.montoSisgen },
      { titulo: 'Monto SII', valor: (d) => d.montoSii },
      { titulo: 'Estado', valor: (d) => ESTADO_INFO[d.estado].texto },
      { titulo: 'Documento en blanco', valor: (d) => (d.enBlanco ? 'Sí' : '') },
      { titulo: 'Folio corresponde a', valor: (d) => d.cafSucursal ?? '' },
      { titulo: 'Sin XML generado', valor: (d) => (d.sinXml ? 'Sí' : '') },
      { titulo: 'Motivo', valor: (d) => d.motivo },
    ]);

  return (
    <div className="card tarjeta">
      <div className="card-header">
        <div className="row g-2 align-items-center" data-recorrido="detalle-filtros">
          <div className="col-12 col-md-3">
            <input className="form-control form-control-sm" placeholder="Buscar folio, RUT o cliente" value={f.buscar} onChange={set('buscar')} aria-label="Buscar" />
          </div>
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={f.sucursal} onChange={set('sucursal')} aria-label="Sucursal">
              <option value="">Todas las sucursales</option>
              {sucursales.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3">
            <select className="form-select form-select-sm" value={f.tipo} onChange={set('tipo')} aria-label="Tipo">
              <option value="">Todos los tipos</option>
              {tipos.map(([t, n]) => <option key={t} value={t}>{n}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <select className="form-select form-select-sm" value={f.estado} onChange={set('estado')} aria-label="Estado">
              <option value="">Todos los estados</option>
              <option value="ACEPTADO">Aceptado</option>
              <option value="RECHAZADO">Rechazado</option>
              <option value="CAF_VENCIDO">CAF vencido</option>
              <option value="MONTO_DISTINTO">Monto distinto</option>
              <option value="EN_BLANCO">Documento en blanco</option>
              {sucursalesDuenas.map((s) => <option key={s} value={`OTRA:${s}`}>Folio corresponde a {s}</option>)}
              {/* filtro específico que llega desde el resumen o las alertas */}
              {f.estado && !['ACEPTADO', 'RECHAZADO', 'CAF_VENCIDO', 'MONTO_DISTINTO', 'EN_BLANCO'].includes(f.estado) && !f.estado.startsWith('OTRA:') && (
                <option value={f.estado}>{ESTADO_INFO[f.estado]?.texto ?? (f.estado === 'SIN_XML' ? 'Sin XML generado' : 'Folio de otra sucursal')}</option>
              )}
            </select>
          </div>
          <div className="col-6 col-md-2 d-flex gap-2 justify-content-end">
            <button className="btn btn-sm btn-outline-secondary" onClick={() => setF(VACIO)}>Limpiar</button>
            <button className="btn btn-sm btn-primary" onClick={exportar}>Exportar</button>
          </div>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2 mt-2 small">
          <label className="d-flex align-items-center gap-2 mb-0 text-secondary">
            Mostrar
            <select className="form-select form-select-sm w-auto" value={porPagina} aria-label="Documentos por página"
              onChange={(e) => { const n = Number(e.target.value); setPorPagina(n); try { localStorage.setItem('detalle-por-pagina', String(n)); } catch { /* sin almacenamiento */ } }}>
              {TAMANOS.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            documentos por página
          </label>
          <span className="ms-auto">{conteo}</span>
          {navegacion}
        </div>
      </div>

      <div className="table-responsive">
        <table className="table table-hover table-sm mb-0 align-middle tabla-docs">
          <thead>
            <tr>
              <th>Tipo</th><th className="text-center">Folio</th><th>Fecha</th><th>Sucursal</th>
              <th>Receptor</th><th className="text-end">Monto</th><th>Estado SII</th><th className="text-center">Archivos</th>
            </tr>
          </thead>
          <tbody>
            {vista.map((d, i) => (
              <tr key={`${d.tipoSii}-${d.folio}-${d.sucursal}-${i}`} className="fila-click" onClick={() => setDetalle(d)}
                data-recorrido={i === 0 ? 'detalle-fila' : undefined}>
                <td className="small">{d.tipoNombre}</td>
                <td className="tabla-num col-folio">{numero(d.folio)}</td>
                <td className="small text-nowrap">{fecha(d.fecha)}</td>
                <td className="small">
                  {d.sucursal ?? <span className="text-secondary">—</span>}
                  {folioAjeno(d) && <div className="text-warning-emphasis">Folio de {d.cafSucursal}</div>}
                </td>
                <td className="small text-truncate" style={{ maxWidth: 220 }}>{d.nombreReceptor ?? d.rutReceptor ?? <span className="text-secondary">Consumidor final</span>}</td>
                <td className="tabla-num col-total">{pesos(d.montoSisgen ?? d.montoSii)}</td>
                <td>
                  <span className={`badge text-bg-${ESTADO_INFO[d.estado].color}`}>{ESTADO_INFO[d.estado].texto}</span>
                  {d.cafVencido && <span className="badge text-bg-danger ms-1" title="El CAF venció: hay que anular el folio en el SII">CAF vencido</span>}
                  {d.enBlanco && <span className="badge text-bg-dark ms-1">En blanco</span>}
                  {d.sinXml && <span className="badge text-bg-danger ms-1">Sin XML</span>}
                </td>
                <td className="text-center text-nowrap"><BotonesArchivo rut={datos.rut} d={d} chico /></td>
              </tr>
            ))}
            {!vista.length && <tr><td colSpan={8} className="text-center text-secondary py-4">Sin documentos para este filtro</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card-footer bg-transparent d-flex justify-content-between align-items-center small">
        {conteo}
        {navegacion}
      </div>

      {detalle && <Detalle d={detalle} rut={datos.rut} cerrar={() => setDetalle(null)} />}
    </div>
  );
}

function Detalle({ d, rut, cerrar }) {
  const info = ESTADO_INFO[d.estado];
  const fila = (k, sisgen, sii) => (
    <tr><th className="fw-normal text-secondary">{k}</th><td>{sisgen ?? '—'}</td><td>{sii ?? '—'}</td></tr>
  );
  return (
    <>
      <div className="modal d-block" tabIndex={-1} role="dialog" onClick={cerrar}>
        <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
          <div className="modal-content">
            <div className="modal-header">
              <h2 className="modal-title h5">{d.tipoNombre} N° {numero(d.folio)}</h2>
              <button className="btn-close" onClick={cerrar} aria-label="Cerrar" />
            </div>
            <div className="modal-body">
              <div className={`alert alert-${info.color === 'light' ? 'secondary' : info.color} py-2`}>
                <strong>{info.texto}</strong>{d.motivo && <> — {d.motivo}</>}
              </div>
              {folioAjeno(d) && (
                <div className="alert alert-warning py-2">
                  <strong>Folio de otra sucursal</strong> — emitido por {d.sucursal}, pero corresponde al CAF de{' '}
                  <strong>{d.cafSucursal}</strong> ({numero(d.cafDesde)} al {numero(d.cafHasta)}).
                </div>
              )}
              {d.cafVencido && (
                <div className="alert alert-danger py-2">
                  <strong>CAF vencido</strong> — el SII no recibió este documento y el CAF de su folio venció
                  el {fecha(d.venceCaf)}: ya no se puede enviar; hay que anular el folio en el SII.
                </div>
              )}
              {d.sinXml && (
                <div className="alert alert-danger py-2">
                  <strong>Sin XML generado</strong> — está registrado en Sisgen pero no se generó su XML;
                  probablemente no se envió al SII.
                </div>
              )}
              {d.enBlanco && (
                <div className="alert alert-dark py-2">
                  <strong>Documento en blanco</strong> — no quedó registrado completo en Sisgen.
                  {d.respaldo?.encontrado ? (
                    <div className="mt-1">
                      <a href={urlDocumentoEnBlanco(rut, d.respaldo.tipoSisgen ?? d.tipoSisgen, d.folio)} target="_blank" rel="noopener">Ver qué llevaba ↗</a>
                    </div>
                  ) : (
                    <div className="mt-1 fw-semibold">
                      {d.respaldo ? 'Detalle no encontrado en ninguna tabla: eliminar' : 'Buscando su detalle en Sisgen…'}
                    </div>
                  )}
                </div>
              )}
              <table className="table table-sm mb-0">
                <thead><tr><th></th><th>Sisgen</th><th>SII</th></tr></thead>
                <tbody>
                  {fila('Sucursal', d.sucursal, null)}
                  {d.cafSucursal && fila('Rango CAF', `${d.cafSucursal} (${numero(d.cafDesde)} al ${numero(d.cafHasta)})`, null)}
                  {fila('Fecha', fecha(d.fecha), d.montoSii != null ? fecha(d.fecha) : null)}
                  {fila('Receptor', d.nombreReceptor ?? d.rutReceptor, d.montoSii != null ? d.rutReceptor : null)}
                  {fila('Monto', pesos(d.montoSisgen), d.montoSii != null ? pesos(d.montoSii) : null)}
                  {fila('Estado', d.tipoSisgen ? `Emitido (${d.tipoSisgen})` : 'No existe', d.estadoSii)}
                  {fila('Fuente', null, d.fuenteSii)}
                </tbody>
              </table>
              <EstadoSii rut={rut} d={d} />
              <HistorialEnvio rut={rut} d={d} />
            </div>
            <div className="modal-footer">
              {urlArchivo(rut, d, 'pdf') ? (
                <>
                  <a className="btn btn-primary" href={urlArchivo(rut, d, 'pdf')} target="_blank" rel="noreferrer">Ver PDF</a>
                  <a className="btn btn-outline-primary" href={urlArchivo(rut, d, 'xml')} download>Descargar XML</a>
                </>
              ) : (
                <span className="small text-secondary">Este documento no tiene XML generado: no hay PDF ni XML para descargar.</span>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop show" />
    </>
  );
}

const ESTADO_CONSULTA = { ACEPTADO: 'success', NO_RECIBIDO: 'danger', ANULADO: 'dark', REPARO: 'warning' };
const TIPOS_BOLETA = new Set([35, 38, 39, 41]);

/** Botón "Consultar estado en el SII" (como "actualizar estado" de Sisgen): pregunta al SII por este documento. */
function EstadoSii({ rut, d }) {
  const [r, setR] = useState(null);
  const [cargando, setCargando] = useState(false);
  if (TIPOS_BOLETA.has(d.tipoSii) || !d.tipoSisgen) return null;
  const consultar = () => {
    setCargando(true);
    api(`/api/estado-sii/${encodeURIComponent(rut)}/${d.tipoSii}/${d.folio}`, { metodo: 'POST' })
      .then(setR).catch((e) => setR({ error: e.message })).finally(() => setCargando(false));
  };
  return (
    <div className="d-flex flex-wrap align-items-center gap-2 mt-3">
      <button type="button" className="btn btn-sm btn-outline-primary" disabled={cargando} onClick={consultar}>
        {cargando ? 'Consultando al SII…' : 'Consultar estado en el SII'}
      </button>
      {r?.error && <span className="small text-danger">{r.error}</span>}
      {r?.codigo && (
        <span className="small">
          <span className={`badge text-bg-${ESTADO_CONSULTA[r.estado] ?? 'secondary'}`}>{r.glosa ?? r.codigo}</span>{' '}
          ({r.codigo}) · la tabla se actualiza en menos de un minuto
        </span>
      )}
    </div>
  );
}

const RESPUESTA = {
  aceptado: ['success', 'Aceptado'],
  rechazado: ['danger', 'Rechazado'],
  reparo: ['warning', 'Aceptado con reparos'],
  pendiente: ['warning', 'Esperando respuesta'],
};

// Respuesta según el archivo de Correo\Resultados (conteos de aceptados / rechazados / reparos)
const respuestaResultado = (r) => (r.rechazados > 0 ? 'rechazado' : r.reparos > 0 ? 'reparo' : r.aceptados > 0 ? 'aceptado' : 'pendiente');
const fechaHora = (v) => (v ? `${fecha(v.slice(0, 10))} ${v.slice(11, 16)}` : null);

/**
 * Historial de envío al SII: emitido en Sisgen → enviado (Track ID) → respuesta del SII.
 * Junta la traza de Sisgen (trazadte) con las respuestas guardadas en Correo\Resultados; si el documento
 * se reenvió, aparece cada envío con su Track ID.
 */
function HistorialEnvio({ rut, d }) {
  const [h, setH] = useState(null);
  useEffect(() => {
    api(`/api/envio/${encodeURIComponent(rut)}/${d.tipoSii}/${d.folio}`).then(setH).catch(() => setH({ traza: null, resultados: [] }));
  }, [rut, d.tipoSii, d.folio]);
  if (!h) return <div className="small text-secondary mt-3">Buscando historial de envío…</div>;

  const t = h.traza;
  const pasos = [];
  if (t?.emitido_en) pasos.push({ titulo: 'Emitido en Sisgen', cuando: t.emitido_en });
  if (h.resultados.length) {
    h.resultados.forEach((r, i) => {
      const [color, texto] = RESPUESTA[respuestaResultado(r)];
      pasos.push({
        titulo: h.resultados.length > 1 ? `Envío ${i + 1} · respuesta del SII` : 'Respuesta del SII',
        cuando: fechaHora(r.recibido_en),
        extra: <><span className={`badge text-bg-${color}`}>{texto}</span> Track ID <strong>{r.track_id}</strong>
          {r.estado && <div>{r.estado}</div>}</>,
      });
    });
  } else if (t) {
    const [color, texto] = RESPUESTA[d.envio?.respuesta] ?? ['secondary', 'Sin respuesta registrada'];
    pasos.push({ titulo: 'Enviado al SII', cuando: t.enviado_en, extra: t.track_id && <>Track ID <strong>{t.track_id}</strong></> });
    pasos.push({ titulo: 'Respuesta del SII', extra: <><span className={`badge text-bg-${color}`}>{texto}</span>{' '}
      {[t.estado_sii, t.detalle_sii].filter(Boolean).join(' · ')}</> });
  }
  if (!pasos.length) {
    return <div className="small text-secondary mt-3">Sin registro de envío al SII para este documento. El portal recibe las trazas desde el día en que se instaló el agente de la sucursal.</div>;
  }
  return (
    <div className="historial-envio mt-3">
      <div className="fw-semibold mb-2">Historial de envío</div>
      <ol className="list-unstyled mb-0">
        {pasos.map((p, i) => (
          <li key={i} className="hecho">
            <div className="small fw-semibold">{p.titulo}</div>
            <div className="small text-secondary">{p.cuando}{p.cuando && p.extra ? ' · ' : ''}{p.extra}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}
