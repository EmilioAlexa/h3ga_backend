// Catálogo de tipos de documento que se puede elegir al añadir un documento al expediente: las 47 filas de documento de la matriz
// documental (Excel «Matriz documental»), en el orden del Excel y por grupo. Los ids son los de la tabla tipo_documento (la migración
// 20261214120000_catalogo_tipos_documento_matriz renombra los equivalentes y agrega el resto). La tabla conserva además tipos antiguos
// que NO están aquí (ids 7, 10, 11, 12, 14, 16 y 17): siguen existiendo para los documentos ya subidos, pero no se pueden elegir.
export type GrupoTipoDocumento = 'cliente' | 'oficial' | 'h3ga';

export interface TipoDocumentoCatalogo {
  id: number;
  grupo: GrupoTipoDocumento;
  nombre: string;
}

export const ETIQUETA_GRUPO: Record<GrupoTipoDocumento, string> = {
  cliente: 'Documentos cliente',
  oficial: 'Documentos oficiales del IMSS / ISSSTE / AFORE / OTROS',
  h3ga: 'Documentos H3GA',
};

export const CATALOGO_TIPOS_DOCUMENTO: readonly TipoDocumentoCatalogo[] = [
  { id: 1, grupo: 'cliente', nombre: 'Acta de nacimiento certificada' },
  { id: 2, grupo: 'cliente', nombre: 'CURP actualizada' },
  { id: 3, grupo: 'cliente', nombre: 'Identificación oficial vigente (INE)' },
  { id: 5, grupo: 'cliente', nombre: 'RFC / constancia de situación fiscal' },
  { id: 4, grupo: 'cliente', nombre: 'Comprobante de domicilio reciente' },
  { id: 18, grupo: 'cliente', nombre: 'Número de Seguridad Social (NSS) / constancia (uno por cada número que tenga)' },
  { id: 19, grupo: 'cliente', nombre: 'Acta de matrimonio / constancia concubinato' },
  { id: 20, grupo: 'cliente', nombre: 'Actas de nacimiento de beneficiarios' },
  { id: 21, grupo: 'cliente', nombre: 'Comprobante de domicilio (dueño de la casa)' },
  { id: 6, grupo: 'cliente', nombre: 'Constancia de semanas cotizadas IMSS' },
  { id: 9, grupo: 'cliente', nombre: 'Historial laboral /contratos laborales/ fechas de alta y baja' },
  { id: 13, grupo: 'cliente', nombre: 'Recibos de nómina / talones de pago/hojas liquidación-finiquito' },
  { id: 22, grupo: 'cliente', nombre: 'Hojas únicas de servicios ISSSTE /Historial laboral ISSSTE' },
  { id: 8, grupo: 'cliente', nombre: 'Estado de cuenta AFORE reciente' },
  { id: 23, grupo: 'cliente', nombre: 'Estados de cuenta bancarios / CLABE a nombre del titular' },
  { id: 24, grupo: 'cliente', nombre: 'Comprobantes SAR 92: SAR-02, SAR-03, SAR-04, banco o talones' },
  { id: 25, grupo: 'cliente', nombre: 'Resolución de pensión' },
  { id: 26, grupo: 'cliente', nombre: 'Negativa de pensión emitida por IMSS/ISSSTE' },
  { id: 27, grupo: 'cliente', nombre: 'Constancia de baja del régimen obligatorio/aviso de baja del IMSS' },
  { id: 28, grupo: 'cliente', nombre: 'Documentos que acrediten identidad divergente / homonimia/familiar fallecido' },
  { id: 29, grupo: 'cliente', nombre: 'Acta de defunción' },
  { id: 30, grupo: 'cliente', nombre: 'Poder notarial / carta poder / acreditación de representación' },
  { id: 31, grupo: 'cliente', nombre: 'Dictámenes, laudos, sentencias y constancias de notificación' },
  { id: 32, grupo: 'cliente', nombre: 'E.firma / archivos .cer, .key y contraseña (cuando el trámite digital lo exige)' },
  { id: 33, grupo: 'cliente', nombre: 'Expediente Electrónico Único del ISSSTE' },
  { id: 34, grupo: 'cliente', nombre: 'Expediente de identificación AFORE' },
  { id: 35, grupo: 'oficial', nombre: 'Presupuesto inicial de mejora' },
  { id: 36, grupo: 'oficial', nombre: 'Carta bajo protesta sobre mejoras / mano de obra' },
  { id: 37, grupo: 'oficial', nombre: 'Fotografías de la vivienda' },
  { id: 38, grupo: 'oficial', nombre: 'Líneas de captura' },
  { id: 39, grupo: 'oficial', nombre: 'SolIcitud de corrección de datos (IMSS-OS-012)' },
  { id: 40, grupo: 'oficial', nombre: 'Constancia de periodos reconocidos IMSS/ISSSTE' },
  { id: 15, grupo: 'oficial', nombre: 'Certificación de regularización de datos personales' },
  { id: 41, grupo: 'oficial', nombre: 'Solicitud de unificación de cuentas' },
  { id: 42, grupo: 'oficial', nombre: 'Solicitud de disposición de recursos' },
  { id: 43, grupo: 'oficial', nombre: 'Carta libranza' },
  { id: 44, grupo: 'oficial', nombre: 'Cuestionario de perfil financiero' },
  { id: 45, grupo: 'oficial', nombre: 'Cuestionario de salud' },
  { id: 46, grupo: 'h3ga', nombre: 'Documento de diagnóstico inicial' },
  { id: 47, grupo: 'h3ga', nombre: 'Documento de diagnóstico especializado' },
  { id: 48, grupo: 'h3ga', nombre: 'Proyección pensionaria' },
  { id: 49, grupo: 'h3ga', nombre: 'Contrato' },
  { id: 50, grupo: 'h3ga', nombre: 'Pagaré' },
  { id: 51, grupo: 'h3ga', nombre: 'Comprobante de pago de servicios H3GA' },
  { id: 52, grupo: 'h3ga', nombre: 'Comprobante despósito bancario' },
  { id: 53, grupo: 'h3ga', nombre: 'Escrito libre del cliente' },
  { id: 54, grupo: 'h3ga', nombre: 'Formato interno Modalidad 10' },
];

export const NOMBRES_CATALOGO: readonly string[] = CATALOGO_TIPOS_DOCUMENTO.map((t) => t.nombre);
