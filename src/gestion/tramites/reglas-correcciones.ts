import { CURP_FORMATO, FechaCalendario, NacimientoNoFuturo, RFC_FORMATO } from '../../clientes/dto/cliente-validaciones';

// Qué correcciones F2 modifican el expediente (clientes) cuando la etapa 2 se finaliza: CURP, RFC,
// fecha de nacimiento, sexo y nombre. Las demás (Acta, AFORE, Actualización IMSS, Otro, Domicilio, INE, Unificación de NSS) solo
// registran el trámite. Se identifican por el nombre del catálogo `tipo_correccion`. Aquí solo se valida que `dato_correcto` sea
// utilizable: así el expediente nunca recibirá un dato malo cuando se aplique.
export type ColumnaCorregible = 'curp' | 'rfc' | 'fecha_nacimiento' | 'sexo' | 'nombre';

const COLUMNA_POR_TIPO: Readonly<Record<string, ColumnaCorregible>> = {
  'Corrección de CURP': 'curp',
  'Corrección de RFC': 'rfc',
  'Corrección de Fecha o Lugar de Nacimiento': 'fecha_nacimiento',
  'Corrección de Sexo / Género': 'sexo',
  'Corrección de Nombre y/o Apellidos': 'nombre',
};

const fechaCalendario = new FechaCalendario();
const nacimientoNoFuturo = new NacimientoNoFuturo();

export function columnaDeCorreccion(nombreTipo: string): ColumnaCorregible | undefined {
  // hasOwn: un nombre como "constructor" no debe resolver a algo del prototipo.
  return Object.hasOwn(COLUMNA_POR_TIPO, nombreTipo) ? COLUMNA_POR_TIPO[nombreTipo] : undefined;
}

// Mensaje de error si `dato` no sirve como dato_correcto del tipo; null si es válido. Los tipos que actualizan el expediente lo
// exigen (con texto, sin contar espacios) y validan su formato con las mismas reglas que el alta del cliente (CURP_FORMATO,
// RFC_FORMATO y FechaCalendario).
export function errorDeDatoCorrecto(nombreTipo: string, dato?: string | null): string | null {
  const columna = columnaDeCorreccion(nombreTipo);
  if (!columna) return null;
  const valor = dato?.trim();
  if (!valor) return `dato_correcto es obligatorio en "${nombreTipo}".`;
  switch (columna) {
    case 'curp':
      return CURP_FORMATO.test(valor) ? null : 'dato_correcto no tiene el formato de una CURP.';
    case 'rfc':
      return RFC_FORMATO.test(valor) ? null : 'dato_correcto no tiene el formato de un RFC.';
    case 'fecha_nacimiento':
      return fechaCalendario.validate(valor) ? null : 'dato_correcto debe ser una fecha real AAAA-MM-DD.';
    case 'sexo':
      return valor === 'hombre' || valor === 'mujer' ? null : 'dato_correcto debe ser "hombre" o "mujer".';
    case 'nombre':
      return null;
  }
}

// Valor que se copia al expediente (clientes) al finalizar la etapa 2, o null si no se debe copiar. Aplica la misma validación del
// alta de clientes: CURP y RFC en mayúsculas y con su formato, fecha de nacimiento real y no futura, sexo "hombre" o "mujer" y
// nombre con texto. Un dato vacío o inválido da null (nunca se sobrescribe con él); el que llama omite ese campo y sigue con el resto.
export function valorParaCliente(columna: ColumnaCorregible, dato?: string | null): string | null {
  const valor = dato?.trim();
  if (!valor) return null;
  switch (columna) {
    case 'curp': {
      const curp = valor.toUpperCase();
      return CURP_FORMATO.test(curp) ? curp : null;
    }
    case 'rfc': {
      const rfc = valor.toUpperCase();
      return RFC_FORMATO.test(rfc) ? rfc : null;
    }
    case 'fecha_nacimiento':
      return fechaCalendario.validate(valor) && nacimientoNoFuturo.validate(valor) ? valor : null;
    case 'sexo':
      return valor === 'hombre' || valor === 'mujer' ? valor : null;
    case 'nombre':
      return valor;
  }
}

// Si el valor corregido ya es el del expediente (CURP y RFC sin distinguir mayúsculas), no hay nada que copiar.
export function esMismoValor(columna: ColumnaCorregible, actual: string | null, nuevo: string): boolean {
  if (actual === null) return false;
  return columna === 'curp' || columna === 'rfc' ? actual.trim().toUpperCase() === nuevo : actual === nuevo;
}
