import Icono from './Iconos.jsx';
import { LAMINAS, PASOS } from './Induccion.jsx';

// Qué se puede hacer en cada pantalla, en palabras simples (para la tarjeta de cada grupo)
const DESCRIPCION = {
  'El menú': 'A la izquierda (en celular, con el botón ☰ de arriba).',
  Inicio: 'Lo primero que ves al entrar: tus ventas y el estado de cada razón social.',
  'Razón social': 'Al abrir una razón social (con sus botones en Inicio) ves su mes en cuatro pestañas.',
  'Qué revisar': 'Todo lo pendiente de tus razones sociales en una sola lista.',
  'Ceder documentos': 'Para ceder facturas a un factoring.',
  'Tu cuenta': 'Abajo a la izquierda.',
};

/** Pasos del recorrido agrupados por pantalla (en el orden del recorrido), con su tramo de pasos. */
function grupos() {
  const lista = [];
  PASOS.forEach((p, i) => {
    const [nombre, pestana] = p.pantalla.split(' · ');
    let g = lista.find((x) => x.nombre === nombre);
    if (!g) { g = { nombre, desde: i, hasta: i, pasos: [] }; lista.push(g); }
    g.hasta = i;
    g.pasos.push({ ...p, pestana });
  });
  return lista;
}

/**
 * Ayuda del portal: todas las explicaciones de la introducción en una página, para verlas cuando se
 * necesiten, y botones para repetir la bienvenida, el recorrido completo o el de una sola pantalla.
 */
export default function Ayuda({ verBienvenida, verRecorrido }) {
  return (
    <>
      <h1 className="h4 mb-1">Ayuda</h1>
      <p className="text-secondary mb-3">Todo lo que necesitas para usar el portal. Puedes leerlo aquí o pedir que te lo mostremos en la pantalla.</p>

      <div className="d-flex flex-wrap gap-2 mb-4">
        <button type="button" className="btn btn-primary boton-marca" onClick={() => verRecorrido(0, PASOS.length - 1)}>
          Recorrido guiado por todo el portal →
        </button>
        <button type="button" className="btn btn-outline-secondary" onClick={verBienvenida}>Ver la bienvenida</button>
      </div>

      <h2 className="h5 mb-3">Lo básico</h2>
      <div className="row g-3 mb-4">
        {LAMINAS.map((l) => (
          <div key={l.titulo} className="col-12 col-lg-6">
            <div className="card tarjeta h-100">
              <div className="card-body">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <span className="ayuda-icono"><Icono nombre={l.icono} /></span>
                  <h3 className="h6 mb-0">{l.titulo}</h3>
                </div>
                <div className="small ayuda-texto">{l.texto}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <h2 className="h5 mb-3">Pantalla por pantalla</h2>
      <div className="d-flex flex-column gap-3">
        {grupos().map((g) => (
          <section key={g.nombre} className="card tarjeta" aria-labelledby={`ayuda-${g.desde}`}>
            <div className="card-body">
              <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                <div>
                  <h3 id={`ayuda-${g.desde}`} className="h6 mb-0">{g.nombre}</h3>
                  {DESCRIPCION[g.nombre] && <div className="small text-secondary">{DESCRIPCION[g.nombre]}</div>}
                </div>
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => verRecorrido(g.desde, g.hasta)}>
                  Mostrármelo en la pantalla
                </button>
              </div>
              <ul className="ayuda-lista">
                {g.pasos.map((p, k) => (
                  <li key={k}>
                    {p.pestana && (k === 0 || g.pasos[k - 1].pestana !== p.pestana) && <div className="ayuda-pestana">Pestaña {p.pestana}</div>}
                    <strong>{p.titulo}:</strong> {p.texto}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
