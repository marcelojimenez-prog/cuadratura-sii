import { useEffect, useRef, useState } from 'react';
import Icono from './Iconos.jsx';

/**
 * Menú de la cuenta, primero en el menú de la izquierda: el nombre del usuario abre una lista con sus
 * opciones (`opciones` = [[id, texto, icono]]) y, al final, Salir.
 */
export default function MenuUsuario({ usuario, subtitulo, opciones, activa, alElegir, alSalir }) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef(null);
  const boton = useRef(null);

  // Se cierra al hacer clic fuera o con Escape (y el foco vuelve al botón)
  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (ev) => { if (!caja.current?.contains(ev.target)) setAbierto(false); };
    const tecla = (ev) => {
      if (ev.key === 'Escape') { setAbierto(false); boton.current?.focus(); }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const items = [...caja.current.querySelectorAll('[role="menuitem"]')];
        const i = items.indexOf(document.activeElement);
        const sig = ev.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[sig]?.focus();
      }
    };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', tecla); };
  }, [abierto]);

  const iniciales = usuario.nombre.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const elegir = (fn) => { setAbierto(false); fn(); };

  return (
    <div className="cuenta" ref={caja}>
      <button ref={boton} type="button" className="cuenta-boton" aria-haspopup="menu" aria-expanded={abierto}
        title={`${usuario.nombre} · ${subtitulo}`} onClick={() => setAbierto(!abierto)}>
        <span className="avatar" aria-hidden="true">{iniciales}</span>
        <span className="cuenta-nombre">
          <strong>{usuario.nombre}</strong>
          <small>{subtitulo}</small>
        </span>
        <span className="cuenta-flecha"><Icono nombre="flecha" /></span>
      </button>
      {abierto && (
        <div className="cuenta-lista" role="menu" aria-label="Mi cuenta">
          {opciones.map(([id, texto, icono = id]) => (
            <button key={id} type="button" role="menuitem" className={`cuenta-item ${activa === id ? 'activo' : ''}`}
              onClick={() => elegir(() => alElegir(id))}>
              <Icono nombre={icono} />{texto}
            </button>
          ))}
          {opciones.length > 0 && <div className="cuenta-separador" role="separator" />}
          <button type="button" role="menuitem" className="cuenta-item salir" onClick={() => elegir(alSalir)}>
            <Icono nombre="salir" />Salir
          </button>
        </div>
      )}
    </div>
  );
}
