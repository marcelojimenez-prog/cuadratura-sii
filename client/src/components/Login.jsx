import { useState } from 'react';
import { api, SOLICITAR_ACCESO } from '../util.js';
import { MARCA } from '../marca.js';

export default function Login({ alIngresar, mensaje }) {
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [solicitar, setSolicitar] = useState(false); // formulario "Solicita acceso"

  const enviar = async (e) => {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      const r = await api('/api/auth/login', { metodo: 'POST', cuerpo: { usuario: usuario.trim(), clave } });
      alIngresar(r.usuario);
    } catch (err) {
      setError(err.message);
      setClave('');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="login">
      <section className="login-marca">
        <div className="login-marca-contenido">
          <img src={MARCA.logo} alt={MARCA.empresa} className="login-logo-img" />
          <h1>{MARCA.portal}<span className="login-modulo">{MARCA.modulo}</span></h1>
          <p className="lead">{MARCA.descripcion}</p>
          <ul className="login-beneficios">
            <li>Todas tus razones sociales y sucursales en un solo lugar</li>
            <li>Aviso de documentos que no llegaron al SII o fueron rechazados</li>
            <li>Descarga de PDF y XML de cada documento</li>
          </ul>
        </div>
        <div className="login-pie">© {new Date().getFullYear()} {MARCA.empresa} · {MARCA.lema}</div>
      </section>

      <section className="login-formulario">
        {solicitar ? <SolicitarAcceso volver={() => setSolicitar(false)} /> : (
        <form className="login-tarjeta" onSubmit={enviar} noValidate>
          <div className="login-encabezado-movil">
            <img src={MARCA.logo} alt={MARCA.empresa} className="logo-cabecera" />
            <span className="separador-marca" aria-hidden="true" />
            <span>{MARCA.portal}<small className="d-block text-secondary fw-normal">{MARCA.modulo}</small></span>
          </div>
          <h2 className="h4 mb-1">Iniciar sesión</h2>
          <p className="text-secondary mb-4">Ingresa con tu correo o el usuario que te entregó Sisgen.</p>

          {mensaje && !error && <div className="alert alert-info py-2 small">{mensaje}</div>}
          {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}

          <div className="mb-3">
            <label htmlFor="usuario" className="form-label">Correo o usuario</label>
            <input id="usuario" className="form-control form-control-lg" autoComplete="username" autoFocus
              value={usuario} onChange={(e) => setUsuario(e.target.value)} required />
          </div>
          <div className="mb-4">
            <label htmlFor="clave" className="form-label">Contraseña</label>
            <div className="input-group">
              <input id="clave" type={verClave ? 'text' : 'password'} className="form-control form-control-lg"
                autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required />
              <button type="button" className="btn btn-outline-secondary" onClick={() => setVerClave(!verClave)}
                aria-label={verClave ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
                {verClave ? 'Ocultar' : 'Ver'}
              </button>
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-lg w-100 boton-marca" disabled={enviando || !usuario || !clave}>
            {enviando ? 'Ingresando…' : 'Ingresar'}
          </button>
          {SOLICITAR_ACCESO && (
            <div className="text-center mt-4">
              <span className="text-secondary">¿No tienes cuenta?</span>{' '}
              <button type="button" className="btn btn-link p-0 align-baseline fw-semibold" onClick={() => setSolicitar(true)}>Solicita acceso</button>
            </div>
          )}
          <p className="text-secondary small mt-3 mb-0">
            ¿Olvidaste tu contraseña? Contacta a soporte Sisgen (mesa central +56 2 2267 0274) para que te la restablezcan.
          </p>
        </form>
        )}
      </section>
    </div>
  );
}

/** Formateo del RUT mientras se escribe: 76530879-8 -> 76.530.879-8 */
function formatearRut(v) {
  const limpio = v.replace(/[^0-9kK]/g, '').toUpperCase().slice(0, 9);
  if (limpio.length < 2) return limpio;
  const cuerpo = limpio.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cuerpo}-${limpio.slice(-1)}`;
}

/**
 * Solicitud de acceso: nombre, correo y RUT de la empresa. No crea el usuario: queda pendiente hasta que el
 * equipo Sisgen la aprueba (así nadie se asocia solo a una empresa escribiendo su RUT).
 */
function SolicitarAcceso({ volver }) {
  const [f, setF] = useState({ nombre: '', correo: '', rutEmpresa: '', telefono: '' });
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: k === 'rutEmpresa' ? formatearRut(e.target.value) : e.target.value });

  const enviar = async (e) => {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await api('/api/auth/solicitar-acceso', { metodo: 'POST', cuerpo: f });
      setListo(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setEnviando(false);
    }
  };

  if (listo) {
    return (
      <div className="login-tarjeta">
        <h2 className="h4 mb-2">Solicitud enviada</h2>
        <p className="text-secondary">
          Recibimos tu solicitud. El equipo Sisgen la revisará y, cuando quede aprobada, podrás ingresar con tu correo
          <strong> {f.correo.trim().toLowerCase()}</strong> y la contraseña temporal que te harán llegar.
        </p>
        <button type="button" className="btn btn-primary boton-marca w-100" onClick={volver}>Volver a iniciar sesión</button>
      </div>
    );
  }

  return (
    <form className="login-tarjeta" onSubmit={enviar} noValidate>
      <h2 className="h4 mb-1">Solicitar acceso</h2>
      <p className="text-secondary mb-4">Completa tus datos. El equipo Sisgen revisará tu solicitud y te dará acceso a tu empresa.</p>
      {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
      <div className="mb-3">
        <label htmlFor="sa-nombre" className="form-label">Nombre y apellido</label>
        <input id="sa-nombre" className="form-control" autoComplete="name" autoFocus value={f.nombre} onChange={set('nombre')} required />
      </div>
      <div className="mb-3">
        <label htmlFor="sa-correo" className="form-label">Correo</label>
        <input id="sa-correo" type="email" className="form-control" autoComplete="email" value={f.correo} onChange={set('correo')} required />
        <div className="form-text">Será tu usuario para entrar y aquí te llegarán los avisos.</div>
      </div>
      <div className="mb-3">
        <label htmlFor="sa-rut" className="form-label">RUT de la empresa</label>
        <input id="sa-rut" className="form-control" inputMode="text" placeholder="76.123.456-7" value={f.rutEmpresa} onChange={set('rutEmpresa')} required />
      </div>
      <div className="mb-4">
        <label htmlFor="sa-telefono" className="form-label">Teléfono <span className="text-secondary fw-normal">(opcional)</span></label>
        <input id="sa-telefono" type="tel" className="form-control" autoComplete="tel" value={f.telefono} onChange={set('telefono')} />
      </div>
      <button type="submit" className="btn btn-primary w-100 boton-marca" disabled={enviando || !f.nombre.trim() || !f.correo.trim() || f.rutEmpresa.length < 3}>
        {enviando ? 'Enviando…' : 'Enviar solicitud'}
      </button>
      <div className="text-center mt-3">
        <button type="button" className="btn btn-link p-0" onClick={volver}>← Volver a iniciar sesión</button>
      </div>
    </form>
  );
}
