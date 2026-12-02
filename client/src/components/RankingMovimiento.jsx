import { formatoRut, numero, pesos, nombrePeriodo } from '../util.js';

/**
 * Razones sociales ordenadas por movimiento: documentos de Sisgen de su último mes, sumando las
 * sucursales que tienen agente. `agentes` es la lista de /api/admin/agentes.
 */
export function calcularRanking(agentes) {
  const porRut = new Map();
  for (const a of agentes ?? []) {
    if (!a.rut) continue;
    const r = porRut.get(a.rut) ?? { rut: a.rut, razonSocial: a.razonSocial, cliente: a.cliente, documentos: 0, monto: 0, periodo: null, agentes: 0 };
    r.agentes += 1;
    if (a.movimiento) {
      r.documentos += a.movimiento.documentos;
      r.monto += a.movimiento.monto;
      if (!r.periodo || a.movimiento.periodo > r.periodo) r.periodo = a.movimiento.periodo;
    }
    porRut.set(a.rut, r);
  }
  return [...porRut.values()].sort((x, y) => y.documentos - x.documentos);
}

/** Lista del ranking (las primeras `top`), cada fila es un acceso directo: alElegir(razon). */
export default function RankingMovimiento({ ranking, top = 5, alElegir }) {
  if (!ranking.length) return <div className="alert alert-light border mb-0">Aún no hay movimiento registrado.</div>;
  const maximo = ranking[0].documentos;
  return (
    <div className="ranking-agentes">
      {ranking.slice(0, top).map((r, i) => (
        <button key={r.rut} type="button" className="ranking-item" onClick={() => alElegir(r)}>
          <span className="ranking-posicion">{i + 1}</span>
          <span className="ranking-cuerpo">
            <strong>{r.razonSocial}</strong>
            <small>{r.cliente} · RUT {formatoRut(r.rut)}</small>
            <span className="ranking-barra" aria-hidden="true">
              <span style={{ width: `${maximo ? Math.max(4, (r.documentos / maximo) * 100) : 0}%` }} />
            </span>
          </span>
          <span className="ranking-cifras">
            <strong>{numero(r.documentos)}</strong>
            <small>documentos{r.periodo ? ` · ${nombrePeriodo(r.periodo)}` : ''}</small>
            <small>{pesos(r.monto)} · {r.agentes} {r.agentes === 1 ? 'agente' : 'agentes'}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
