import { useEffect, useState } from 'react';
import { api, nombrePeriodo, formatoRut, pesos, numero } from '../util.js';
import SelectorMes from './SelectorMes.jsx';
import GraficoVentas from './GraficoVentas.jsx';
import Icono from './Iconos.jsx';

/** Sin mes elegido: el mes de todas las razones sociales si es el mismo (p. ej. el que hay que declarar). */
function textoMesInicial(empresas) {
  const meses = [...new Set((empresas ?? []).map((e) => e.periodo).filter(Boolean))];
  if (meses.length !== 1) return 'Último mes con datos de cada razón social';
  const hoy = new Date().toLocaleDateString('sv-SE');
  const e = empresas.find((x) => x.periodo === meses[0]);
  return nombrePeriodo(meses[0]) + (e?.plazoIva && hoy.slice(0, 7) > meses[0] && !e.declarado ? ` · se declara hasta el ${e.plazoIva.slice(8, 10)}-${e.plazoIva.slice(5, 7)}` : '');
}

/** Todas las razones sociales con algo por revisar en el mes, de lo más urgente a lo menos. */
export default function QueRevisar({ usuario, abrir, titulo = 'Qué revisar', conVentas = false }) {
  const [periodo, setPeriodo] = useState('');
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    setCargando(true);
    api(`/api/inicio${periodo ? `?periodo=${periodo}` : ''}`)
      .then((d) => { setDatos(d); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false));
  }, [periodo]);

  const esAdmin = usuario.rol === 'admin';
  const conAlgo = (datos?.empresas ?? [])
    .filter((e) => !e.sinDatos && ((e.porRevisar > 0 && (esAdmin || !e.declarado)) || !e.siiConsultadoEn))
    .sort((a, b) => b.porRevisar - a.porRevisar);

  return (
    <>
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-3">
        <div>
          <h1 className="h4 mb-0">{titulo}</h1>
          <div className="text-secondary small">{periodo ? nombrePeriodo(periodo) : textoMesInicial(datos?.empresas)}</div>
        </div>
        <div data-recorrido="mes-inicio"><SelectorMes valor={periodo} periodos={datos?.periodos} alCambiar={setPeriodo} permitirUltimo /></div>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {cargando && !datos && <div className="text-secondary">Cargando…</div>}
      {conVentas && datos && <div style={{ opacity: cargando ? 0.6 : 1 }}><GraficoVentas razones={datos.ventas} /></div>}
      {conVentas && datos && <TarjetasRazones datos={datos} abrir={abrir} atenuado={cargando} />}
      {!conVentas && datos && conAlgo.length === 0 && (
        <div className="alert alert-success" data-recorrido="revisar-lista">Todo cuadra: no hay nada pendiente por revisar{periodo ? ` en ${nombrePeriodo(periodo).toLowerCase()}` : ''}.</div>
      )}
      {!conVentas && datos && conAlgo.length > 0 && (
        <div className="card tarjeta" style={{ opacity: cargando ? 0.6 : 1 }} data-recorrido="revisar-lista">
          <ul className="list-group list-group-flush">
            {conAlgo.map((e) => (
              <li key={e.rut} className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2 py-3">
                <div>
                  <div className="fw-semibold">{e.razonSocial}</div>
                  <div className="small text-secondary">
                    {esAdmin && e.cliente ? `${e.cliente} · ` : ''}RUT {formatoRut(e.rut)} · {nombrePeriodo(e.periodo)}
                  </div>
                </div>
                <div className="d-flex align-items-center gap-2">
                  {!e.siiConsultadoEn && !e.esDemo
                    ? (e.siiError
                      ? <span className="badge text-bg-warning" title={e.siiError.mensaje}>No se pudo consultar al SII</span>
                      : <span className="badge text-bg-secondary">Aún sin consultar al SII</span>)
                    : <>
                      {e.porRevisar > 0 && <span className="badge text-bg-danger">{numero(e.porRevisar)} por revisar</span>}
                    </>}
                  <button type="button" className="btn btn-sm btn-primary boton-marca" onClick={() => abrir(e.rut, e.periodo)}>Ver</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Lo vendido por una razón social en un mes, según el gráfico de ventas (null si no hay dato). */
function ventaDelMes(datos, rut, periodo) {
  return datos.ventas?.find((v) => v.rut === rut)?.meses.find((m) => m.periodo === periodo)?.monto ?? null;
}

/** Inicio del cliente: una tarjeta por razón social con lo vendido en el mes, si cuadra y accesos directos. */
function TarjetasRazones({ datos, abrir, atenuado }) {
  const lista = datos.empresas
    .map((e) => ({ ...e, venta: e.periodo ? ventaDelMes(datos, e.rut, e.periodo) : null }))
    .sort((a, b) => (b.venta ?? -1) - (a.venta ?? -1));
  if (!lista.length) return null;
  return (
    <div className="row g-3 tarjetas-razones" style={{ opacity: atenuado ? 0.6 : 1 }}>
      {lista.map((e, i) => {
        const mes = e.periodo ? nombrePeriodo(e.periodo).split(' ')[0].toLowerCase() : '';
        let estado;
        if (e.sinDatos) estado = <span className="text-secondary">Sin ventas{mes ? ` en ${mes}` : ''}</span>;
        else if (!e.siiConsultadoEn && !e.esDemo) {
          estado = e.siiError
            ? <span className="text-warning-emphasis" title={e.siiError.mensaje}><Icono nombre="aviso" />No se pudo consultar al SII</span>
            : <span className="text-secondary"><Icono nombre="reloj" />Aún sin consultar al SII</span>;
        } else if (e.porRevisar > 0 && e.declarado) {
          estado = <span className="text-secondary"><Icono nombre="ok" />Mes declarado · {numero(e.porRevisar)} {e.porRevisar === 1 ? 'aviso informativo' : 'avisos informativos'}</span>;
        } else if (e.porRevisar > 0) {
          estado = (
            <button type="button" className="btn btn-link p-0 text-danger text-decoration-none estado-razon" onClick={() => abrir(e.rut, e.periodo, 'alertas')}>
              <Icono nombre="aviso" />{numero(e.porRevisar)} {e.porRevisar === 1 ? 'pendiente' : 'pendientes'} por revisar
            </button>
          );
          if (e.plazoIva && new Date().toLocaleDateString('sv-SE').slice(0, 7) > e.periodo) estado = (
            <>{estado}<div className="text-secondary">Corrige antes del {e.plazoIva.slice(8, 10)}-{e.plazoIva.slice(5, 7)} (plazo del IVA)</div></>
          );
        } else if (e.sinVerificar > 0 && e.periodo < new Date().toLocaleDateString('sv-SE').slice(0, 7)) {
          // Mes cerrado con documentos que el SII aún no confirma: no se puede decir que todo cuadra
          estado = <span className="text-warning-emphasis"><Icono nombre="reloj" />{numero(e.sinVerificar)} {e.sinVerificar === 1 ? 'documento' : 'documentos'} sin verificar en el SII</span>;
        } else estado = <span className="text-success"><Icono nombre="ok" />Todo cuadra con el SII</span>;
        return (
          <div key={e.rut} className="col-12 col-md-6 col-xl-4">
            <div className="card tarjeta h-100" data-recorrido={i === 0 ? 'tarjeta' : undefined}>
              <div className="card-body d-flex flex-column">
                <div className="fw-semibold">{e.razonSocial}</div>
                <div className="small text-secondary mb-3">RUT {formatoRut(e.rut)} · {e.sucursales} {e.sucursales === 1 ? 'sucursal' : 'sucursales'}</div>
                {!e.sinDatos && (
                  <>
                    <div className="fs-4 fw-semibold cifra">{e.venta != null ? pesos(e.venta) : '—'}</div>
                    <div className="small text-secondary mb-3">vendido en {mes}</div>
                  </>
                )}
                <div className="small mb-3">{estado}</div>
                <div className="d-flex flex-wrap gap-2 mt-auto">
                  <button type="button" className="btn btn-sm btn-outline-secondary" disabled={e.sinDatos} onClick={() => abrir(e.rut, e.periodo, 'resumen')}>Resumen</button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" disabled={e.sinDatos} onClick={() => abrir(e.rut, e.periodo, 'documentos')}>Documentos</button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrir(e.rut, e.periodo, 'buscar')} aria-label="Buscar documento" title="Buscar documento">
                    <Icono nombre="buscar" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
