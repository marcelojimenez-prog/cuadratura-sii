import { useState } from 'react';
import { api, SOLICITAR_ACCESO } from '../util.js';
import { MARCA } from '../marca.js';

export default function Login({ alIngresar, mensaje }) {
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [vista, setVista] = useState('ingresar'); // 'ingresar' | 'recuperar' | 'solicitar'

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
        {vista === 'solicitar' && <SolicitarAcceso volver={() => setVista('ingresar')} />}
        {vista === 'recuperar' && <RecuperarClave correoInicial={esCorreo(usuario.trim()) ? usuario.trim() : ''} volver={() => setVista('ingresar')} />}
        {vista === 'ingresar' && (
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
          <div className="text-center mt-3">
            <button type="button" className="btn btn-link p-0" onClick={() => setVista('recuperar')}>¿Olvidaste tu contraseña?</button>
          </div>
          {SOLICITAR_ACCESO && (
            <div className="text-center mt-3 pt-3 border-top">
              <span className="text-secondary">¿No tienes usuario?</span>{' '}
              <button type="button" className="btn btn-link p-0 align-baseline fw-semibold" onClick={() => setVista('solicitar')}>Solicitar nuevo usuario</button>
            </div>
          )}
        </form>
        )}
      </section>
    </div>
  );
}

const esCorreo = (c) => c.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c);

/**
 * "Olvidé mi contraseña": la persona escribe el correo con que está registrada y le llega una contraseña
 * temporal (soporte recibe un aviso). La respuesta es la misma aunque el correo no exista.
 */
function RecuperarClave({ correoInicial, volver }) {
  const [correo, setCorreo] = useState(correoInicial);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);
  const valido = esCorreo(correo.trim());

  const enviar = async (e) => {
    e.preventDefault();
    if (!valido) return;
    setError(null);
    setEnviando(true);
    try {
      await api('/api/auth/recuperar-clave', { metodo: 'POST', cuerpo: { correo: correo.trim() } });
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
        <h2 className="h4 mb-2">Revisa tu correo</h2>
        <p className="text-secondary">
          Si <strong>{correo.trim().toLowerCase()}</strong> está registrado en el portal, en unos minutos te llegará una
          contraseña temporal. Al entrar con ella, el portal te pedirá crear una nueva.
        </p>
        <p className="text-secondary small">¿No te llegó? Revisa la carpeta de spam o contacta a soporte Sisgen (mesa central +56 2 2267 0274).</p>
        <button type="button" className="btn btn-primary boton-marca w-100" onClick={volver}>Volver a iniciar sesión</button>
      </div>
    );
  }

  return (
    <form className="login-tarjeta" onSubmit={enviar} noValidate>
      <h2 className="h4 mb-1">Recuperar contraseña</h2>
      <p className="text-secondary mb-4">Escribe el correo con el que estás registrado y te enviaremos una contraseña temporal.</p>
      {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
      <div className="mb-4">
        <label htmlFor="rc-correo" className="form-label">Correo registrado</label>
        <input id="rc-correo" type="email" className={`form-control form-control-lg ${correo && !valido ? 'is-invalid' : ''}`}
          autoComplete="email" autoFocus placeholder="nombre@empresa.cl" value={correo} onChange={(e) => setCorreo(e.target.value)} required />
        {correo && !valido && <div className="invalid-feedback">Escribe un correo válido, por ejemplo nombre@empresa.cl.</div>}
      </div>
      <button type="submit" className="btn btn-primary btn-lg w-100 boton-marca" disabled={enviando || !valido}>
        {enviando ? 'Enviando…' : 'Enviar contraseña temporal'}
      </button>
      <div className="text-center mt-3">
        <button type="button" className="btn btn-link p-0" onClick={volver}>← Volver a iniciar sesión</button>
      </div>
    </form>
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
  const [f, setF] = useState({ nombre: '', correo: '', empresa: '', rutEmpresa: '', telefono: '' });
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: k === 'rutEmpresa' ? formatearRut(e.target.value) : e.target.value });
  const correoOk = esCorreo(f.correo.trim());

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
          Recibimos tu solicitud. El equipo Sisgen la revisará y, cuando quede aprobada, te llegará a
          <strong> {f.correo.trim().toLowerCase()}</strong> un correo con tu usuario y una contraseña temporal.
        </p>
        <button type="button" className="btn btn-primary boton-marca w-100" onClick={volver}>Volver a iniciar sesión</button>
      </div>
    );
  }

  return (
    <form className="login-tarjeta" onSubmit={enviar} noValidate>
      <h2 className="h4 mb-1">Solicitar nuevo usuario</h2>
      <p className="text-secondary mb-4">Completa tus datos. El equipo Sisgen validará tu solicitud y creará tu usuario para tu empresa.</p>
      {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
      <div className="mb-3">
        <label htmlFor="sa-nombre" className="form-label">Nombre y apellido</label>
        <input id="sa-nombre" className="form-control" autoComplete="name" autoFocus value={f.nombre} onChange={set('nombre')} required />
      </div>
      <div className="mb-3">
        <label htmlFor="sa-correo" className="form-label">Correo</label>
        <input id="sa-correo" type="email" className={`form-control ${f.correo && !correoOk ? 'is-invalid' : ''}`} autoComplete="email"
          placeholder="nombre@empresa.cl" value={f.correo} onChange={set('correo')} required />
        {f.correo && !correoOk
          ? <div className="invalid-feedback">Escribe un correo válido, por ejemplo nombre@empresa.cl.</div>
          : <div className="form-text">Será tu usuario para entrar y aquí te llegará tu contraseña temporal.</div>}
      </div>
      <div className="mb-3">
        <label htmlFor="sa-empresa" className="form-label">Empresa</label>
        <input id="sa-empresa" className="form-control" autoComplete="organization" placeholder="Razón social o nombre de fantasía"
          value={f.empresa} onChange={set('empresa')} required />
      </div>
      <div className="mb-3">
        <label htmlFor="sa-rut" className="form-label">RUT de la empresa</label>
        <input id="sa-rut" className="form-control" inputMode="text" placeholder="76.123.456-7" value={f.rutEmpresa} onChange={set('rutEmpresa')} required />
      </div>
      <div className="mb-4">
        <label htmlFor="sa-telefono" className="form-label">Teléfono <span className="text-secondary fw-normal">(opcional)</span></label>
        <input id="sa-telefono" type="tel" className="form-control" autoComplete="tel" value={f.telefono} onChange={set('telefono')} />
      </div>
      <button type="submit" className="btn btn-primary w-100 boton-marca"
        disabled={enviando || f.nombre.trim().length < 3 || !correoOk || f.empresa.trim().length < 2 || f.rutEmpresa.length < 3}>
        {enviando ? 'Enviando…' : 'Enviar solicitud'}
      </button>
      <div className="text-center mt-3">
        <button type="button" className="btn btn-link p-0" onClick={volver}>← Volver a iniciar sesión</button>
      </div>
    </form>
  );
}
