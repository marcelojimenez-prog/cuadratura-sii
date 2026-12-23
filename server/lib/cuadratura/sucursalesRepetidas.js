// La misma sucursal conectada dos veces al portal (p. ej. el agente se instaló de más y quedó con otro nombre):
// sus documentos llegan por las dos y cada folio parecería "usado dos veces". Si casi todos los documentos de
// una sucursal están IDÉNTICOS en otra (mismo tipo, folio, fecha y monto), se cuentan una sola vez.

const MINIMO_IDENTICOS = 5; // con menos no hay seguridad: se mantienen las alertas folio por folio
const PARTE_IDENTICA = 0.9; // de los documentos de la sucursal más chica

const claveDoc = (d) => `${d.tipo_sii}-${d.folio}`;
const idSucursal = (d) => d.sucursal_id ?? d.sucursal;
const identicos = (a, b) => a.fecha === b.fecha && Math.round(a.total ?? 0) === Math.round(b.total ?? 0);

/**
 * Quita de `docs` las copias idénticas de las sucursales repetidas. Lo que no es idéntico (mismo folio con otro
 * monto o fecha, o un documento que solo está en la copia) se deja: eso sí hay que revisarlo.
 * @param {Set} activas ids de las sucursales con su agente activo (se conserva esa, no la desactivada)
 * @returns {{ docs, repetidas: [{ id, sucursal, original, documentos }] }}
 */
export function quitarSucursalesRepetidas(docs, activas = new Set()) {
  const porFolio = new Map();
  const sucursales = new Map(); // id -> { id, nombre, n, leida }
  for (const d of docs) {
    if (!d.tipo_sii) continue;
    const id = idSucursal(d);
    if (!sucursales.has(id)) sucursales.set(id, { id, nombre: d.sucursal, n: 0, leida: '' });
    const s = sucursales.get(id);
    s.n++;
    if ((d.importado_en ?? '') > s.leida) s.leida = d.importado_en;
    const k = claveDoc(d);
    if (porFolio.has(k)) porFolio.get(k).push(d); else porFolio.set(k, [d]);
  }
  // Documentos idénticos entre cada par de sucursales
  const pares = new Map();
  for (const lista of porFolio.values()) {
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        const [a, b] = [idSucursal(lista[i]), idSucursal(lista[j])];
        if (a === b || !identicos(lista[i], lista[j])) continue;
        const par = pares.has(`${b}|${a}`) ? `${b}|${a}` : `${a}|${b}`;
        if (!pares.has(par)) pares.set(par, { a, b, n: 0 });
        pares.get(par).n++;
      }
    }
  }
  const copiaDe = new Map(); // id de la copia -> id de la que se conserva
  for (const { a, b, n } of [...pares.values()].sort((x, y) => y.n - x.n)) {
    const [sa, sb] = [sucursales.get(a), sucursales.get(b)];
    if (n < MINIMO_IDENTICOS || n < Math.min(sa.n, sb.n) * PARTE_IDENTICA) continue;
    if (copiaDe.has(a) || copiaDe.has(b)) continue;
    // Se conserva la que tiene el agente activo; si no se distinguen, la más completa y la leída más recientemente
    const orden = (activas.has(b) - activas.has(a)) || sb.n - sa.n || sb.leida.localeCompare(sa.leida) || String(a).localeCompare(String(b));
    if (orden <= 0) copiaDe.set(b, a); else copiaDe.set(a, b);
  }
  if (!copiaDe.size) return { docs, repetidas: [] };

  const quitados = new Map();
  const quedan = docs.filter((d) => {
    const id = idSucursal(d);
    const original = d.tipo_sii ? copiaDe.get(id) : undefined;
    if (original === undefined || !porFolio.get(claveDoc(d)).some((o) => idSucursal(o) === original && identicos(o, d))) return true;
    quitados.set(id, (quitados.get(id) ?? 0) + 1);
    return false;
  });
  return {
    docs: quedan,
    repetidas: [...copiaDe].map(([id, original]) => ({
      id, sucursal: sucursales.get(id).nombre, original: sucursales.get(original).nombre, documentos: quitados.get(id) ?? 0,
    })),
  };
}

/** Un solo aviso por sucursal repetida, en vez de una alerta por folio. */
export const alertaRepetida = (r) => ({
  nivel: 'baja', codigo: 'SUCURSAL_REPETIDA', titulo: 'Sucursal repetida', tipoSii: null, tipoNombre: 'Sucursal',
  folio: null, sucursal: r.sucursal, documentos: r.documentos,
  motivo: `Sus ${r.documentos.toLocaleString('es-CL')} documentos son los mismos de ${r.original}: se cuentan una sola vez`,
});
