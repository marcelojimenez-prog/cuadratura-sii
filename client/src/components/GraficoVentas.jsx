import { useState } from 'react';
import { pesos, numero, nombrePeriodo } from '../util.js';

const MES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const mesCorto = (p) => MES_CORTO[Number(p.slice(5, 7)) - 1];

// Montos cortos para el eje: $48 M, $850 mil
const corto = (n) => (n === 0 ? '$0' : Math.abs(n) >= 1e6 ? `$${numero(Math.round(n / 1e6))} M` : `$${numero(Math.round(n / 1e3))} mil`);

// Marcas "redondas" del eje: hasta 6 tramos de 1, 2, 2,5 o 5 por potencia de 10
function marcasEje(max) {
  if (max <= 0) return [0, 1];
  const bruto = max / 5;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const paso = [1, 2, 2.5, 5, 10].map((f) => f * pot).find((v) => v >= bruto);
  return Array.from({ length: Math.ceil(max / paso) + 1 }, (_, i) => i * paso);
}

/** Todas las razones sociales juntas: los 12 meses que terminan en el mes más reciente de cualquiera de ellas. */
function sumarRazones(razones) {
  const porMes = new Map();
  for (const r of razones) {
    for (const m of r.meses) {
      const t = porMes.get(m.periodo) ?? { periodo: m.periodo, monto: 0, documentos: 0 };
      t.monto += m.monto;
      t.documentos += m.documentos;
      porMes.set(m.periodo, t);
    }
  }
  return [...porMes.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)).slice(-12);
}

/**
 * Ventas de los últimos 12 meses (según Sisgen) de una razón social del cliente: una columna por mes, la del
 * mes elegido destacada. Arriba, lo vendido ese mes contra el anterior, el promedio mensual y los documentos del mes.
 * Con varias razones sociales se elige cuál ver (parte por la que más vende) o todas juntas.
 * @param {{ razones: Array<{ rut, razonSocial, meses: Array<{ periodo, monto, documentos }> }> }} props
 */
export default function GraficoVentas({ razones }) {
  const [sobre, setSobre] = useState(null);
  const [elegida, setElegida] = useState(null);
  if (!razones?.length) return null;
  const total = (r) => r.meses.reduce((s, m) => s + m.monto, 0);
  const lista = [...razones].sort((a, b) => total(b) - total(a));
  const sel = elegida === 'todas' ? 'todas' : lista.find((r) => r.rut === elegida)?.rut ?? lista[0].rut;
  const ventas = sel === 'todas' ? sumarRazones(lista) : lista.find((r) => r.rut === sel).meses;
  const actual = ventas[ventas.length - 1];
  const anterior = ventas[ventas.length - 2];
  // El mes de hoy va a medias: no se compara con el anterior completo ni entra al promedio
  const hoy = new Date();
  const enCurso = actual.periodo === `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  const conVenta = ventas.filter((v) => v.monto > 0 && !(enCurso && v === actual));
  const promedio = conVenta.length ? conVenta.reduce((s, v) => s + v.monto, 0) / conVenta.length : 0;
  const variacion = !enCurso && anterior?.monto > 0 ? ((actual.monto - anterior.monto) / anterior.monto) * 100 : null;
  const marcas = marcasEje(Math.max(...ventas.map((v) => v.monto)));
  const tope = marcas[marcas.length - 1];
  const detalle = sobre != null ? ventas[sobre] : null;

  return (
    <div className="card tarjeta mb-4">
      <div className="card-body">
        {lista.length > 1 && (
          <div className="d-flex flex-wrap align-items-center gap-2 mb-3" data-recorrido="ventas-de">
            <label htmlFor="ventas-razon" className="small text-secondary mb-0">Ventas de</label>
            <select id="ventas-razon" className="form-select form-select-sm w-auto mw-100" value={sel}
              onChange={(e) => { setElegida(e.target.value); setSobre(null); }}>
              {lista.map((r) => <option key={r.rut} value={r.rut}>{r.razonSocial}</option>)}
              <option value="todas">Todas las razones sociales</option>
            </select>
          </div>
        )}
        <div className="row g-3 mb-3" data-recorrido="cifras">
          <div className="col-12 col-md-4">
            <div className="etiqueta-chica">Vendido en {nombrePeriodo(actual.periodo).toLowerCase()}</div>
            <div className="fs-4 fw-semibold cifra">{pesos(actual.monto)}</div>
            {enCurso && <div className="small text-secondary">mes en curso, al día {hoy.getDate()}</div>}
            {variacion != null && (
              <div className={`small ${variacion >= 0 ? 'text-success' : 'text-danger'}`}>
                {variacion >= 0 ? '▲' : '▼'} {numero(Math.abs(Math.round(variacion * 10) / 10))}% vs {nombrePeriodo(anterior.periodo).split(' ')[0].toLowerCase()}
              </div>
            )}
          </div>
          <div className="col-6 col-md-4">
            <div className="etiqueta-chica">Promedio mensual</div>
            <div className="fs-4 fw-semibold cifra">{pesos(promedio)}</div>
            <div className="small text-secondary">{enCurso ? 'últimos 11 meses cerrados' : 'últimos 12 meses'}</div>
          </div>
          <div className="col-6 col-md-4">
            <div className="etiqueta-chica">Documentos del mes</div>
            <div className="fs-4 fw-semibold cifra">{numero(actual.documentos)}</div>
            <div className="small text-secondary">facturas, boletas y notas</div>
          </div>
        </div>

        <div className="grafico-ventas" data-recorrido="grafico" role="img"
          aria-label={`Ventas de los últimos 12 meses. ${ventas.map((v) => `${nombrePeriodo(v.periodo)}: ${pesos(v.monto)}`).join('; ')}`}>
          <div className="eje">
            {marcas.slice().reverse().map((m) => <span key={m}>{corto(m)}</span>)}
          </div>
          <div className="area" onMouseLeave={() => setSobre(null)}>
            {marcas.map((m) => <div key={m} className="guia" style={{ bottom: `${(m / tope) * 100}%` }} />)}
            {ventas.map((v, i) => (
              <div key={v.periodo} className={`columna ${i === ventas.length - 1 ? 'actual' : ''} ${enCurso && i === ventas.length - 1 ? 'en-curso' : ''} ${sobre === i ? 'sobre' : ''}`}
                onMouseEnter={() => setSobre(i)} onClick={() => setSobre(i)}>
                <div className="barra" style={{ height: `${(Math.max(v.monto, 0) / tope) * 100}%` }} />
                <span className="mes">{mesCorto(v.periodo)}</span>
              </div>
            ))}
            {detalle && (
              <div className="globo" style={{ left: `${((sobre + 0.5) / ventas.length) * 100}%` }}>
                <div className="fw-semibold">{nombrePeriodo(detalle.periodo)}{enCurso && sobre === ventas.length - 1 ? ' (en curso)' : ''}</div>
                <div>{pesos(detalle.monto)}</div>
                <div className="text-secondary">{numero(detalle.documentos)} documentos</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
