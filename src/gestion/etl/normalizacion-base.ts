// Normalización para comparar el Excel contra la base (simulacro). El alta (CrearClienteF0Dto) guarda
// estado civil, sexo y confirmaciones con los valores del enum en minúsculas: 'soltero', 'hombre',
// 'si' | 'no' | 'por_confirmar'. El validador de la ETL produce esos mismos valores, pero una base con
// datos de otras cargas puede traer 'Soltero (a)', 'Sí', 'H' o 'Masculino'. Ambos lados se llevan a la
// convención del alta antes de comparar para no inventar diferencias. Un valor que no se reconoce se deja
// tal cual (sin acentos ni mayúsculas): si no coincide con el otro lado, la diferencia es real.
const limpio = (valor: string): string =>
  valor
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\(\s*[a-z]\s*\)/g, '') // "(a)" de "Soltero (a)"
    .replace(/[_\s]+/g, ' ')
    .trim();

const texto = (valor: unknown): string | null =>
  typeof valor === 'string' && valor.trim() !== '' ? limpio(valor) : null;

const ESTADO_CIVIL: Record<string, string> = {
  soltero: 'soltero',
  soltera: 'soltero',
  casado: 'casado',
  casada: 'casado',
  divorciado: 'divorciado',
  divorciada: 'divorciado',
  viudo: 'viudo',
  viuda: 'viudo',
  concubinato: 'concubinato',
  'union libre': 'concubinato',
};

// En una CURP la M es mujer, y así la lee la ETL (sexoDeCurp).
const SEXO: Record<string, string> = {
  hombre: 'hombre',
  h: 'hombre',
  masculino: 'hombre',
  mujer: 'mujer',
  m: 'mujer',
  f: 'mujer',
  femenino: 'mujer',
};

const CONFIRMACION: Record<string, string> = {
  si: 'si',
  s: 'si',
  no: 'no',
  n: 'no',
  'por confirmar': 'por_confirmar',
};

const mapear = (tabla: Record<string, string>, valor: unknown) => {
  const t = texto(valor);
  return t === null ? null : (tabla[t] ?? t);
};

export const normalizarEstadoCivil = (v: unknown) => mapear(ESTADO_CIVIL, v);
export const normalizarSexo = (v: unknown) => mapear(SEXO, v);
export const normalizarConfirmacion = (v: unknown) => mapear(CONFIRMACION, v);
