// Estado de un documento tributario electrónico en el SII (servicio SOAP QueryEstDte, el mismo que usa
// la opción "actualizar estado" de Sisgen). Solo consulta: no envía ni modifica nada en el SII.
// Requiere el TOKEN de DTEWS (CrSeed/GetTokenFromSeed) y el RUT del titular del certificado.
import { soap, HOSTS, tag, desescapar, ErrorSii } from './autenticacion.js';

/** Códigos de respuesta del SII que describen el documento (los demás son errores de la consulta). */
export const CODIGOS_DTE = {
  DOK: 'Documento recibido por el SII; los datos coinciden',
  DNK: 'Documento recibido por el SII, pero los datos no coinciden',
  FAU: 'Documento no recibido por el SII',
  FNA: 'Documento no autorizado',
  FAN: 'Documento anulado',
  EMP: 'Empresa no autorizada a emitir documentos electrónicos',
  TMD: 'Existe una nota de débito que modifica el texto',
  TMC: 'Existe una nota de crédito que modifica el texto',
  MMD: 'Existe una nota de débito que modifica los montos',
  MMC: 'Existe una nota de crédito que modifica los montos',
  AND: 'Existe una nota de débito que lo anula',
  ANC: 'Existe una nota de crédito que lo anula',
};

/**
 * Traduce el código del SII al estado interno de docs_sii.
 *   DOK / TMD / TMC / MMD / MMC -> ACEPTADO (las notas que lo modifican se cuadran por separado)
 *   FAU -> NO_RECIBIDO · FAN / ANC / AND -> ANULADO · DNK / FNA / EMP -> REPARO con la glosa
 */
export function estadoDesdeQuery(codigo, glosa) {
  const texto = `${glosa || CODIGOS_DTE[codigo] || ''} (${codigo})`.trim();
  if (['DOK', 'TMD', 'TMC', 'MMD', 'MMC'].includes(codigo)) return { estado: 'ACEPTADO', motivo: codigo === 'DOK' ? null : `Consultado al SII: ${texto}` };
  if (codigo === 'FAU') return { estado: 'NO_RECIBIDO', motivo: `Consultado al SII: ${texto}` };
  if (['FAN', 'ANC', 'AND'].includes(codigo)) return { estado: 'ANULADO', motivo: `Consultado al SII: ${texto}` };
  return { estado: 'REPARO', motivo: `Consultado al SII: ${texto}` };
}

/**
 * @param {string} token TOKEN de DTEWS
 * @param {string} rutConsultante RUT del titular del certificado (12345678-9)
 * @param {{ rutEmisor, tipoSii, folio, fecha:'YYYY-MM-DD', monto, rutReceptor }} d
 * @returns {Promise<{ codigo:string|null, glosa:string|null, error:string|null }>}
 */
export async function consultarEstadoDte(token, rutConsultante, d, ambiente = 'produccion') {
  const [rc, dc] = rutConsultante.split('-');
  const [re, de] = d.rutEmisor.split('-');
  const [rr, dr] = (d.rutReceptor || '').split('-');
  const [a, m, dia] = d.fecha.split('-');
  const cuerpo = '<getEstDte>' +
    `<RutConsultante>${rc}</RutConsultante><DvConsultante>${dc.toUpperCase()}</DvConsultante>` +
    `<RutCompania>${re}</RutCompania><DvCompania>${de.toUpperCase()}</DvCompania>` +
    `<RutReceptor>${rr}</RutReceptor><DvReceptor>${(dr ?? '').toUpperCase()}</DvReceptor>` +
    `<TipoDte>${d.tipoSii}</TipoDte><FolioDte>${d.folio}</FolioDte>` +
    `<FechaEmisionDte>${dia}${m}${a}</FechaEmisionDte><MontoDte>${Math.round(d.monto)}</MontoDte>` +
    `<Token>${token}</Token></getEstDte>`;
  const resp = await soap(HOSTS[ambiente], 'QueryEstDte.jws', cuerpo);
  const interno = desescapar(tag(resp, 'getEstDteReturn') ?? resp);
  const codigo = tag(interno, 'ESTADO');
  const glosa = tag(interno, 'GLOSA_ESTADO');
  if (codigo && CODIGOS_DTE[codigo]) return { codigo, glosa, error: null };
  const err = [codigo, glosa, tag(interno, 'GLOSA_ERR')].filter(Boolean).join(' ');
  if (/token/i.test(err) || codigo === '001' || codigo === '002') throw new ErrorSii('QueryEstDte', `sesión inválida: ${err}`, interno.slice(0, 500));
  return { codigo: null, glosa: null, error: err || interno.slice(0, 200) };
}
