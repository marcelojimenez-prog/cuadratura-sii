import { useEffect, useState } from 'react';
import Resumen from './Resumen.jsx';
import Alertas, { esDeDocumento, AvisoSucursalesPendientes, AvisoPlazoIva, AvisoRechazosEnvio } from './Alertas.jsx';
import Documentos from './Documentos.jsx';
import CambiarClave from './CambiarClave.jsx';
import Admin from './Admin.jsx';
import TablaClientes from './TablaClientes.jsx';
import FichaCliente from './FichaCliente.jsx';
import BuscarDocumentos from './BuscarDocumentos.jsx';
import Compras from './Compras.jsx';
import QueRevisar from './QueRevisar.jsx';
import Agentes from './Agentes.jsx';
import SelectorMes from './SelectorMes.jsx';
import Icono from './Iconos.jsx';
import MenuUsuario from './MenuUsuario.jsx';
import InicioAdmin from './InicioAdmin.jsx';
import CederDocumentos from './CederDocumentos.jsx';
import { Bienvenida, Recorrido, PASOS } from './Induccion.jsx';
import Ayuda from './Ayuda.jsx';
import ActualizarSii from './ActualizarSii.jsx';
import { api, formatoRut, SOLICITAR_ACCESO } from '../util.js';
import { MARCA } from '../marca.js';

/**
 * Estructura del portal: menú fijo a la izquierda (en celular, botón ☰) y el contenido a la derecha
 * con una ruta de navegación arriba (Inicio › Cliente › Razón social).
 */
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Plazo del IVA del mes anterior (se declara hasta el día 20): días que faltan y una barra de avance.
 * Pasado el 20, el mes anterior ya está declarado y se muestra el próximo plazo.
 */
function TarjetaPlazoIva({ hoy = new Date() }) {
  const dia = hoy.getDate();
  const mesAnterior = MESES_LARGOS[(hoy.getMonth() + 11) % 12];
  const mesActual = MESES_LARGOS[hoy.getMonth()];
  if (dia > 20) {
    const proximo = MESES_LARGOS[(hoy.getMonth() + 1) % 12];
    return (
      <div className="tarjeta-plazo listo" data-recorrido="plazo">
        <div className="titulo">IVA de {mesAnterior}</div>
        <div className="cifra-plazo">Declarado ✓</div>
        <div className="pie">próximo plazo: 20 de {proximo}</div>
      </div>
    );
  }
  const faltan = 20 - dia;
  return (
    <div className={`tarjeta-plazo ${faltan <= 3 ? 'urgente' : ''}`} data-recorrido="plazo">
      <div className="titulo">Plazo del IVA de {mesAnterior}</div>
      <div className="cifra-plazo">{faltan === 0 ? 'Hoy' : `${faltan} ${faltan === 1 ? 'día' : 'días'}`}</div>
      <div className="pie">{faltan === 0 ? 'vence hoy, 20' : `hasta el 20 de ${mesActual}`}</div>
      <div className="barra-plazo" aria-hidden="true"><div style={{ width: `${Math.round((dia / 20) * 100)}%` }} /></div>
    </div>
  );
}

/**
 * Mes con que se abre una razón social: hasta el día 20 el mes anterior (el que hay que declarar al SII),
 * si tiene ventas; después, el último mes con ventas.
 */
function periodoInicial(emp) {
  if (!emp) return '';
  const hoy = new Date();
  const anterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1).toLocaleDateString('sv-SE').slice(0, 7);
  if (hoy.getDate() <= 20 && emp.periodos.includes(anterior)) return anterior;
  return emp.ultimoPeriodoSisgen || emp.periodos[0] || '';
}

export default function Portal({ usuario, alSalir, alActualizarUsuario }) {
  const esAdmin = usuario.rol === 'admin';
  const [empresas, setEmpresas] = useState(null);
  const [error, setError] = useState(null);
  // Al recargar (F5) se vuelve a la misma pantalla, guardada en el historial del navegador
  const inicial = window.history.state?.portal ?? {};
  const [seccion, setSeccion] = useState(inicial.seccion ?? 'inicio'); // inicio | revisar | buscar | clientes | usuarios | agentes | clave
  const [clienteId, setClienteId] = useState(inicial.clienteId ?? null); // ficha de cliente (equipo Sisgen)
  const [rut, setRut] = useState(inicial.rut ?? '');                     // razón social abierta
  const [periodo, setPeriodo] = useState(inicial.periodo ?? '');
  const [vista, setVista] = useState(inicial.vista ?? 'resumen');        // pestaña dentro de la razón social
  const [sucursal, setSucursal] = useState(inicial.sucursal ?? '');      // '' = todas las sucursales
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [avisoSii, setAvisoSii] = useState(null);             // resultado de "Actualizar con el SII"
  const [filtroInicial, setFiltroInicial] = useState(null);
  const [filtroBuscar, setFiltroBuscar] = useState(null);     // Buscar documento ya filtrado (p. ej. folios de otro mes)
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [pestanaAdmin, setPestanaAdmin] = useState(null);
  const [rutBuscar, setRutBuscar] = useState('');
  const [rutCeder, setRutCeder] = useState(''); // razón social ya elegida en Ceder (la usa el recorrido)
  // Introducción para usuarios nuevos: se abre sola la primera vez (solo clientes); después, desde Ayuda
  const [induccion, setInduccion] = useState(!esAdmin && !usuario.induccionVista ? 'bienvenida' : null); // bienvenida | recorrido
  // Tramo del recorrido (todo, o una pantalla elegida en Ayuda) y a qué pantalla se vuelve al terminar
  const [tramo, setTramo] = useState({ desde: 0, hasta: PASOS.length - 1, volver: 'inicio' });
  const verRecorrido = (desde, hasta, volver) => { setTramo({ desde, hasta, volver }); setInduccion('recorrido'); };
  const terminarInduccion = () => {
    setInduccion(null);
    setMenuAbierto(false);
    if (!usuario.induccionVista) api('/api/auth/induccion-vista', { metodo: 'POST' }).then((r) => alActualizarUsuario(r.usuario)).catch(() => {});
  };

  const cargarEmpresas = () => api('/api/empresas').then((lista) => {
    setEmpresas(lista);
    // Un cliente con una sola razón social entra directo a ella
    if (!esAdmin && lista.length === 1 && !inicial.rut) {
      setRut(lista[0].rut); setPeriodo(periodoInicial(lista[0])); setVista('alertas');
    }
  }).catch((e) => setError(e.message));
  useEffect(() => { cargarEmpresas(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setAvisoSii(null);
    if (!rut || !periodo) return;
    setCargando(true);
    setError(null);
    api(`/api/cuadratura/${encodeURIComponent(rut)}/${periodo}`)
      .then(setDatos).catch((e) => setError(e.message)).finally(() => setCargando(false));
    // Mes en curso: se actualiza solo cada minuto (los documentos llegan en línea desde la sucursal)
    const hoy = new Date();
    const actual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    if (periodo !== actual) return undefined;
    const t = setInterval(() => {
      if (document.hidden) return; // pestaña no visible: no se consulta
      api(`/api/cuadratura/${encodeURIComponent(rut)}/${periodo}`).then(setDatos).catch(() => {});
    }, 60000);
    return () => clearInterval(t);
  }, [rut, periodo]);

  const unaSola = !esAdmin && empresas?.length === 1;
  // Dónde se navegan las razones sociales: equipo Sisgen en "Clientes"; un cliente, en su "Inicio"
  const seccionEmpresas = esAdmin ? 'clientes' : 'inicio';
  const empresa = empresas?.find((e) => e.rut === rut);
  // Vista por sucursal: los datos de la razón social filtrados a una sucursal ('' = todas)
  const nombresSucursal = (a) => (a.sucursal ?? '').split(', ');
  const datosVista = datos && sucursal
    ? {
      ...datos,
      documentos: datos.documentos.filter((d) => d.sucursal === sucursal),
      alertas: datos.alertas.filter((a) => nombresSucursal(a).includes(sucursal)),
    }
    : datos;
  // El número de la pestaña son los documentos con problemas (los que la lista muestra al abrirla); los avisos
  // del total del mes y de rangos de folios siguen en "Todas las alertas" pero no se cuentan
  const nPrincipales = datosVista?.alertas.filter(esDeDocumento).length ?? 0;
  // Mes ya declarado (pasó el día 20 del mes siguiente): para el cliente sus alertas son informativas
  const informativo = !esAdmin && !!datosVista?.declarado;
  const nAlertas = informativo ? 0 : nPrincipales;

  const ir = (s, opciones = {}) => {
    setSeccion(s);
    setMenuAbierto(false);
    setPestanaAdmin(opciones.pestana ?? null);
    if (s === seccionEmpresas && !unaSola) { setRut(''); setDatos(null); setClienteId(opciones.clienteId ?? null); }
    if (s === 'inicio' && unaSola) setVista('alertas'); // cliente con una razón social: su inicio son sus alertas
    if (s === 'clientes' || s === 'usuarios') cargarEmpresas();
  };
  const abrir = (nuevoRut, nuevoPeriodo, nuevaVista = 'resumen') => {
    const emp = empresas.find((x) => x.rut === nuevoRut);
    setSeccion(seccionEmpresas);
    setDatos(null);
    setVista(nuevaVista);
    if (nuevoRut !== rut) setSucursal('');
    setRut(nuevoRut);
    setPeriodo(nuevoPeriodo && emp?.periodos.includes(nuevoPeriodo) ? nuevoPeriodo : periodoInicial(emp));
  };
  // El recorrido de la introducción abre cada pantalla: 'menu' (el menú de la izquierda, en celular escondido),
  // una sección ('inicio', 'revisar', 'ceder') o 'razon:<pestaña>' (la razón social abierta, o la primera con ventas)
  const navegarRecorrido = (destino) => {
    if (destino === 'menu') { setMenuAbierto(true); return; }
    const emp = empresas?.find((e) => e.periodos?.length && e.ultimoPeriodoSisgen) ?? empresas?.find((e) => e.periodos?.length);
    // 'ceder:tabla' = Ceder documentos con una razón social ya elegida (para mostrar sus facturas)
    if (destino.startsWith('ceder')) { setRutCeder(destino === 'ceder:tabla' ? emp?.rut ?? '' : ''); ir('ceder'); return; }
    if (!destino.startsWith('razon:')) { ir(destino); return; }
    setMenuAbierto(false);
    const v = destino.slice(6);
    if (seccion === seccionEmpresas && rut) { setVista(v); return; }
    if (emp) abrir(emp.rut, null, v);
  };
  const irAAdmin = (pestana) => ir('usuarios', { pestana });
  const irADocumentos = (filtro) => { setFiltroInicial({ ...filtro, _t: Date.now() }); setVista('documentos'); };
  const irABuscar = (filtro) => { setFiltroBuscar({ ...filtro, _t: Date.now() }); setVista('buscar'); };

  // ---------- Historial: el botón Atrás del navegador (y "← Volver") vuelve a la pantalla anterior ----------
  // Cada pantalla del portal queda como una entrada del historial del navegador.
  const pantalla = { seccion, clienteId, rut, periodo, vista, sucursal };
  const [profundidad, setProfundidad] = useState(window.history.state?.nivel ?? 0);
  useEffect(() => {
    // Al volver con Atrás, el historial ya está en esta pantalla: no se agrega una entrada nueva
    const actual = window.history.state?.portal;
    if (actual && JSON.stringify(actual) === JSON.stringify(pantalla)) return;
    const nivel = (window.history.state?.nivel ?? -1) + 1;
    const estado = { portal: pantalla, nivel };
    if (!actual) window.history.replaceState({ ...estado, nivel: 0 }, '');
    else window.history.pushState(estado, '');
    setProfundidad(actual ? nivel : 0);
  }, [seccion, clienteId, rut, periodo, vista, sucursal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const alVolver = (ev) => {
      const p = ev.state?.portal;
      if (!p) return;
      setSeccion(p.seccion); setClienteId(p.clienteId); setVista(p.vista); setPeriodo(p.periodo); setSucursal(p.sucursal ?? '');
      if (p.rut !== rut) setDatos(null);
      setRut(p.rut);
      setProfundidad(ev.state.nivel ?? 0);
      setMenuAbierto(false);
    };
    window.addEventListener('popstate', alVolver);
    return () => window.removeEventListener('popstate', alVolver);
  }, [rut]);
  const volver = () => window.history.back();

  // ---------- Menú ----------
  const opciones = [
    ['inicio', 'Inicio'],
    ...(esAdmin ? [] : [['revisar', 'Qué revisar']]), // el equipo Sisgen lo tiene en su menú de cuenta
    ['buscar', 'Buscar documento'],
    ['ceder', 'Ceder documentos'],
    ['ayuda', 'Ayuda'],
  ];
  // Menú de la cuenta (al fondo del menú de la izquierda, en el nombre del usuario). Los clientes solo tienen Salir
  const opcionesCuenta = esAdmin
    ? [['revisar', 'Qué revisar'], ['clientes', 'Clientes'], ['usuarios', 'Usuarios y accesos'], ['agentes', 'Agentes instalados'], ['clave', 'Cambiar contraseña']]
    : [];
  const BotonMenu = ([id, texto, icono = id]) => (
    <button key={id} type="button" data-recorrido={id} className={`menu-item ${seccion === id ? 'activo' : ''}`} aria-current={seccion === id ? 'page' : undefined}
      onClick={() => ir(id)}>
      <Icono nombre={icono} />{texto}
    </button>
  );

  // ---------- Ruta de navegación ----------

  const migas = [];
  if (seccion === seccionEmpresas) {
    migas.push([esAdmin ? 'Clientes' : 'Inicio', unaSola ? null : () => ir(seccionEmpresas)]);
    // Cada razón social va por su cuenta: el cliente (grupo) solo aparece al estar en su ficha
    if (esAdmin && clienteId && !rut) {
      migas.push([`Ficha · ${empresas?.find((e) => e.clienteId === clienteId)?.razonSocial ?? 'cliente'}`, null]);
    }
    if (rut && empresa) migas.push([empresa.razonSocial, null]);
  } else {
    const nombres = Object.fromEntries([['revisar', 'Qué revisar'], ...opciones, ...opcionesCuenta]);
    if (seccion === 'inicio') migas.push(['Inicio', null]);
    else migas.push(['Inicio', () => ir('inicio')], [nombres[seccion], null]);
  }

  // ---------- Contenido ----------
  let contenido;
  if (seccion === 'ayuda') {
    contenido = <Ayuda verBienvenida={() => setInduccion('bienvenida')} verRecorrido={(desde, hasta) => verRecorrido(desde, hasta, 'ayuda')} />;
  } else if (seccion === 'clave') {
    contenido = <CambiarClave usuario={usuario} alCancelar={() => ir('inicio')} alCambiar={(u) => { alActualizarUsuario(u); ir('inicio'); }} />;
  } else if (seccion === 'inicio' && esAdmin) {
    // Inicio del equipo Sisgen: saludo, indicadores y accesos directos; abajo, la descarga del agente
    contenido = (
      <>
        <InicioAdmin usuario={usuario} ir={ir} abrir={(r, p, v) => empresas && abrir(r, p, v)} />
        <div className="card tarjeta mt-4" style={{ maxWidth: '36rem' }}>
          <div className="card-body d-flex flex-wrap align-items-center justify-content-between gap-3">
            <div>
              <div className="fw-semibold">Agente Sisgen</div>
              <div className="small text-secondary">Instálalo en el servidor de la sucursal. Si ya tiene uno, ejecútalo y elige actualizar.</div>
            </div>
            <a className="btn btn-primary boton-marca" href="/api/admin/instalador-agente" download>Descargar agente</a>
          </div>
        </div>
      </>
    );
  } else if (seccion === 'usuarios' && esAdmin) {
    contenido = <Admin key={`u-${pestanaAdmin}`} usuarioActual={usuario} titulo="Usuarios y accesos" pestanas={[...(SOLICITAR_ACCESO ? ['solicitudes'] : []), 'usuarios', 'clientes', 'empresas', 'ingresos']} pestanaInicial={pestanaAdmin ?? 'usuarios'} />;
  } else if (seccion === 'agentes' && esAdmin) {
    contenido = <Agentes abrirCliente={(cid) => ir('clientes', { clienteId: cid })} />;
  } else if (!empresas) {
    contenido = error ? <div className="alert alert-danger">{error}</div> : <div className="text-secondary">Cargando…</div>;
  } else if (empresas.length === 0 && seccion !== 'revisar') {
    contenido = <div className="alert alert-info">{esAdmin ? 'Aún no hay razones sociales en el portal.' : 'Tu usuario aún no tiene razones sociales asignadas. Contacta a Sisgen.'}</div>;
  } else if (seccion === 'revisar') {
    contenido = <QueRevisar usuario={usuario} abrir={(r, p) => abrir(r, p, 'alertas')} />;
  } else if (seccion === 'ceder') {
    contenido = <CederDocumentos key={rutCeder} empresas={empresas} rutInicial={rutCeder} />;
  } else if (seccion === 'buscar') {
    const rb = rutBuscar || (empresas.length === 1 ? empresas[0].rut : '');
    contenido = (
      <>
        <h1 className="h4 mb-3">Buscar documento</h1>
        {empresas.length > 1 && (
          <div className="mb-3" style={{ maxWidth: '32rem' }}>
            <label className="form-label small mb-1" htmlFor="buscar-rut">Razón social</label>
            <select id="buscar-rut" className="form-select" value={rb} onChange={(e) => setRutBuscar(e.target.value)}>
              <option value="">Elige la razón social…</option>
              {empresas.map((e) => <option key={e.rut} value={e.rut}>{e.razonSocial} · {formatoRut(e.rut)}</option>)}
            </select>
          </div>
        )}
        {rb ? <BuscarDocumentos key={rb} rut={rb} sucursales={empresas.find((e) => e.rut === rb)?.sucursales} /> : <div className="text-secondary">Elige una razón social para buscar sus documentos.</div>}
      </>
    );
  } else if (!rut) {
    contenido = esAdmin
      ? (clienteId
        ? <FichaCliente clienteId={clienteId} abrir={abrir} volver={() => setClienteId(null)} irAAdmin={irAAdmin} />
        : <TablaClientes abrirRazon={(r, p) => abrir(r, p)} abrirCliente={setClienteId} />)
      : <QueRevisar usuario={usuario} titulo="Inicio" conVentas abrir={(r, p, v = 'alertas') => abrir(r, p, v)} />;
  } else {
    contenido = (
      <>
        {empresa?.esDemo && (
          <div className="alert alert-info py-2"><strong>Datos de ejemplo.</strong> Esta empresa es ficticia y sirve para ver el funcionamiento del portal.</div>
        )}
        <div className="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-2">
          <div>
            <h1 className="h4 mb-0">{empresa?.razonSocial}</h1>
            <div className="text-secondary small">
              RUT {formatoRut(empresa?.rut)} · {empresa?.sucursales.length} {empresa?.sucursales.length === 1 ? 'sucursal' : 'sucursales'}
            </div>
          </div>
          <div className="d-flex gap-2 flex-wrap" data-recorrido="mes">
            {empresa?.sucursales.length > 1 && vista !== 'buscar' && (
              <select className="form-select form-select-sm w-auto selector-sucursal" aria-label="Sucursal" value={sucursal}
                onChange={(e) => setSucursal(e.target.value)}>
                <option value="">Todas las sucursales</option>
                {empresa.sucursales.map((s) => <option key={s.id} value={s.nombre}>{s.nombre}</option>)}
              </select>
            )}
            {vista !== 'buscar' && <SelectorMes valor={periodo} periodos={empresa?.periodos} alCambiar={setPeriodo} />}
            {vista !== 'buscar' && vista !== 'compras' && periodo && !empresa?.esDemo && (
              <ActualizarSii key={`${rut}-${periodo}`} rut={rut} periodo={periodo} alAvisar={setAvisoSii}
                alTerminar={() => api(`/api/cuadratura/${encodeURIComponent(rut)}/${periodo}`).then(setDatos)} />
            )}
          </div>
        </div>
        <div className="pestanas-empresa mb-3" role="tablist" data-recorrido="pestanas">
          {[
            ['resumen', 'Resumen'],
            ['alertas', <>Qué revisar{nAlertas > 0 && <span className="contador-pestana">{nAlertas}</span>}</>],
            ['documentos', 'Detalle'],
            esAdmin && ['compras', 'Compras'], // las compras, solo para el equipo Sisgen
            ['buscar', 'Buscar documento'],
          ].filter(Boolean).map(([id, txt]) => (
            <button key={id} type="button" role="tab" aria-selected={vista === id} className={`pestana ${vista === id ? 'activa' : ''}`}
              onClick={() => setVista(id)}>{txt}</button>
          ))}
        </div>
        {avisoSii && vista !== 'buscar' && vista !== 'compras' && (
          <div className={`alert alert-${avisoSii.tipo} py-2 d-flex justify-content-between align-items-start gap-2`} role="status">
            <span>{avisoSii.texto}</span>
            <button type="button" className="btn-close" aria-label="Cerrar aviso" onClick={() => setAvisoSii(null)} />
          </div>
        )}
        {error && <div className="alert alert-danger">{error}</div>}
        {cargando && !datos && vista !== 'buscar' && <div className="text-secondary">Cargando…</div>}
        {vista === 'buscar' && <BuscarDocumentos key={`${rut}-${filtroBuscar?._t ?? ''}`} rut={rut} sucursales={empresa?.sucursales} filtroInicial={filtroBuscar} />}
        {vista === 'compras' && esAdmin && periodo && <Compras rut={rut} periodo={periodo} sucursal={sucursal} />}
        {datos && vista !== 'buscar' && vista !== 'compras' && (
          <div style={{ opacity: cargando ? 0.5 : 1 }}>
            {sucursal && <div className="small text-secondary mb-2">Mostrando solo la sucursal <strong>{sucursal}</strong>.</div>}
            {(vista === 'resumen' || vista === 'alertas') && <AvisoRechazosEnvio datos={datosVista} />}
            {(vista === 'resumen' || vista === 'alertas') && <AvisoSucursalesPendientes lista={datosVista.sucursalesPendientes} sucursal={sucursal} noConectadas={datosVista.ventasNoConectadas} />}
            {(vista === 'resumen' || vista === 'alertas') && <AvisoPlazoIva datos={datosVista} hayPendientes={nPrincipales > 0} informativo={informativo} />}
            {vista === 'resumen' && <Resumen datos={datosVista} informativo={informativo} irAAlertas={() => setVista('alertas')} irADocumentos={irADocumentos} />}
            {vista === 'alertas' && <Alertas alertas={datosVista.alertas} informativo={informativo} irADocumentos={irADocumentos} irABuscar={irABuscar} rut={datosVista.rut} />}
            {vista === 'documentos' && <Documentos key={sucursal} datos={datosVista} filtroInicial={filtroInicial} />}
          </div>
        )}
      </>
    );
  }

  const cuenta = (
    <MenuUsuario usuario={usuario} subtitulo={esAdmin ? 'Equipo Sisgen' : usuario.cliente} opciones={opcionesCuenta}
      activa={seccion} alElegir={(id) => ir(id)} alSalir={alSalir} />
  );

  return (
    <div className="disposicion">
      {/* Barra superior solo en celular */}
      <header className="barra-movil">
        <button type="button" className="btn btn-link p-1 text-body" aria-label="Abrir menú" aria-expanded={menuAbierto} onClick={() => setMenuAbierto(!menuAbierto)}>
          <Icono nombre="menu" />
        </button>
        <img src={MARCA.logo} alt={MARCA.portal} className="logo-movil" />
      </header>

      <aside className={`menu-lateral ${menuAbierto ? 'abierto' : ''}`} aria-label="Menú principal">
        <button type="button" className="marca-menu btn btn-link p-0 text-decoration-none text-start" onClick={() => ir('inicio')}>
          <img src={MARCA.logo} alt="" className="logo-menu" />
          <span className="texto-marca">{MARCA.portal}<small>{MARCA.modulo}</small></span>
        </button>
        <nav className="menu-grupo" data-recorrido="menu">{opciones.map(BotonMenu)}</nav>
        <TarjetaPlazoIva />
        <a className="tarjeta-sii" data-recorrido="sii" href="https://www.sii.cl" target="_blank" rel="noopener noreferrer" title="Abrir el sitio del SII en una pestaña nueva">
          <img src="/logo-sii.jpg" alt="SII · Servicio de Impuestos Internos" />
          <span>Ir al sitio del SII ↗</span>
        </a>
        {/* Al fondo: la cuenta (el menú se abre hacia arriba). El cliente solo tiene Salir: su contraseña la cambia el equipo Sisgen */}
        <div className="menu-pie" data-recorrido="cuenta">{cuenta}</div>
      </aside>
      {menuAbierto && <div className="velo-menu" onClick={() => setMenuAbierto(false)} aria-hidden="true" />}

      <main className="contenido">
        {profundidad > 0 && (
          <button type="button" className="boton-volver mb-1" onClick={volver}>← Volver</button>
        )}
        <nav aria-label="Ruta" className="migas">
          {migas.map(([txt, fn], i) => (
            <span key={i}>
              {i > 0 && <span className="separador" aria-hidden="true">›</span>}
              {fn && i < migas.length - 1
                ? <button type="button" className="btn btn-link p-0 align-baseline" onClick={fn}>{txt}</button>
                : <span className={i === migas.length - 1 ? 'actual' : ''}>{txt}</span>}
            </span>
          ))}
        </nav>
        {contenido}
      </main>
      {induccion === 'bienvenida' && (
        <Bienvenida nombre={usuario.nombre} alTerminar={(conRecorrido) => {
          if (!conRecorrido) return terminarInduccion();
          verRecorrido(0, PASOS.length - 1, seccion === 'ayuda' ? 'ayuda' : 'inicio');
        }} />
      )}
      {induccion === 'recorrido' && (
        <Recorrido key={`${tramo.desde}-${tramo.hasta}`} navegar={navegarRecorrido} desde={tramo.desde} hasta={tramo.hasta}
          alTerminar={() => { terminarInduccion(); setRutCeder(''); ir(tramo.volver); }} />
      )}
    </div>
  );
}
