import { useEffect, useState } from 'react';
import { api, numero, pesos, nombrePeriodo, haceCuanto } from '../util.js';
import RankingMovimiento, { calcularRanking } from './RankingMovimiento.jsx';

// Íconos de los indicadores (trazo, heredan el color)
const ICONOS = {
  aviso: <><path d="M3 10v4a1 1 0 001 1h2l5 4V5L6 9H4a1 1 0 00-1 1z" /><path d="M15 9a4 4 0 010 6" /><path d="M18 6a8 8 0 010 12" /></>,
  clientes: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><circle cx="17.5" cy="9" r="2.5" /><path d="M16.5 14.6c2.4.2 4.3 1.9 5 4.9" /></>,
  documentos: <><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" /><path d="M14 3v5h5" /><path d="M9 13l2 2 4-4" /></>,
  alerta: <><path d="M12 3l9 16H3z" /><path d="M12 10v4" /><path d="M12 17h.01" /></>,
  agentes: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8" /><path d="M12 16v4" /><path d="M7 9l2 2 4-4" /></>,
  flecha: <path d="M9 6l6 6-6 6" />,
};
const Svg = ({ nombre, tam = 24 }) => (
  <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONOS[nombre]}
  </svg>
);

const enLinea = (a) => a.activo && a.ultimoContacto && Date.now() - Date.parse(a.ultimoContacto.replace(' ', 'T') + 'Z') < 5 * 60000;

/** Tarjeta de indicador: ícono, cifra principal, etiqueta y detalle. Toda la tarjeta lleva a su pantalla. */
function Kpi({ tono, icono, valor, etiqueta, detalle, alElegir, accion }) {
  return (
    <button type="button" className={`kpi-inicio tono-${tono}`} onClick={alElegir}>
      <span className="kpi-icono"><Svg nombre={icono} tam={26} /></span>
      <span className="kpi-texto">
        <span className="kpi-valor">{valor}</span>
        <span className="kpi-etiqueta">{etiqueta}</span>
        {detalle && <span className="kpi-detalle">{detalle}</span>}
      </span>
      <span className="kpi-accion">{accion} <Svg nombre="flecha" tam={14} /></span>
    </button>
  );
}

/**
 * Inicio del equipo Sisgen: saludo, indicadores del último mes con datos y accesos directos a lo que
 * requiere atención (razones sociales con alertas urgentes y agentes sin conexión).
 */
export default function InicioAdmin({ usuario, ir, abrir }) {
  const [inicio, setInicio] = useState(null);
  const [agentes, setAgentes] = useState(null);
  const [clientes, setClientes] = useState(null);
  const [error, setError] = useState(null);
  const [logoSii, setLogoSii] = useState(true);

  useEffect(() => {
    api('/api/inicio').then(setInicio).catch((e) => setError(e.message));
    api('/api/admin/datos').then((d) => setClientes(d.clientes)).catch(() => setClientes([]));
    const cargarAgentes = () => api('/api/admin/agentes').then(setAgentes).catch(() => {});
    cargarAgentes();
    const t = setInterval(() => { if (!document.hidden) cargarAgentes(); }, 60000);
    return () => clearInterval(t);
  }, []);

  // Solo razones sociales reales con datos (la empresa de ejemplo no suma)
  const razones = (inicio?.empresas ?? []).filter((e) => !e.sinDatos && !e.esDemo);
  const suma = (k) => razones.reduce((s, e) => s + (e[k] ?? 0), 0);
  const documentos = suma('documentos');
  const verificados = suma('ok');
  const pctVerificado = documentos ? (verificados / documentos) * 100 : 0;
  const urgentes = suma('urgentes');
  const alertas = suma('alertas');
  const conUrgentes = razones.filter((e) => e.urgentes > 0);
  const periodo = razones.map((e) => e.periodo).sort().pop();
  const ultimaSii = razones.map((e) => e.siiConsultadoEn).filter(Boolean).sort().pop();
  const clientesActivos = (clientes ?? []).filter((c) => c.activo && c.nombre !== 'Demo Comercial' && c.empresas > 0).length;
  const sucursales = suma('sucursales');

  const listaAgentes = agentes ?? [];
  const agentesEnLinea = listaAgentes.filter(enLinea).length;
  const sinConexion = listaAgentes.filter((a) => a.activo && a.ultimoContacto && !enLinea(a))
    .sort((x, y) => x.ultimoContacto.localeCompare(y.ultimoContacto));

  const ranking = calcularRanking(agentes);

  const nombre = usuario.nombre.split(' ')[0];
  const nombreBonito = nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase();
  const cargando = !inicio && !error;

  return (
    <div className="inicio-admin">
      <section className="bienvenida">
        <div className="bienvenida-saludo">
          <span className="bienvenida-icono"><Svg nombre="aviso" tam={34} /></span>
          <h1>Hola, {nombreBonito}</h1>
        </div>
        <div className="bienvenida-panel">
          <div className="bienvenida-panel-texto">
            <span className="bienvenida-etiqueta">Portal Sisgen</span>
            <strong className="bienvenida-titulo">CUADRATURA SII</strong>
            <span className="bienvenida-nota">
              {periodo ? <>Último mes con datos: <strong>{nombrePeriodo(periodo)}</strong></> : 'Sin meses con datos todavía'}
              {ultimaSii && <><br />Última consulta al SII: {haceCuanto(ultimaSii)}</>}
            </span>
          </div>
          {/* Logo oficial del SII (descargado de sii.cl): client/public/logo-sii.jpg. Si no está, no se muestra */}
          {logoSii && (
            <span className="bienvenida-logo-sii">
              <img src="/logo-sii.jpg" alt="SII · Servicio de Impuestos Internos" onError={() => setLogoSii(false)} />
            </span>
          )}
        </div>
      </section>

      {error && <div className="alert alert-danger">{error}</div>}

      <section className="kpis-inicio" aria-label="Indicadores" aria-busy={cargando}>
        <Kpi tono="azul" icono="clientes" alElegir={() => ir('clientes')} accion="Ver clientes"
          valor={clientes ? numero(clientesActivos) : '…'} etiqueta="Clientes activos"
          detalle={inicio ? `${razones.length} razones sociales · ${sucursales} sucursales` : null} />
        <Kpi tono="verde" icono="documentos" alElegir={() => ir('revisar')} accion="Ver detalle"
          valor={inicio ? `${pctVerificado.toLocaleString('es-CL', { maximumFractionDigits: 1 })}%` : '…'}
          etiqueta="Documentos verificados en el SII"
          detalle={inicio ? `${numero(verificados)} de ${numero(documentos)} · ${pesos(suma('montoTotal'))}` : null} />
        <Kpi tono="rojo" icono="alerta" alElegir={() => ir('revisar')} accion="Qué revisar"
          valor={inicio ? numero(urgentes) : '…'} etiqueta="Alertas urgentes"
          detalle={inicio ? `${numero(alertas)} por revisar en ${conUrgentes.length} ${conUrgentes.length === 1 ? 'razón social' : 'razones sociales'}` : null} />
        <Kpi tono="violeta" icono="agentes" alElegir={() => ir('agentes')} accion="Ver agentes"
          valor={agentes ? <>{agentesEnLinea}<small> / {listaAgentes.length}</small></> : '…'} etiqueta="Agentes en línea"
          detalle={agentes ? `${sinConexion.length} sin conexión` : null} />
      </section>

      <section className="paneles-inicio">
        <div className="panel-inicio">
          <div className="panel-inicio-encabezado">
            <h2>Razones sociales con más movimiento</h2>
            <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => ir('agentes')}>Ver agentes →</button>
          </div>
          <div className="small text-secondary mb-2">Documentos de Sisgen del último mes recibido. Haz clic en una para abrirla.</div>
          {!agentes && <div className="text-secondary small">Cargando…</div>}
          {agentes && <RankingMovimiento ranking={ranking} alElegir={(r) => abrir(r.rut, r.periodo)} />}
        </div>
        <div className="panel-inicio">
          <div className="panel-inicio-encabezado">
            <h2>Agentes sin conexión</h2>
            <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => ir('agentes')}>Ver agentes →</button>
          </div>
          {!agentes && <div className="text-secondary small">Cargando…</div>}
          {agentes && sinConexion.length === 0 && <div className="panel-vacio">Todos los agentes están en línea.</div>}
          {sinConexion.slice(0, 5).map((a) => (
            <button key={a.id} type="button" className="fila-inicio" onClick={() => ir('agentes')}>
              <span className="fila-texto">
                <strong>{a.sucursal ?? 'Sin sucursal'}</strong>
                <small>{a.razonSocial ?? a.cliente ?? '—'}{a.equipo ? ` · ${a.equipo}` : ''}</small>
              </span>
              <span className="fila-insignias"><span className="badge text-bg-danger">hace {haceCuanto(a.ultimoContacto).replace(/^hace /, '')}</span></span>
            </button>
          ))}
          {sinConexion.length > 5 && <div className="small text-secondary mt-2">y {sinConexion.length - 5} más…</div>}
        </div>
      </section>
    </div>
  );
}
