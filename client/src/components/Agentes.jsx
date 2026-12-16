import { useEffect, useMemo, useState } from 'react';
import { api, haceCuanto, formatoRut, numero, nombrePeriodo } from '../util.js';
import RankingMovimiento, { calcularRanking } from './RankingMovimiento.jsx';

// Para buscar sin importar mayúsculas, tildes, puntos ni guion del RUT
const normalizar = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const soloRut = (s) => String(s ?? '').toLowerCase().replace(/[^0-9k]/g, '');

const TOP = 5;

/**
 * Agentes instalados en los servidores de los clientes. Al entrar no se listan todos: se muestra el
 * ranking de las razones sociales con más movimiento (acceso directo) y un buscador por cliente,
 * razón social, RUT o sucursal.
 */
export default function Agentes({ abrirCliente }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [verTodos, setVerTodos] = useState(false);

  useEffect(() => {
    const cargar = () => api('/api/admin/agentes').then(setLista).catch((e) => setError(e.message));
    cargar();
    const t = setInterval(cargar, 30000);
    return () => clearInterval(t);
  }, []);

  const borrarLlave = (a) => {
    if (!window.confirm(`¿Borrar esta llave de instalación de ${a.cliente ?? 'este cliente'}? Ningún equipo se ha conectado con ella; `
      + 'si alguien la tiene copiada, dejará de funcionar.')) return;
    api(`/api/admin/agentes/${a.id}`, { metodo: 'PATCH', cuerpo: { activo: false } })
      .then(() => setLista((l) => l.filter((x) => x.id !== a.id)))
      .catch((e) => window.alert(`No se pudo borrar: ${e.message}`));
  };

  const cambiarActivo = (a) => {
    const nombre = `${a.cliente ?? a.razonSocial ?? 'este cliente'}${a.sucursal ? ` · ${a.sucursal}` : ''}`;
    if (a.activo && !window.confirm(`¿Desactivar el agente de ${nombre}${a.equipo ? ` (equipo ${a.equipo})` : ''}?

`
      + 'Ese equipo dejará de enviar datos al portal. Úsalo cuando el cliente cambió de equipo: '
      + 'el agente que instales en el equipo nuevo tomará su lugar. Los documentos de la sucursal se mantienen.')) return;
    api(`/api/admin/agentes/${a.id}`, { metodo: 'PATCH', cuerpo: { activo: !a.activo } })
      .then(() => setLista((l) => l.map((x) => (x.id === a.id ? { ...x, activo: !a.activo } : x))))
      .catch((e) => window.alert(`No se pudo cambiar: ${e.message}`));
  };

  const enLinea = (a) => a.activo && a.ultimoContacto && Date.now() - Date.parse(a.ultimoContacto.replace(' ', 'T') + 'Z') < 5 * 60000;
  // Agente en línea hace más de 2 horas que no ha enviado las ventas del mes en curso: suele ser una
  // carpeta de Sisgen equivocada (un respaldo antiguo) o una tabla F1 del mes que no existe
  const mesActual = new Date().toISOString().slice(0, 7);
  const sinVentasDelMes = (a) => enLinea(a) && a.creadoEn && Date.now() - Date.parse(a.creadoEn.replace(' ', 'T') + 'Z') > 2 * 3600000
    && (!a.ventasMes || a.ventasMes < mesActual);
  const estado = (a) => (!a.activo ? 'desactivado' : !a.ultimoContacto ? 'sinConectar' : enLinea(a) ? 'enLinea' : 'sinConexion');

  // Ranking: razones sociales ordenadas por documentos de su último mes (sumando sus sucursales con agente)
  const ranking = useMemo(() => calcularRanking(lista), [lista]);

  const texto = normalizar(busqueda.trim());
  const rutBuscado = soloRut(busqueda);
  const filtrados = (lista ?? []).filter((a) => {
    if (!texto) return true;
    if ([a.cliente, a.razonSocial, a.sucursal, a.equipo].some((c) => normalizar(c).includes(texto))) return true;
    return rutBuscado.length >= 3 && soloRut(a.rut).includes(rutBuscado);
  });
  const mostrarTabla = verTodos || texto.length > 0;

  const resumen = lista ? {
    total: lista.length,
    enLinea: lista.filter((a) => estado(a) === 'enLinea').length,
    sinConexion: lista.filter((a) => estado(a) === 'sinConexion').length,
    sinConectar: lista.filter((a) => estado(a) === 'sinConectar').length,
  } : null;

  return (
    <>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
        <h1 className="h4 mb-0">Agentes instalados</h1>
        <a className="btn btn-sm btn-primary boton-marca" href="/api/admin/instalador-agente" download>Descargar instalador del agente</a>
      </div>
      <div className="text-secondary small mb-3">
        Servicio de Windows en el servidor de cada cliente: envía las ventas al portal y consulta al SII con el certificado del cliente.
        Para instalar uno nuevo: descarga el instalador y genera la llave en Clientes → ficha del cliente → "Instalar agente en un servidor nuevo".
        Para pasar un agente antiguo al portal nuevo, ejecuta el instalador en su servidor y elige actualizar.
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {!lista && !error && <div className="text-secondary">Cargando…</div>}
      {lista && lista.length === 0 && <div className="alert alert-info">Aún no hay agentes instalados.</div>}
      {lista && lista.length > 0 && (
        <>
          <div className="agentes-filtros mb-3">
            <div className="buscador-agentes">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" />
              </svg>
              <input type="search" className="form-control" placeholder="Buscar por cliente, razón social, RUT o sucursal"
                aria-label="Buscar agente por cliente, razón social, RUT o sucursal" value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)} />
            </div>
            <div className="resumen-agentes small" aria-label="Resumen de agentes">
              <span><strong>{resumen.total}</strong> agentes</span>
              <span className="punto exito">{resumen.enLinea} en línea</span>
              <span className="punto peligro">{resumen.sinConexion} sin conexión</span>
              {resumen.sinConectar > 0 && <span className="punto aviso">{resumen.sinConectar} sin conectar</span>}
            </div>
          </div>

          {!mostrarTabla && (
            <>
              <div className="d-flex justify-content-between align-items-baseline mb-2">
                <h2 className="h6 mb-0">Razones sociales con más movimiento</h2>
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setVerTodos(true)}>
                  Ver todos los agentes ({lista.length}) →
                </button>
              </div>
              <div className="small text-secondary mb-2">Documentos de Sisgen del último mes recibido. Haz clic en una para ver sus agentes.</div>
              <RankingMovimiento ranking={ranking} top={TOP} alElegir={(r) => setBusqueda(formatoRut(r.rut))} />
            </>
          )}

          {mostrarTabla && (
            <>
              <div className="d-flex justify-content-between align-items-baseline mb-2">
                <div className="small text-secondary">
                  {texto ? <>{filtrados.length} {filtrados.length === 1 ? 'agente encontrado' : 'agentes encontrados'}</> : <>Todos los agentes ({lista.length})</>}
                </div>
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => { setBusqueda(''); setVerTodos(false); }}>
                  ← Volver al ranking
                </button>
              </div>
              {filtrados.length === 0
                ? <div className="alert alert-light border">No hay agentes que coincidan con "{busqueda}".</div>
                : (
                  <div className="card tarjeta">
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0">
                        <thead>
                          <tr><th>Cliente / razón social</th><th>Sucursal</th><th>Estado</th><th className="text-end">Movimiento</th><th>Certificado SII</th><th>Historial de XML</th><th>Equipo</th><th></th></tr>
                        </thead>
                        <tbody>
                          {filtrados.map((a) => (
                            <tr key={a.id}>
                              <td>
                                {a.clienteId
                                  ? <button type="button" className="btn btn-link p-0 text-start fw-semibold text-decoration-none" onClick={() => abrirCliente(a.clienteId)}>{a.cliente}</button>
                                  : <span className="fw-semibold">{a.cliente ?? '—'}</span>}
                                <div className="small text-secondary">{a.sinUsar ? 'Llave de instalación' : a.razonSocial ?? '—'}{a.rut && ` · ${formatoRut(a.rut)}`}</div>
                              </td>
                              <td>{a.sucursal ?? '—'}</td>
                              <td>
                                {a.sinUsar ? <span className="badge text-bg-light border" title="Se borra sola si en 7 días nadie instala el agente con ella">Llave sin usar</span>
                                  : !a.activo ? <span className="badge text-bg-secondary">Desactivado</span>
                                  : !a.ultimoContacto ? <span className="badge text-bg-warning">Sin conectar</span>
                                  : enLinea(a) ? <span className="badge text-bg-success">En línea</span>
                                  : <span className="badge text-bg-danger">Sin conexión {haceCuanto(a.ultimoContacto)}</span>}
                                {a.error && <div className="small text-danger" title={a.error}>{a.error.slice(0, 60)}</div>}
                                {sinVentasDelMes(a) && (
                                  <div className="small text-danger fw-semibold"
                                    title={`Último mes de ventas recibido: ${a.ventasMes ?? 'ninguno'}. Probablemente el agente lee una carpeta de Sisgen equivocada (p. ej. un respaldo): revisa "sisgen=" en agente.ini.`}>
                                    No envía ventas del mes actual{a.ventasMes ? ` (último: ${a.ventasMes})` : ''}: revisar carpeta de Sisgen
                                  </div>
                                )}
                              </td>
                              <td className="small text-end text-nowrap">
                                {a.movimiento
                                  ? <><strong>{numero(a.movimiento.documentos)}</strong> docs<div className="text-secondary">{nombrePeriodo(a.movimiento.periodo)}</div></>
                                  : <span className="text-secondary">—</span>}
                              </td>
                              <td className="small">
                                {a.certificado
                                  ? (a.certificado.startsWith('ok') ? <span className="text-success">✓ {a.certificado.slice(4)}</span> : <span className="text-danger">{a.certificado}</span>)
                                  : <span className="text-secondary">—</span>}
                              </td>
                              <td className="small">{a.historial === 'terminado' ? 'Completo' : a.historial ?? '—'}</td>
                              <td className="small text-secondary">{a.equipo ?? '—'}{a.version && <div>v{a.version}</div>}</td>
                              <td className="text-end">
                                {a.sinUsar ? (
                                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => borrarLlave(a)}
                                    title="Nadie ha instalado el agente con esta llave">Borrar</button>
                                ) : (
                                <button type="button" className={`btn btn-sm ${a.activo ? 'btn-outline-secondary' : 'btn-outline-success'}`}
                                  onClick={() => cambiarActivo(a)}
                                  title={a.activo ? 'Desactivar (por ejemplo, si el cliente cambió de equipo)' : 'Volver a activar este agente'}>
                                  {a.activo ? 'Desactivar' : 'Activar'}
                                </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
