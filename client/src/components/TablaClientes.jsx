import { useEffect, useMemo, useState } from 'react';
import { api, numero, haceCuanto, numeroRut, formatoRut, nombrePeriodo } from '../util.js';

const leer = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

// Columnas ordenables de la tabla (clic en el título)
const COLUMNAS = [
  { id: 'razon', titulo: 'Cliente / razón social', valor: (r) => r.razonSocial.toLowerCase() },
  { id: 'rut', titulo: 'RUT', valor: (r) => numeroRut(r.rut) },
  { id: 'sucursales', titulo: 'Sucursales', valor: (r) => r.sucursales, num: true },
  { id: 'lectura', titulo: 'Última lectura', valor: (r) => r.lecturaMasAntigua ?? '' },
];
const POR_PAGINA = 25;
const DESTACADAS = 8;

// Para buscar sin importar mayúsculas, tildes, puntos ni guion del RUT
const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const soloRut = (s) => String(s ?? '').toLowerCase().replace(/[^0-9k]/g, '');

const IconoCuadratura = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 19V5" /><path d="M4 19h16" /><path d="M8 15l3-4 3 2 4-6" /></svg>
);
const IconoFicha = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8" /><path d="M8 17h5" /></svg>
);

/** Botones de cada razón social: ver su cuadratura y abrir la ficha del cliente. */
function Acciones({ r, abrirRazon, abrirCliente }) {
  return (
    <span className="acciones-razon">
      <button type="button" className="btn btn-sm btn-outline-primary boton-accion" title="Ver cuadratura" aria-label={`Ver cuadratura de ${r.razonSocial}`}
        disabled={!r.periodo} onClick={(ev) => { ev.stopPropagation(); abrirRazon(r.rut, r.periodo); }}>
        <IconoCuadratura />
      </button>
      <button type="button" className="btn btn-sm btn-outline-info boton-accion" title="Ficha (sucursales, agente y usuarios)" aria-label={`Ficha de ${r.razonSocial}`}
        disabled={!r.clienteId} onClick={(ev) => { ev.stopPropagation(); abrirCliente(r.clienteId); }}>
        <IconoFicha />
      </button>
    </span>
  );
}

/**
 * Clientes del equipo Sisgen (mismo esquema que "Agentes instalados"): buscador por cliente, razón
 * social, RUT o sucursal y, al entrar, las razones sociales con datos como accesos directos. Al buscar
 * o con "Ver todas" se muestra la tabla completa, ordenable por columna.
 */
export default function TablaClientes({ abrirRazon, abrirCliente }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [verTodas, setVerTodas] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [orden, setOrden] = useState(() => leer('razones-orden-v2', { col: 'razon', asc: true }));

  useEffect(() => {
    api('/api/admin/razones').then((d) => { setDatos(d); setError(null); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => setPagina(0), [busqueda, orden, verTodas]);

  const ordenarPor = (col) => {
    const nuevo = { col, asc: orden.col === col ? !orden.asc : !COLUMNAS.find((c) => c.id === col).num };
    setOrden(nuevo);
    guardar('razones-orden-v2', nuevo);
  };

  const razones = datos?.razones ?? [];
  const texto = normalizar(busqueda.trim());
  const rutBuscado = soloRut(busqueda);

  const filas = useMemo(() => {
    const col = COLUMNAS.find((c) => c.id === orden.col) ?? COLUMNAS[0];
    return razones
      .filter((r) => !texto
        || [r.razonSocial, r.cliente, ...r.nombresSucursales].some((c) => normalizar(c).includes(texto))
        || (rutBuscado.length >= 3 && soloRut(r.rut).includes(rutBuscado)))
      .sort((a, b) => {
        const va = col.valor(a), vb = col.valor(b);
        // Texto en orden alfabético español (Ñ después de N, tildes como su letra)
        const x = col.id === 'razon' ? a.razonSocial.localeCompare(b.razonSocial, 'es', { sensitivity: 'base', numeric: true })
          : va < vb ? -1 : va > vb ? 1 : a.razonSocial.localeCompare(b.razonSocial, 'es');
        return orden.asc ? x : -x;
      });
  }, [razones, texto, rutBuscado, orden]);

  // Al entrar: las razones sociales con datos, primero las que tienen más sucursales
  const destacadas = useMemo(() => razones.filter((r) => r.periodo)
    .sort((a, b) => b.sucursales - a.sucursales || a.razonSocial.localeCompare(b.razonSocial, 'es')), [razones]);

  const resumen = {
    total: razones.length,
    conDatos: destacadas.length,
    clientes: new Set(razones.filter((r) => r.clienteId).map((r) => r.clienteId)).size,
    desactualizadas: razones.filter((r) => r.sucursalesDesactualizadas > 0).length,
  };

  const mostrarTabla = verTodas || texto.length > 0;
  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  const visibles = filas.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);

  return (
    <>
      <h1 className="h4 mb-1">Clientes</h1>
      <div className="text-secondary small mb-3">
        Razones sociales de todos los clientes. Abre la cuadratura de cada una o la ficha del cliente con sus sucursales, agente y usuarios.
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {!datos && !error && <div className="text-secondary">Cargando…</div>}

      {datos && (
        <>
          <div className="agentes-filtros mb-3">
            <div className="buscador-agentes">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" />
              </svg>
              <input type="search" className="form-control" placeholder="Buscar por cliente, razón social, RUT o sucursal"
                aria-label="Buscar por cliente, razón social, RUT o sucursal" value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)} />
            </div>
            <div className="resumen-agentes small" aria-label="Resumen de clientes">
              <span><strong>{numero(resumen.clientes)}</strong> clientes</span>
              <span><strong>{numero(resumen.total)}</strong> razones sociales</span>
              <span className="punto exito">{resumen.conDatos} con datos</span>
              {resumen.desactualizadas > 0 && <span className="punto aviso">{resumen.desactualizadas} con lectura atrasada</span>}
            </div>
          </div>

          {!mostrarTabla && (
            <>
              <div className="d-flex justify-content-between align-items-baseline mb-2">
                <h2 className="h6 mb-0">Razones sociales con datos</h2>
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setVerTodas(true)}>
                  Ver todas las razones sociales ({numero(razones.length)}) →
                </button>
              </div>
              <div className="small text-secondary mb-2">Ordenadas por cantidad de sucursales. Haz clic en una para ver su cuadratura.</div>
              {destacadas.length === 0
                ? <div className="alert alert-light border">Aún no hay razones sociales con datos.</div>
                : (
                  <div className="ranking-agentes">
                    {destacadas.slice(0, DESTACADAS).map((r, i) => (
                      <div key={r.rut} role="button" tabIndex={0} className="ranking-item"
                        onClick={() => abrirRazon(r.rut, r.periodo)}
                        onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrirRazon(r.rut, r.periodo); } }}>
                        <span className="ranking-posicion" aria-hidden="true">{i + 1}</span>
                        <span className="ranking-cuerpo">
                          <strong>{r.razonSocial}{r.esDemo && <span className="badge text-bg-info ms-2">Demo</span>}</strong>
                          <small>{r.cliente ?? 'Sin cliente'} · RUT {formatoRut(r.rut)}</small>
                          <small title={r.nombresSucursales.join(', ')}>
                            {r.sucursales} {r.sucursales === 1 ? 'sucursal' : 'sucursales'}{r.nombresSucursales.length > 0 && `: ${r.nombresSucursales.join(', ')}`}
                          </small>
                        </span>
                        <span className="ranking-cifras">
                          <small>Último mes: <strong className="fs-6">{nombrePeriodo(r.periodo)}</strong></small>
                          <small className={r.sucursalesDesactualizadas ? 'text-warning-emphasis' : ''}>Última lectura: {haceCuanto(r.lecturaMasAntigua)}</small>
                          <Acciones r={r} abrirRazon={abrirRazon} abrirCliente={abrirCliente} />
                        </span>
                      </div>
                    ))}
                    {destacadas.length > DESTACADAS && (
                      <button type="button" className="btn btn-link btn-sm text-decoration-none align-self-start" onClick={() => setVerTodas(true)}>
                        y {destacadas.length - DESTACADAS} más con datos…
                      </button>
                    )}
                  </div>
                )}
            </>
          )}

          {mostrarTabla && (
            <>
              <div className="d-flex justify-content-between align-items-baseline mb-2">
                <div className="small text-secondary">
                  {texto
                    ? <>{numero(filas.length)} {filas.length === 1 ? 'razón social encontrada' : 'razones sociales encontradas'}</>
                    : <>Todas las razones sociales ({numero(razones.length)})</>}
                </div>
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => { setBusqueda(''); setVerTodas(false); }}>
                  ← Volver a las razones con datos
                </button>
              </div>
              {filas.length === 0
                ? <div className="alert alert-light border">No hay razones sociales que coincidan con "{busqueda}".</div>
                : (
                  <div className="card tarjeta">
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0 tabla-fichas">
                        <thead>
                          <tr>
                            {COLUMNAS.map((c) => (
                              <th key={c.id} scope="col" className={c.num ? 'text-end' : ''} aria-sort={orden.col === c.id ? (orden.asc ? 'ascending' : 'descending') : 'none'}>
                                <button type="button" className="encabezado-orden" onClick={() => ordenarPor(c.id)}>
                                  {c.titulo}
                                  <span className={`flechas ${orden.col === c.id ? (orden.asc ? 'asc' : 'desc') : ''}`} aria-hidden="true">
                                    <span>▲</span><span>▼</span>
                                  </span>
                                </button>
                              </th>
                            ))}
                            <th aria-label="Acciones" />
                          </tr>
                        </thead>
                        <tbody>
                          {visibles.map((r) => (
                            <tr key={r.rut}>
                              <td>
                                <span className="fw-semibold">{r.razonSocial}</span>
                                {r.esDemo && <span className="badge text-bg-info ms-2">Demo</span>}
                                <div className="small text-secondary">{r.cliente ?? 'Sin cliente'}</div>
                              </td>
                              <td className="text-nowrap">{formatoRut(r.rut)}</td>
                              <td className="text-end" title={r.nombresSucursales.join(', ')}>{r.sucursales}</td>
                              <td className={`small text-nowrap ${r.sucursalesDesactualizadas ? 'text-warning-emphasis' : 'text-secondary'}`}>
                                {haceCuanto(r.lecturaMasAntigua)}
                              </td>
                              <td className="text-end text-nowrap"><Acciones r={r} abrirRazon={abrirRazon} abrirCliente={abrirCliente} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              {paginas > 1 && (
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 small text-secondary mt-2">
                  <span>Mostrando {pagina * POR_PAGINA + 1} a {Math.min((pagina + 1) * POR_PAGINA, filas.length)} de {numero(filas.length)}</span>
                  <div className="btn-group btn-group-sm">
                    <button type="button" className="btn btn-outline-secondary" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
                    <span className="btn btn-outline-secondary disabled">{pagina + 1} de {paginas}</span>
                    <button type="button" className="btn btn-outline-secondary" disabled={pagina >= paginas - 1} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
