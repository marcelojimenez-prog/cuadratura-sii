import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icono from './Iconos.jsx';
import { MARCA } from '../marca.js';

/**
 * Introducción para usuarios nuevos: primero una ventana de bienvenida (qué hace el portal, qué significan
 * los colores y qué hacer si algo no cuadra) y, al terminarla, un recorrido que señala cada parte de la
 * pantalla. Se abre sola la primera vez; después se puede volver a ver desde el menú de la cuenta.
 */

export const LAMINAS = [
  {
    icono: 'ok',
    titulo: `Bienvenido al ${MARCA.portal}`,
    texto: (
      <>
        <p>Aquí revisas que <strong>todas las ventas</strong> que emites con Sisgen en tus locales hayan llegado al SII
          y que el SII las haya <strong>aceptado</strong>.</p>
        <p className="mb-0">Así, cuando declares el IVA, sabes que lo que vendiste es lo mismo que el SII tiene registrado.</p>
      </>
    ),
  },
  {
    icono: 'reloj',
    titulo: 'Cómo funciona',
    texto: (
      <ul className="lista-induccion">
        <li>En cada local hay un <strong>Agente Sisgen</strong> que envía tus boletas y facturas al portal apenas se emiten.</li>
        <li>El portal <strong>consulta al SII</strong> automáticamente, varias veces por hora, y compara documento por documento.</li>
        <li>No tienes que cargar nada: solo entra cuando quieras revisar.</li>
      </ul>
    ),
  },
  {
    icono: 'aviso',
    titulo: 'Qué significan los colores',
    texto: (
      <ul className="lista-induccion colores">
        <li><span className="badge text-bg-success">Todo cuadra</span> Tus ventas del mes coinciden con el SII.</li>
        <li><span className="badge text-bg-warning">Por revisar</span> Hay algo que mirar, o el SII aún no confirma algunos documentos.</li>
        <li><span className="badge text-bg-danger">Urgente</span> Hay documentos que el SII rechazó o que no le llegaron.</li>
      </ul>
    ),
  },
  {
    icono: 'revisar',
    titulo: 'Si algo no cuadra',
    texto: (
      <>
        <p>Abre <strong>Qué revisar</strong>: cada aviso dice qué documento es y qué hacer, por ejemplo
          «republicar en Sisgen».</p>
        <p className="mb-0">Cuando lo republicas, el portal se actualiza solo en unos minutos. Revisa que todo cuadre
          <strong> antes del día 20</strong>, que es el plazo para declarar el IVA del mes anterior.</p>
      </>
    ),
  },
];

/** Partes de la pantalla que se señalan (atributo data-recorrido). Las que no están a la vista se saltan. */
// El recorrido pasa por todas las pantallas: `ir` es la pantalla que se abre para ese paso ('menu' = el menú de la
// izquierda; 'razon:<pestaña>' = una razón social en esa pestaña). `id` puede ser una lista: se usa la primera
// parte que esté en pantalla (p. ej. la tabla de avisos o, si no hay, el mensaje "nada por revisar").
export const PASOS = [
  { pantalla: 'El menú', ir: 'menu', id: 'menu', titulo: 'Para moverte por el portal',
    texto: 'Desde este menú entras a cada pantalla. Ahora te las mostramos una por una.' },
  { pantalla: 'El menú', ir: 'menu', id: 'plazo', titulo: 'Plazo del IVA',
    texto: 'Los días que quedan para declarar el IVA del mes anterior (hasta el día 20).' },
  { pantalla: 'El menú', ir: 'menu', id: 'sii', titulo: 'Sitio del SII', texto: 'Un acceso directo al sitio del SII, en otra pestaña.' },
  { pantalla: 'El menú', ir: 'menu', id: 'ayuda', titulo: 'Ayuda',
    texto: 'Aquí vuelves a ver todas estas explicaciones cuando quieras, y repites el recorrido de la pantalla que necesites.' },

  { pantalla: 'Inicio', ir: 'inicio', id: 'mes-inicio', titulo: 'El mes',
    texto: 'Elige el mes que quieres mirar. Al abrir el portal se muestra el que corresponde revisar.' },
  { pantalla: 'Inicio', ir: 'inicio', id: 'ventas-de', titulo: 'Ventas de',
    texto: 'Elige de qué razón social ver las ventas, o todas juntas.' },
  { pantalla: 'Inicio', ir: 'inicio', id: 'cifras', titulo: 'Tus cifras del mes',
    texto: 'Lo vendido en el mes (y cuánto cambió respecto del mes anterior), tu promedio mensual y cuántos documentos emitiste.' },
  { pantalla: 'Inicio', ir: 'inicio', id: 'grafico', titulo: 'Ventas de los últimos 12 meses',
    texto: 'Pasa el mouse (o toca) una barra para ver el monto de ese mes.' },
  { pantalla: 'Inicio', ir: 'inicio', id: 'tarjeta', titulo: 'Una tarjeta por razón social',
    texto: 'Lo vendido en el mes y si cuadra con el SII o cuántos pendientes tiene. Con sus botones abres su Resumen, sus Documentos o buscas uno.' },

  { pantalla: 'Razón social', ir: 'razon:resumen', id: 'mes', titulo: 'Mes y sucursal',
    texto: 'Dentro de una razón social eliges el mes y, si tienes varias, una sucursal o todas.' },
  { pantalla: 'Razón social', ir: 'razon:resumen', id: 'pestanas', titulo: 'Sus pestañas',
    texto: 'Cada razón social tiene Resumen, Qué revisar, Detalle y Buscar documento. Te mostramos cada una.' },
  { pantalla: 'Razón social · Resumen', ir: 'razon:resumen', id: 'resumen-fila', titulo: 'Resumen del mes',
    texto: 'Tus totales por tipo de documento, igual que el Registro de Ventas del SII. Haz clic en un tipo para ver sus documentos; en rojo, los que no están en el SII.' },
  { pantalla: 'Razón social · Qué revisar', ir: 'razon:alertas', id: 'alertas-filtro', titulo: 'Qué ver',
    texto: '«Principales» muestra lo importante. Elige «Todas las alertas» para ver también los avisos informativos.' },
  { pantalla: 'Razón social · Qué revisar', ir: 'razon:alertas', id: ['alertas-fila', 'alertas-vacio'], titulo: 'Cada aviso',
    texto: 'Cada fila es un documento con un problema: «Qué pasa» dice qué ocurrió y qué hacer (por ejemplo, republicarlo en Sisgen). Con «Ver» abres el documento. Si no hay nada pendiente, lo verás en verde.' },
  { pantalla: 'Razón social · Detalle', ir: 'razon:documentos', id: 'detalle-filtros', titulo: 'Filtros',
    texto: 'Busca por folio, RUT o cliente, y filtra por sucursal, tipo o estado en el SII. «Exportar» descarga la lista en una planilla para Excel.' },
  { pantalla: 'Razón social · Detalle', ir: 'razon:documentos', id: 'detalle-fila', titulo: 'Cada documento',
    texto: 'Haz clic en un documento para ver su detalle: su estado en el SII y cuándo se envió. Con PDF y XML lo abres o lo descargas.' },
  { pantalla: 'Razón social · Buscar documento', ir: 'razon:buscar', id: 'buscar-form', titulo: 'Buscar en todo el historial',
    texto: 'Encuentra cualquier documento, no solo del mes: por folio (o un rango, como 120-130), fechas o cliente.' },

  { pantalla: 'Qué revisar', ir: 'revisar', id: 'revisar-lista', titulo: 'Todo lo pendiente junto',
    texto: 'Tus razones sociales con algo pendiente en el mes, de la más urgente a la menos. Con «Ver» vas directo a sus avisos. Si todo cuadra, verás un mensaje en verde.' },

  { pantalla: 'Ceder documentos', ir: 'ceder', id: ['ceder-razon', 'ceder-intro'], titulo: 'Ceder facturas',
    texto: 'Para ceder tus facturas a un factoring sin salir del portal. Elige la razón social y verás sus facturas de los últimos 4 meses.' },
  { pantalla: 'Ceder documentos', ir: 'ceder:tabla', id: 'ceder-fila', titulo: 'Cada factura',
    texto: 'Las que el SII ya aceptó dicen «Se puede ceder»: con «Ceder» completas los datos del factoring y la cesión.' },

  { pantalla: 'Tu cuenta', ir: 'menu', id: 'cuenta', titulo: 'Tu cuenta',
    texto: 'Tu nombre y tu empresa. Desde aquí sales del portal.' },
];

const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const buscar = (id) => [id].flat().map((x) => [...document.querySelectorAll(`[data-recorrido="${x}"]`)].find(visible)).find(Boolean) ?? null;
// Al cambiar de pantalla, la parte a señalar puede tardar en aparecer (se cargan los datos)
const ESPERA_MAXIMA_MS = 6000;

/** Ventana de bienvenida en láminas. alTerminar(true) = quiere ver el recorrido. */
export function Bienvenida({ nombre, alTerminar }) {
  const [i, setI] = useState(0);
  const ultima = i === LAMINAS.length - 1;
  const principal = useRef(null);
  useEffect(() => { principal.current?.focus(); }, [i]);
  useEffect(() => {
    const tecla = (ev) => {
      if (ev.key === 'Escape') alTerminar(false);
      if (ev.key === 'ArrowRight' && !ultima) setI(i + 1);
      if (ev.key === 'ArrowLeft' && i > 0) setI(i - 1);
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [i, ultima, alTerminar]);
  const l = LAMINAS[i];
  const primerNombre = String(nombre ?? '').split(/\s+/)[0];

  return (
    <div className="modal d-block induccion-fondo" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="induccion-titulo">
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content induccion-ventana">
          <button type="button" className="btn-close induccion-cerrar" aria-label="Cerrar la introducción" onClick={() => alTerminar(false)} />
          <div className="induccion-icono"><Icono nombre={l.icono} /></div>
          {i === 0 && primerNombre && <div className="induccion-saludo">Hola, {primerNombre}</div>}
          <h2 id="induccion-titulo" className="h4 text-center mb-3">{l.titulo}</h2>
          <div className="induccion-texto">{l.texto}</div>
          <div className="induccion-puntos" aria-label={`Lámina ${i + 1} de ${LAMINAS.length}`}>
            {LAMINAS.map((_, k) => (
              <button key={k} type="button" className={k === i ? 'activo' : ''} aria-label={`Ir a la lámina ${k + 1}`}
                aria-current={k === i ? 'step' : undefined} onClick={() => setI(k)} />
            ))}
          </div>
          <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
            {i > 0
              ? <button type="button" className="btn btn-link px-0" onClick={() => setI(i - 1)}>← Anterior</button>
              : <button type="button" className="btn btn-link px-0 text-secondary" onClick={() => alTerminar(false)}>Saltar</button>}
            {ultima ? (
              <div className="d-flex gap-2 flex-wrap justify-content-end">
                <button type="button" className="btn btn-outline-secondary" onClick={() => alTerminar(false)}>Empezar a usarlo</button>
                <button ref={principal} type="button" className="btn btn-primary boton-marca" onClick={() => alTerminar(true)}>
                  Muéstrame la pantalla →
                </button>
              </div>
            ) : (
              <button ref={principal} type="button" className="btn btn-primary boton-marca" onClick={() => setI(i + 1)}>Siguiente →</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Recorrido por todas las pantallas: abre cada una (con `navegar`) y resalta sus partes con una burbuja que
 * explica para qué sirven. Lo que no está en pantalla (p. ej. un gráfico que no aplica a este cliente) se salta.
 */
export function Recorrido({ navegar, alTerminar, desde = 0, hasta = PASOS.length - 1 }) {
  // desde / hasta: solo un tramo (p. ej. una pantalla elegida en Ayuda)
  const [i, setI] = useState(desde);
  const [dir, setDir] = useState(1);        // hacia dónde se avanza (para saltar lo que no está)
  const [listo, setListo] = useState(false); // la parte del paso actual ya está en pantalla
  const [caja, setCaja] = useState(null);
  const [pos, setPos] = useState(null);
  const burbuja = useRef(null);
  const siguienteRef = useRef(null);
  const navegarRef = useRef(navegar);
  navegarRef.current = navegar;
  const pantallaAbierta = useRef(null);

  const paso = PASOS[i];
  const ultimoIndice = hasta;

  // 1) Se abre la pantalla del paso y se espera a que aparezca la parte que se señala
  useEffect(() => {
    setListo(false);
    setPos(null);
    setCaja(null);
    const cambia = pantallaAbierta.current !== paso.ir;
    if (cambia) { navegarRef.current(paso.ir); pantallaAbierta.current = paso.ir; }
    // En la misma pantalla ya cargada se espera poco; al cambiar de pantalla, lo que tarden sus datos
    const limite = Date.now() + (cambia ? ESPERA_MAXIMA_MS : 1200);
    let t;
    const probar = () => {
      const el = buscar(paso.id);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        // el menú en celular entra con una animación: se da un momento antes de mostrar
        t = setTimeout(() => setListo(true), cambia ? 300 : 0);
        return;
      }
      if (Date.now() < limite) { t = setTimeout(probar, 150); return; }
      // No está: se salta (al llegar a un extremo, se termina o se sigue hacia adelante)
      const sig = i + dir;
      if (sig > ultimoIndice) alTerminar();
      else if (sig < desde) { setDir(1); setI(i + 1); } else setI(sig);
    };
    t = setTimeout(probar, cambia ? 250 : 0);
    return () => clearTimeout(t);
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2) Se sigue la posición en cada cuadro (y cada 200 ms, por si el navegador pausa los cuadros): la parte
  //    señalada puede moverse (menú que entra con animación, desplazamiento, datos que terminan de cargar)
  useEffect(() => {
    if (!listo) return undefined;
    let anterior = '', cuadro;
    const medir = () => {
      const el = buscar(paso.id);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const c = { top: r.top - 6, left: r.left - 6, width: r.width + 12, height: r.height + 12 };
      const clave = Object.values(c).map(Math.round).join(',');
      if (clave !== anterior) { anterior = clave; setCaja(c); }
    };
    const enCadaCuadro = () => { medir(); cuadro = requestAnimationFrame(enCadaCuadro); };
    enCadaCuadro();
    const respaldo = setInterval(medir, 200);
    return () => { cancelAnimationFrame(cuadro); clearInterval(respaldo); };
  }, [listo, i]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3) La burbuja va a la derecha de la parte señalada; si no cabe, abajo, arriba o al pie de la pantalla
  useLayoutEffect(() => {
    if (!listo || !caja || !burbuja.current) return;
    const b = burbuja.current.getBoundingClientRect();
    const ancho = window.innerWidth, alto = window.innerHeight, m = 12;
    let top, left;
    if (caja.left + caja.width + m + b.width <= ancho - m) {
      left = caja.left + caja.width + m;
      top = Math.min(Math.max(m, caja.top + caja.height / 2 - b.height / 2), alto - b.height - m);
    } else {
      left = Math.min(Math.max(m, caja.left), ancho - b.width - m);
      if (caja.top + caja.height + m + b.height <= alto - m) top = caja.top + caja.height + m;
      else if (caja.top - b.height - m >= m) top = caja.top - b.height - m;
      else top = alto - b.height - m;
    }
    setPos({ top, left });
  }, [caja, listo]);

  useEffect(() => { if (pos) siguienteRef.current?.focus(); }, [pos === null, i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const tecla = (ev) => { if (ev.key === 'Escape') alTerminar(); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [alTerminar]);

  const ir = (d) => { setDir(d); setI(i + d); };
  const ultimo = i === ultimoIndice;
  const avance = Math.round(((i - desde + 1) / (hasta - desde + 1)) * 100);

  return (
    <div className="recorrido" role="dialog" aria-modal="true" aria-labelledby="recorrido-titulo">
      {listo && caja ? <div className="recorrido-foco" style={caja} aria-hidden="true" /> : <div className="recorrido-velo" />}
      {!listo && (
        <div className="recorrido-burbuja recorrido-cargando" role="status">Abriendo {paso.pantalla.toLowerCase()}…</div>
      )}
      {listo && (
        <div ref={burbuja} className="recorrido-burbuja" style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}>
          <div className="d-flex justify-content-between align-items-center small text-secondary mb-1">
            <span className="recorrido-pantalla">{paso.pantalla}</span>
            <span>{avance}%</span>
          </div>
          <div className="recorrido-avance" aria-hidden="true"><div style={{ width: `${avance}%` }} /></div>
          <h2 id="recorrido-titulo" className="h6 mb-1">{paso.titulo}</h2>
          <p className="mb-3 small">{paso.texto}</p>
          <div className="d-flex justify-content-between align-items-center gap-2">
            <button type="button" className="btn btn-link btn-sm px-0 text-secondary" onClick={alTerminar}>Salir del recorrido</button>
            <div className="d-flex gap-2">
              {i > desde && <button type="button" className="btn btn-sm btn-outline-secondary" aria-label="Paso anterior" onClick={() => ir(-1)}>←</button>}
              <button ref={siguienteRef} type="button" className="btn btn-sm btn-primary boton-marca"
                onClick={() => (ultimo ? alTerminar() : ir(1))}>
                {ultimo ? 'Listo' : 'Siguiente →'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
