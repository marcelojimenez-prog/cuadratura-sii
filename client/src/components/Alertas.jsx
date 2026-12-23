import { useMemo, useState } from 'react';
import { numero, pesos } from '../util.js';
import { urlDocumentoEnBlanco } from './DocumentoEnBlanco.jsx';

// Sigla del documento como en Sisgen
const SIGLA = { 33: 'FE', 34: 'FX', 39: 'BE', 41: 'BX', 52: 'GE', 56: 'DE', 61: 'NE', 110: 'FEX' };

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mesDe = (f) => (f ? `${MESES[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}` : '');

/** "Son de octubre 2026" (mes en que están registrados en Sisgen). */
function emitidoEn(a) {
  const mes = mesDe(a.periodoOrigen);
  if (!mes) return a.folioHasta ? 'Emitidos en otro mes' : 'Emitido en otro mes';
  return a.folioHasta ? `Son de ${mes}` : `Es de ${mes}`;
}

/** La explicación sin la lista de productos ("Llevaba: …"): eso se ve con "Ver qué llevaba". */
const motivoCorto = (m) => m.split(/\.\s*Llevaba:/)[0];

/** Folios sin utilizar: basta con la etiqueta (el folio ya está en su columna). Los vencidos sí explican qué hacer. */
const sinTextoExtra = (a) => a.codigo === 'SALTO_FOLIO' && !a.folioVencido;

/** Qué pasa, en pocas palabras. */
export function fraseAlerta(a) {
  if (a.folioVencido) return a.codigo === 'SALTO_FOLIO' ? 'Folios vencidos: anular en el SII' : 'CAF vencido: anular en el SII';
  switch (a.codigo) {
    case 'FALTA_EN_SII': return a.republicar ? 'No llegó al SII: republicar' : 'No llegó al SII';
    case 'RECHAZADO': return 'Rechazado por el SII';
    case 'MONTO_DISTINTO': return 'Monto distinto al del SII';
    case 'REPARO': return a.datosDistintos ? 'Datos no coinciden: llamar a soporte' : 'Aceptado con reparos';
    case 'SOLO_EN_SII': return 'Está en el SII, no en Sisgen';
    case 'ANULADO': return 'Anulado en el SII';
    case 'DOCUMENTO_EN_BLANCO': return 'Documento en blanco';
    case 'SIN_XML': return a.republicar ? 'Sin XML: republicar' : 'Sin XML: no se envió';
    case 'FOLIO_DUPLICADO': return 'Folio usado dos veces';
    case 'FOLIO_DE_OTRA_SUCURSAL': return 'Folio de otra sucursal';
    case 'FOLIO_SIN_CAF': return 'Folio sin CAF';
    case 'SALTO_FOLIO': return a.folioHasta ? 'Folios sin utilizar' : 'Folio sin utilizar';
    case 'FOLIO_OTRO_MES': return emitidoEn(a);
    case 'FOLIOS_FUERA_DE_SISGEN': return 'Emitidos fuera de Sisgen';
    case 'FOLIOS_POR_VENCER': return `Folios por vencer (${numero(a.sinUsar)} sin usar)`;
    case 'FOLIOS_VENCIDOS': return `Folios vencidos sin usar (${numero(a.sinUsar)})`;
    default: return a.titulo;
  }
}

/** "BE N° 430.771", "BE N° 1.000 al 1.020" o "BE · total del mes". */
export function documentoAlerta(a) {
  if (a.codigo === 'SUCURSAL_REPETIDA') return a.sucursal;
  const s = SIGLA[a.tipoSii] ?? a.tipoNombre ?? '';
  if (a.folio == null) return `${s} · total del mes`;
  return a.folioHasta ? `${s} N° ${numero(a.folio)} al ${numero(a.folioHasta)}` : `${s} N° ${numero(a.folio)}`;
}

/**
 * Alertas principales: las de un documento puntual y el total del mes que no cuadra con el SII. Los avisos
 * de rangos de folios (saltos, fuera de Sisgen) suelen deberse a sucursales que aún no suben su información
 * y quedan en "Todas las alertas". Son las que cuenta el número de la pestaña "Qué revisar".
 */
export const esDeDocumento = (a) => a.codigo === 'RESUMEN_DIFERENTE' || (a.nivel !== 'baja' && a.folio != null && !a.folioHasta
  && !['SALTO_FOLIO', 'FOLIO_OTRO_MES', 'FOLIOS_FUERA_DE_SISGEN'].includes(a.codigo));

/** "430.771", "1.000 al 1.020" o "Total del mes". */
const folioAlerta = (a) => (a.codigo === 'SUCURSAL_REPETIDA' ? '—' : a.folio == null ? 'Total del mes' : a.folioHasta ? `${numero(a.folio)} al ${numero(a.folioHasta)}` : numero(a.folio));
const COLOR_NIVEL = { alta: 'danger', media: 'warning', baja: 'secondary' };

const fechaCorta = (f) => (f ? `${f.slice(8, 10)}-${f.slice(5, 7)}` : '');

/**
 * Aviso tranquilo (no alerta) cuando hay sucursales que aún no envían sus ventas del mes: mientras falten,
 * el total del mes no se compara con el SII.
 */
export function AvisoSucursalesPendientes({ lista, sucursal, noConectadas = false }) {
  const pend = (lista ?? []).filter((x) => !sucursal || x.nombre === sucursal);
  if (!pend.length && !(noConectadas && !sucursal)) return null;
  if (!pend.length) {
    return (
      <div className="aviso-pendientes mb-3">
        <strong>Hay ventas de sucursales que no están conectadas al portal.</strong> El SII tiene documentos con folios que no
        son de ninguna sucursal del portal. Mientras no estén todas conectadas, esos documentos y el total del mes quedan solo
        como información.
      </div>
    );
  }
  return (
    <div className="aviso-pendientes mb-3">
      <strong>Esperando las ventas de {pend.length === 1 ? '1 sucursal' : `${pend.length} sucursales`}.</strong>{' '}
      {pend.map((x, i) => (
        <span key={x.nombre}>{i > 0 && (i === pend.length - 1 ? ' y ' : ', ')}{x.nombre} <span className="text-secondary">(última venta recibida el {fechaCorta(x.ultimaVenta)})</span></span>
      ))}
      . Cuando lleguen, el total del mes se compara solo con el SII.
    </div>
  );
}

const NIVELES = { alta: 'Urgentes', media: 'Por revisar', baja: 'Informativas' };

const MES_NOMBRE = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (p) => MES_NOMBRE[Number(p.slice(5, 7)) - 1];
const diaMes = (f) => `${Number(f.slice(8, 10))} de ${MES_NOMBRE[Number(f.slice(5, 7)) - 1]}`;

/**
 * Plazo del IVA: hasta el día 20 del mes siguiente se avisa que aún se puede corregir; después, el mes está
 * declarado y (para el cliente) sus alertas son solo informativas.
 */
/** El SII rechazó documentos al enviarlos (p. ej. con el certificado digital vencido): aviso general arriba. */
export function AvisoRechazosEnvio({ datos }) {
  const r = datos?.rechazosEnvio;
  if (!r) return null;
  const dias = r.desde === r.hasta ? `el ${diaMes(r.desde)}` : `entre el ${diaMes(r.desde)} y el ${diaMes(r.hasta)}`;
  const varias = r.sucursales.length > 1;
  return (
    <div className="alert alert-danger mb-3">
      <strong>El SII rechazó {numero(r.documentos)} {r.documentos === 1 ? 'documento' : 'documentos'} al enviarlos</strong>
      {' '}({pesos(r.monto)}), emitidos {dias}{r.sucursales.length ? ` en ${r.sucursales.join(', ')}` : ''}. Hay que republicarlos en Sisgen.
      {(r.porFirma > 0 || varias) && <> Como {r.porFirma > 0 ? 'el SII indica un problema de firma' : 'pasó en varias sucursales a la vez'}, revisa primero que el certificado digital esté vigente.</>}
    </div>
  );
}

export function AvisoPlazoIva({ datos, hayPendientes, informativo }) {
  if (!datos?.plazoIva) return null;
  if (datos.declarado) {
    if (!informativo || !hayPendientes) return null;
    return (
      <div className="aviso-pendientes gris mb-3">
        <strong>Mes declarado.</strong> El plazo para declarar el IVA de {nombreMes(datos.periodo)} venció el {diaMes(datos.plazoIva)}.
        Estas alertas quedan solo como información: corregirlas ahora significaría rectificar la declaración.
      </div>
    );
  }
  const hoy = new Date().toLocaleDateString('sv-SE');
  const mesCerrado = hoy.slice(0, 7) > datos.periodo;
  if (!mesCerrado || !hayPendientes) return null;
  return (
    <div className="aviso-pendientes plazo mb-3">
      <strong>Tienes hasta el {diaMes(datos.plazoIva)}</strong> para corregir estos documentos antes de declarar el IVA de {nombreMes(datos.periodo)}.
    </div>
  );
}

export default function Alertas({ alertas, irADocumentos, irABuscar, rut, informativo = false }) {
  const [sucursal, setSucursal] = useState('');
  const [nivel, setNivel] = useState('documentos');

  const sucursales = useMemo(
    () => [...new Set(alertas.flatMap((a) => (a.sucursal ? a.sucursal.split(', ') : [])))].sort(),
    [alertas]
  );
  const visibles = alertas.filter(
    (a) => (!nivel || (nivel === 'documentos' ? esDeDocumento(a) : a.nivel === nivel)) && (!sucursal || (a.sucursal ?? '').split(', ').includes(sucursal))
  );

  if (!alertas.length) {
    return <div className="alert alert-success">Sin alertas: todos los documentos del periodo cuadran con el SII.</div>;
  }

  const verDocumento = (a) => a.folio != null && !a.folioHasta && !['SALTO_FOLIO', 'FOLIO_OTRO_MES', 'FOLIOS_FUERA_DE_SISGEN'].includes(a.codigo);
  const otras = nivel === 'documentos' ? alertas.filter((a) => !esDeDocumento(a) && (!sucursal || (a.sucursal ?? '').split(', ').includes(sucursal))).length : 0;

  return (
    <div className="card tarjeta">
      <div className="card-header d-flex flex-wrap gap-2 align-items-center">
        <span className="me-auto fw-semibold">
          {nivel === 'documentos'
            ? (informativo ? `${numero(visibles.length)} ${visibles.length === 1 ? 'aviso informativo' : 'avisos informativos'}` : `${numero(visibles.length)} por revisar`)
            : `${numero(visibles.length)} ${visibles.length === 1 ? 'alerta' : 'alertas'}`}
        </span>
        <select className="form-select form-select-sm w-auto" data-recorrido="alertas-filtro" value={nivel} onChange={(e) => setNivel(e.target.value)} aria-label="Nivel">
          <option value="documentos">Principales</option>
          <option value="">Todas las alertas</option>
          {Object.entries(NIVELES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {sucursales.length > 1 && (
          <select className="form-select form-select-sm w-auto" value={sucursal} onChange={(e) => setSucursal(e.target.value)} aria-label="Sucursal">
            <option value="">Todas las sucursales</option>
            {sucursales.map((s) => <option key={s}>{s}</option>)}
          </select>
        )}
      </div>
      {visibles.length === 0 && (
        <div className="card-body text-success" data-recorrido="alertas-vacio">Nada importante por revisar en este mes.</div>
      )}
      {visibles.length > 0 && <div className="table-responsive">
        <table className="table table-hover table-sm mb-0 align-middle tabla-docs tabla-revisar">
          <thead>
            <tr>
              <th>Tipo</th><th className="text-center">Folio</th><th>Sucursal</th><th className="text-end">Monto</th>
              <th>Qué pasa</th><th className="text-center" aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {visibles.map((a, i) => (
              <tr key={i} data-recorrido={i === 0 ? 'alertas-fila' : undefined}>
                <td className="small">{a.tipoNombre ?? SIGLA[a.tipoSii]}</td>
                <td className="tabla-num col-folio text-nowrap">{folioAlerta(a)}</td>
                <td className="small">{a.sucursal ?? <span className="text-secondary">—</span>}</td>
                <td className="tabla-num col-total text-nowrap">{a.monto != null ? pesos(a.monto) : ''}</td>
                <td title={a.motivo ?? ''}>
                  <span className={`badge text-bg-${informativo ? 'secondary' : COLOR_NIVEL[a.nivel]}`}>{fraseAlerta(a)}</span>
                  {a.motivo && !sinTextoExtra(a) && <div className="small text-secondary motivo-alerta mt-1">{motivoCorto(a.motivo)}</div>}
                  {a.respaldo?.encontrado && (
                    <div className="small">
                      <a href={urlDocumentoEnBlanco(rut, a.respaldo.tipoSisgen, a.folio)} target="_blank" rel="noopener">Ver qué llevaba ↗</a>
                    </div>
                  )}
                  {a.respaldo && !a.respaldo.encontrado && !a.republicar && (
                    <div className="small fw-semibold">Detalle no encontrado en ninguna tabla: eliminar</div>
                  )}
                </td>
                <td className="text-center">
                  {verDocumento(a) && (
                    <button className="btn btn-sm btn-outline-primary py-0" onClick={() => irADocumentos({ buscar: String(a.folio), tipo: String(a.tipoSii) })}>Ver</button>
                  )}
                  {a.codigo === 'FOLIO_OTRO_MES' && irABuscar && (
                    // Están en otro mes: se buscan en todo el historial (un folio o el rango de folios)
                    <button className="btn btn-sm btn-outline-primary py-0" onClick={() => irABuscar({ tipo: String(a.tipoSii), folio: a.folioHasta ? `${a.folio}-${a.folioHasta}` : String(a.folio) })}>Ver</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {otras > 0 && (
        <div className="card-footer small text-secondary">
          Además hay {numero(otras)} {otras === 1 ? 'aviso informativo' : 'avisos informativos'} (folios sin emitir, emitidos fuera de Sisgen o totales del mes
          pendientes). Muchas veces se deben a sucursales que aún no suben su información al portal.{' '}
          <button className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setNivel('')}>Ver todas las alertas</button>
        </div>
      )}
    </div>
  );
}
