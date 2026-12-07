import { useEffect, useRef, useState } from 'react';
import { api, pesos, fecha, numero } from '../util.js';
import { NOMBRES_TIPO } from './tiposDocumento.js';

const VACIO = { tipo: '', sucursal: '', folio: '', desde: '', hasta: '', texto: '' };

/** Búsqueda de documentos en todo el historial de la razón social, con descarga de XML y PDF. Páginas de 100 filas. */
export default function BuscarDocumentos({ rut, sucursales = [], filtroInicial = null }) {
  const inicio = { ...VACIO, ...(filtroInicial ?? {}) };
  delete inicio._t;
  const [filtros, setFiltros] = useState(inicio);
  const [aplicados, setAplicados] = useState(inicio);
  const [resultado, setResultado] = useState(null);
  const [pagina, setPagina] = useState(0);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const arriba = useRef(null);

  useEffect(() => {
    setCargando(true);
    const p = new URLSearchParams({ ...Object.fromEntries(Object.entries(aplicados).filter(([, v]) => v)), pagina });
    api(`/api/buscar/${encodeURIComponent(rut)}?${p}`)
      .then((d) => { setResultado(d); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false));
  }, [rut, aplicados, pagina]);

  const cambiar = (k) => (e) => setFiltros({ ...filtros, [k]: e.target.value });
  // Tipo y sucursal se aplican al elegirlos (así lo que dice el filtro siempre coincide con la tabla)
  const elegir = (k) => (e) => { const f = { ...filtros, [k]: e.target.value }; setFiltros(f); setPagina(0); setAplicados(f); };
  const buscar = (e) => { e.preventDefault(); setPagina(0); setAplicados(filtros); };
  const limpiar = () => { setFiltros(VACIO); setPagina(0); setAplicados(VACIO); };
  const irA = (n) => { setPagina(n); arriba.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const enlace = (d, formato) => `/api/documento/${encodeURIComponent(rut)}/${d.tipo_sii}/${d.folio}/${formato}`;

  const porPagina = resultado?.porPagina ?? 100;
  const desdeFila = pagina * porPagina + 1;
  const hastaFila = pagina * porPagina + (resultado?.documentos.length ?? 0);
  const paginacion = resultado && (pagina > 0 || resultado.hayMas) && (
    <div className="paginacion-docs">
      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={cargando || pagina === 0} onClick={() => irA(pagina - 1)}>‹ Anterior</button>
      <span>Página <strong>{pagina + 1}</strong> · filas {numero(desdeFila)}–{numero(hastaFila)}</span>
      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={cargando || !resultado.hayMas} onClick={() => irA(pagina + 1)}>Siguiente ›</button>
    </div>
  );

  return (
    <>
      <form className="card tarjeta mb-3" data-recorrido="buscar-form" onSubmit={buscar}>
        <div className="card-body row g-2 align-items-end">
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label small mb-1" htmlFor="b-tipo">Tipo</label>
            <select id="b-tipo" className="form-select form-select-sm" value={filtros.tipo} onChange={elegir('tipo')}>
              <option value="">Todos</option>
              {Object.entries(NOMBRES_TIPO).map(([t, n]) => <option key={t} value={t}>{n}</option>)}
            </select>
          </div>
          {sucursales.length > 1 && (
            <div className="col-6 col-md-3 col-xl-2">
              <label className="form-label small mb-1" htmlFor="b-sucursal">Sucursal</label>
              <select id="b-sucursal" className="form-select form-select-sm" value={filtros.sucursal} onChange={elegir('sucursal')}>
                <option value="">Todas</option>
                {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </div>
          )}
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1" htmlFor="b-folio">Folio</label>
            <input id="b-folio" className="form-control form-control-sm" value={filtros.folio}
              placeholder="Ej.: 120 o 120-130"
              onChange={(e) => setFiltros({ ...filtros, folio: e.target.value.replace(/[^\d-]/g, '').replace(/-+/g, '-') })} />
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1" htmlFor="b-desde">Desde</label>
            <input id="b-desde" type="date" min="2001-01-01" className="form-control form-control-sm" value={filtros.desde} onChange={cambiar('desde')} />
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1" htmlFor="b-hasta">Hasta</label>
            <input id="b-hasta" type="date" min="2001-01-01" className="form-control form-control-sm" value={filtros.hasta} onChange={cambiar('hasta')} />
          </div>
          <div className="col-12 col-md">
            <label className="form-label small mb-1" htmlFor="b-texto">Cliente (RUT o nombre)</label>
            <input id="b-texto" className="form-control form-control-sm" value={filtros.texto} onChange={cambiar('texto')} />
          </div>
          <div className="col-12 d-flex gap-2 justify-content-end">
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={limpiar}>Limpiar</button>
            <button type="submit" className="btn btn-sm btn-primary boton-marca">Buscar</button>
          </div>
        </div>
      </form>

      <div ref={arriba} />
      {resultado && (
        <div className="small text-secondary mb-2">
          {resultado.archivo.documentos > 0
            ? <>El portal tiene {numero(resultado.archivo.documentos)} XML archivados de esta razón social, desde el {fecha(resultado.archivo.desde)}.</>
            : <>Aún no hay XML archivados en el portal: se muestran los documentos importados de Sisgen.</>}
        </div>
      )}
      {error && <div className="alert alert-danger">{error}</div>}
      {cargando && !resultado && <div className="text-secondary">Buscando…</div>}

      {resultado && (
        <>
          {paginacion}
          <div className="marco-docs" style={{ opacity: cargando ? 0.6 : 1 }}>
            <div className="table-responsive">
              <table className="table table-sm table-hover align-middle mb-0 tabla-docs">
                <thead>
                  <tr><th>Fecha</th><th>Documento</th><th className="text-center">Folio</th><th>Cliente</th><th className="text-end">Total</th><th>Sucursal</th><th className="text-center">Descargar</th></tr>
                </thead>
                <tbody>
                  {resultado.documentos.map((d) => (
                    <tr key={`${d.tipo_sii}-${d.folio}`}>
                      <td className="text-nowrap">{fecha(d.fecha)}</td>
                      <td>{NOMBRES_TIPO[d.tipo_sii] ?? `Tipo ${d.tipo_sii}`}</td>
                      <td className="tabla-num text-center col-folio">{numero(d.folio)}</td>
                      <td>{d.nombre_receptor || '—'}{d.rut_receptor && d.rut_receptor !== '66666666-6' && <div className="small text-secondary">{d.rut_receptor}</div>}</td>
                      <td className="tabla-num col-total">{pesos(d.total)}</td>
                      <td className="small">{d.sucursal ?? '—'}</td>
                      <td className="text-center text-nowrap">
                        <a className="btn btn-sm btn-outline-secondary me-1" href={enlace(d, 'pdf')} target="_blank" rel="noopener">PDF</a>
                        <a className="btn btn-sm btn-outline-secondary" href={enlace(d, 'xml')}>XML</a>
                      </td>
                    </tr>
                  ))}
                  {resultado.documentos.length === 0 && (
                    <tr><td colSpan={7} className="text-center text-secondary py-4">No se encontraron documentos con esos filtros.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          {paginacion}
        </>
      )}
    </>
  );
}
