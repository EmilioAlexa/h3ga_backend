import { CURP_FORMATO, FechaCalendario, RFC_FORMATO } from '../../clientes/dto/cliente-validaciones';

// Qué correcciones F2 modifican el expediente (clientes) cuando la etapa 2 se finaliza (regla D2, en otro PR): CURP, RFC,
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
