import { useEffect, useRef, useState } from 'react';
import { api } from '../util.js';

const CADA_MS = 2000, MAXIMO_MS = 9 * 60 * 1000;

/** Sucursales que no alcanzaron a enviar sus ventas de Sisgen (equipo lento o agente antiguo). */
function avisoVentas(v) {
  const faltan = v ? v.pedidas - v.recibidas : 0;
  if (faltan <= 0) return null;
  return { tipo: 'info', texto: `${faltan === 1 ? 'Una sucursal no alcanzó' : `${faltan} sucursales no alcanzaron`} a enviar sus ventas de Sisgen: ` +
    'lo que se eliminó o cambió ahí puede tardar en verse. Inténtalo de nuevo en unos minutos.' };
}

/** Lo que pasó con los documentos con problemas, en palabras simples. */
function textoResultado(r) {
  if (!r) return { tipo: 'success', texto: 'Listo: los datos del SII están actualizados.' };
  if (r.sinRespuesta > 0) {
    return { tipo: 'warning', texto: `El SII no respondió por ${r.sinRespuesta === 1 ? 'un documento' : `${r.sinRespuesta} documentos`}. Inténtalo de nuevo en unos minutos.` };
  }
  if (r.conProblema > 0) {
    return { tipo: 'info', texto: `Consulta lista. Para el SII, ${r.conProblema === 1 ? 'una boleta sigue' : `${r.conProblema} boletas siguen`} con problemas. ` +
      'Si la acabas de republicar, el SII puede tardar unos minutos en procesarla.' };
  }
  return { tipo: 'success', texto: 'Listo: los datos del SII están actualizados.' };
}

/**
 * Botón "Actualizar con el SII": trae las ventas de Sisgen del mes que se está viendo, consulta al SII y recarga
 * la pantalla al terminar. Lo usan el cliente y el equipo Sisgen, p. ej. justo después de republicar o
 * eliminar un documento en Sisgen.
 * Se monta con key = razón social + mes, así al cambiar de mes parte de cero.
 */
export default function ActualizarSii({ rut, periodo, alTerminar, alAvisar }) {
  const [consultando, setConsultando] = useState(false);
  const [etapa, setEtapa] = useState(null);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);

  const actualizar = async () => {
    const url = `/api/consultar-sii/${encodeURIComponent(rut)}/${periodo}`;
    const avisar = (a) => { if (vivo.current) alAvisar(a); };
    setConsultando(true);
    avisar(null);
    try {
      let e = await api(url, { metodo: 'POST' });
      const limite = Date.now() + MAXIMO_MS;
      while (e.enCurso && vivo.current && Date.now() < limite) {
        setEtapa(e.etapa);
        await new Promise((ok) => setTimeout(ok, CADA_MS));
        e = await api(url);
      }
      if (!vivo.current) return;
      if (e.enCurso) avisar({ tipo: 'info', texto: 'El SII está demorando más de lo normal. La consulta sigue: vuelve a mirar en unos minutos.' });
      else if (e.error) avisar({ tipo: 'warning', texto: e.error });
      else { await alTerminar(); avisar(avisoVentas(e.ventas) ?? textoResultado(e.resultado)); }
    } catch (err) {
      avisar({ tipo: 'warning', texto: err.message });
    } finally {
      if (vivo.current) { setConsultando(false); setEtapa(null); }
    }
  };

  return (
    <button type="button" className="btn btn-sm btn-primary boton-marca" disabled={consultando} onClick={actualizar}
      title="Trae las ventas de Sisgen y pregunta al SII ahora, por ejemplo después de republicar o eliminar un documento">
      {consultando && <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />}
      {!consultando ? 'Actualizar con el SII' : etapa === 'ventas' ? 'Trayendo las ventas de Sisgen…' : 'Consultando al SII…'}
    </button>
  );
}
