import { useEffect, useState } from 'react';
import { api, pesos, fecha, formatoRut } from '../util.js';

const SIGLA = { 33: 'FE', 34: 'FX' };
const ESTADO_CESION = {
  por_enviar: ['text-bg-warning', 'Esperando envío al SII'],
  enviada: ['text-bg-info', 'Enviada al SII'],
  aceptada: ['text-bg-success', 'Cedida'],
  rechazada: ['text-bg-danger', 'Cesión rechazada'],
};
const DECLARACION = 'Se declara bajo juramento que la factura cedida corresponde a mercaderías entregadas o servicios prestados, '
  + 'y que el acuse de recibo que respalda la cesión acredita su recepción por el deudor (Ley 19.983).';

const enDias = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/**
 * Ceder documentos (factoring): lista las facturas de la razón social con su estado y, en las que se pueden
 * ceder, un botón que abre el formulario de cesión (como la pantalla "Cesión" de Sisgen).
 */
export default function CederDocumentos({ empresas, rutInicial = '' }) {
  const [rut, setRut] = useState(empresas.length === 1 ? empresas[0].rut : rutInicial);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [folio, setFolio] = useState('');
  const [cediendo, setCediendo] = useState(null);
  const [aviso, setAviso] = useState(null);

  const cargar = (f = folio) => {
    if (!rut) return;
    setError(null);
    api(`/api/ceder/${encodeURIComponent(rut)}${f ? `?folio=${encodeURIComponent(f)}` : ''}`).then(setDatos).catch((e) => setError(e.message));
  };
  useEffect(() => { setDatos(null); setFolio(''); cargar(''); }, [rut]); // eslint-disable-line react-hooks/exhaustive-deps

  const anular = (c) => {
    if (!window.confirm('¿Anular esta cesión? Todavía no se ha enviado al SII.')) return;
    api(`/api/ceder/${encodeURIComponent(rut)}/${c.id}`, { metodo: 'DELETE' }).then(() => cargar()).catch((e) => window.alert(e.message));
  };

  return (
    <>
      <h1 className="h4 mb-1">Ceder documentos</h1>
      <p className="text-secondary small mb-3" data-recorrido="ceder-intro" style={{ maxWidth: '46rem' }}>
        Cede tus facturas a un factoring. Solo se pueden ceder las facturas que el SII tiene aceptadas.
        La cesión se firma con el certificado digital de tu empresa y se envía al SII; una vez aceptada, no se puede deshacer.
      </p>

      {empresas.length > 1 && (
        <div className="mb-3" style={{ maxWidth: '32rem' }} data-recorrido="ceder-razon">
          <label className="form-label small mb-1" htmlFor="ceder-rut">Razón social</label>
          <select id="ceder-rut" className="form-select" value={rut} onChange={(e) => setRut(e.target.value)}>
            <option value="">Elige la razón social…</option>
            {empresas.map((e) => <option key={e.rut} value={e.rut}>{e.razonSocial} · {formatoRut(e.rut)}</option>)}
          </select>
        </div>
      )}

      {aviso && <div className="alert alert-success py-2">{aviso}</div>}
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {!rut && <div className="text-secondary">Elige una razón social para ver sus facturas.</div>}
      {rut && !datos && !error && <div className="text-secondary">Cargando…</div>}

      {rut && datos && (
        <>
          <form className="d-flex gap-2 mb-2 flex-wrap" style={{ maxWidth: '32rem' }} onSubmit={(e) => { e.preventDefault(); cargar(); }}>
            <input className="form-control form-control-sm w-auto" inputMode="numeric" placeholder="Buscar por folio" aria-label="Folio"
              value={folio} onChange={(e) => setFolio(e.target.value.replace(/\D/g, ''))} />
            <button type="submit" className="btn btn-sm btn-outline-secondary">Buscar</button>
            {folio && <button type="button" className="btn btn-sm btn-link" onClick={() => { setFolio(''); cargar(''); }}>Ver las últimas</button>}
          </form>
          <div className="small text-secondary mb-2">
            {folio ? `Factura N° ${Number(folio).toLocaleString('es-CL')}` : 'Facturas de los últimos 4 meses'}
          </div>

          {datos.facturas.length === 0
            ? <div className="alert alert-light border">No hay facturas {folio ? 'con ese folio' : 'en los últimos 4 meses'}.</div>
            : (
              <div className="card tarjeta">
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead>
                      <tr><th>Documento</th><th>Fecha</th><th>Cliente</th><th className="text-end">Total</th><th>Estado</th><th /></tr>
                    </thead>
                    <tbody>
                      {datos.facturas.map((f, i) => (
                        <tr key={`${f.tipoSii}-${f.folio}`} data-recorrido={i === 0 ? 'ceder-fila' : undefined}>
                          <td className="text-nowrap fw-semibold">{SIGLA[f.tipoSii]} N° {f.folio.toLocaleString('es-CL')}
                            {f.sucursal && <div className="small text-secondary fw-normal">{f.sucursal}</div>}</td>
                          <td className="text-nowrap">{fecha(f.fecha)}</td>
                          <td>{f.receptor ?? '—'}<div className="small text-secondary">{formatoRut(f.rutReceptor)}</div></td>
                          <td className="text-end text-nowrap">{pesos(f.total)}</td>
                          <td className="small">
                            {f.cesion ? (
                              <>
                                <span className={`badge ${ESTADO_CESION[f.cesion.estado]?.[0] ?? 'text-bg-secondary'}`}>{ESTADO_CESION[f.cesion.estado]?.[1] ?? f.cesion.estado}</span>
                                <div className="text-secondary">{f.cesion.cesionario} · {pesos(f.cesion.monto)}</div>
                                {f.cesion.resultado && <div className="text-danger">{f.cesion.resultado}</div>}
                              </>
                            ) : f.cedible ? <span className="text-success">Se puede ceder</span>
                              : <span className="text-secondary">{f.motivo}</span>}
                          </td>
                          <td className="text-end text-nowrap">
                            {f.cedible && <button type="button" className="btn btn-sm btn-primary boton-marca" onClick={() => { setAviso(null); setCediendo(f); }}>Ceder</button>}
                            {f.cesion?.estado === 'por_enviar' && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => anular(f.cesion)}>Anular</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </>
      )}

      {cediendo && (
        <FormularioCesion rut={rut} factura={cediendo} cesionarios={datos?.cesionarios ?? []} correo={datos?.correo}
          alCerrar={() => setCediendo(null)}
          alCeder={() => {
            setAviso(`La cesión de la ${SIGLA[cediendo.tipoSii]} N° ${cediendo.folio.toLocaleString('es-CL')} quedó registrada. El agente de tu empresa la firmará y la enviará al SII.`);
            setCediendo(null);
            cargar();
          }} />
      )}
    </>
  );
}

function FormularioCesion({ rut, factura, cesionarios, correo, alCerrar, alCeder }) {
  const [f, setF] = useState({
    rut: '', razonSocial: '', direccion: '', correoFactoring: '',
    monto: String(Math.round(factura.total ?? 0)), vencimiento: enDias(30),
    correoCedente: correo ?? '', correoDeudor: '', otrasCondiciones: '', declaracion: false,
  });
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState(null);
  const cambiar = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const elegir = (rutCes) => {
    const c = cesionarios.find((x) => x.rut === rutCes);
    if (c) setF({ ...f, rut: formatoRut(c.rut), razonSocial: c.razonSocial, direccion: c.direccion, correoFactoring: c.correo });
  };

  const enviar = (e) => {
    e.preventDefault();
    if (!window.confirm(`¿Ceder la ${SIGLA[factura.tipoSii]} N° ${factura.folio.toLocaleString('es-CL')} a ${f.razonSocial} por ${pesos(Number(f.monto))}?\n\nUna vez aceptada por el SII, la cesión no se puede deshacer.`)) return;
    setEnviando(true); setError(null);
    api(`/api/ceder/${encodeURIComponent(rut)}`, {
      metodo: 'POST',
      cuerpo: {
        tipoSii: factura.tipoSii, folio: factura.folio, monto: Number(f.monto), vencimiento: f.vencimiento,
        cesionario: { rut: f.rut, razonSocial: f.razonSocial, direccion: f.direccion, correo: f.correoFactoring },
        correoCedente: f.correoCedente, correoDeudor: f.correoDeudor, otrasCondiciones: f.otrasCondiciones, declaracion: f.declaracion,
      },
    }).then(alCeder).catch((err) => { setError(err.message); setEnviando(false); });
  };

  return (
    <div className="modal d-block" tabIndex={-1} role="dialog" aria-modal="true" style={{ background: 'rgba(0,0,0,.35)' }}>
      <div className="modal-dialog modal-lg modal-dialog-scrollable">
        <form className="modal-content" onSubmit={enviar}>
          <div className="modal-header">
            <h2 className="modal-title h5">Ceder {SIGLA[factura.tipoSii]} N° {factura.folio.toLocaleString('es-CL')}</h2>
            <button type="button" className="btn-close" aria-label="Cerrar" onClick={alCerrar} />
          </div>
          <div className="modal-body">
            <div className="small text-secondary mb-3">
              {factura.receptor} · {fecha(factura.fecha)} · Total {pesos(factura.total)}
            </div>

            <h3 className="h6">Factoring (cesionario)</h3>
            {cesionarios.length > 0 && (
              <select className="form-select form-select-sm mb-2" defaultValue="" onChange={(e) => elegir(e.target.value)} aria-label="Factoring usado antes">
                <option value="">Elegir un factoring usado antes…</option>
                {cesionarios.map((c) => <option key={c.rut} value={c.rut}>{c.razonSocial} · {formatoRut(c.rut)}</option>)}
              </select>
            )}
            <div className="row g-2 mb-3">
              <div className="col-sm-4"><label className="form-label small mb-1">RUT</label>
                <input className="form-control" required value={f.rut} onChange={cambiar('rut')} placeholder="76.123.456-7" /></div>
              <div className="col-sm-8"><label className="form-label small mb-1">Razón social</label>
                <input className="form-control" required maxLength={100} value={f.razonSocial} onChange={cambiar('razonSocial')} /></div>
              <div className="col-sm-7"><label className="form-label small mb-1">Dirección</label>
                <input className="form-control" required maxLength={80} value={f.direccion} onChange={cambiar('direccion')} /></div>
              <div className="col-sm-5"><label className="form-label small mb-1">Correo</label>
                <input className="form-control" type="email" required value={f.correoFactoring} onChange={cambiar('correoFactoring')} /></div>
            </div>

            <h3 className="h6">Cesión</h3>
            <div className="row g-2 mb-3">
              <div className="col-sm-4"><label className="form-label small mb-1">Monto cedido</label>
                <input className="form-control" inputMode="numeric" required value={f.monto} onChange={(e) => setF({ ...f, monto: e.target.value.replace(/\D/g, '') })} /></div>
              <div className="col-sm-4"><label className="form-label small mb-1">Vencimiento</label>
                <input className="form-control" type="date" required value={f.vencimiento} onChange={cambiar('vencimiento')} /></div>
              <div className="col-sm-4"><label className="form-label small mb-1">Correo del deudor <span className="text-secondary">(opcional)</span></label>
                <input className="form-control" type="email" value={f.correoDeudor} onChange={cambiar('correoDeudor')} /></div>
              <div className="col-sm-6"><label className="form-label small mb-1">Tu correo de contacto</label>
                <input className="form-control" type="email" required value={f.correoCedente} onChange={cambiar('correoCedente')} /></div>
              <div className="col-12"><label className="form-label small mb-1">Otras condiciones <span className="text-secondary">(opcional)</span></label>
                <textarea className="form-control" rows={2} maxLength={250} value={f.otrasCondiciones} onChange={cambiar('otrasCondiciones')} /></div>
            </div>

            <div className="form-check">
              <input className="form-check-input" type="checkbox" id="ces-declaracion" checked={f.declaracion} onChange={cambiar('declaracion')} required />
              <label className="form-check-label small" htmlFor="ces-declaracion">{DECLARACION}</label>
            </div>
            {error && <div className="alert alert-danger py-2 mt-3 mb-0">{error}</div>}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" onClick={alCerrar}>Cancelar</button>
            <button type="submit" className="btn btn-primary boton-marca" disabled={enviando}>{enviando ? 'Guardando…' : 'Ceder factura'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
