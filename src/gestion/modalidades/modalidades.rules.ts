import { BadRequestException, ForbiddenException } from '@nestjs/common';

export const MODALIDADES = [
  'modalidad_10',
  'modalidad_40',
  'modalidad_40_retroactiva',
] as const;

export type Modalidad = (typeof MODALIDADES)[number];

export interface UsuarioModalidades {
  id: string;
  roles: { nombre: string };
}

export const CAMPOS = {
  modalidad_10: {
    aplica: 'aplica_m10',
    paso: 5,
    etapa: 'Estrategia Modalidad 10',
  },
  modalidad_40: {
    aplica: 'aplica_m40',
    paso: 6,
    etapa: 'Estrategia Modalidad 40',
  },
  modalidad_40_retroactiva: {
    aplica: 'aplica_m40r',
    paso: 7,
    etapa: 'Modalidad 40 retroactiva',
  },
} as const;

export const ESTADOS_PRINCIPALES = [
  'Por iniciar',
  'En proceso cliente',
  'En proceso asesor',
  'En proceso Instituto',
  'Finalizado',
] as const;

export const ESTADOS_ALTERNATIVOS = [
  'Bloqueado',
  'Cancelado',
  'Detenido',
] as const;

export const ESTADOS_SEGUIMIENTO = [
  ...ESTADOS_PRINCIPALES,
  ...ESTADOS_ALTERNATIVOS,
] as const;

export type NombreEstatusSeguimiento = (typeof ESTADOS_SEGUIMIENTO)[number];

export const ESTADOS_LEGIBLES = [...ESTADOS_SEGUIMIENTO, 'No aplica'] as const;

export type NombreEstatusLegible = (typeof ESTADOS_LEGIBLES)[number];

export function assertAsesor(user: UsuarioModalidades) {
  if (user.roles?.nombre !== 'asesor') {
    throw new ForbiddenException('Operación exclusiva del asesor');
  }
}

export function modalidadValida(value: string): Modalidad {
  if (!MODALIDADES.includes(value as Modalidad)) {
    throw new BadRequestException('Modalidad inválida');
  }

  return value as Modalidad;
}

export function tipoSeleccion(
  modalidades: readonly Modalidad[],
): Modalidad | 'mixto' {
  return validarSeleccion(modalidades);
}

export function validarSeleccion(
  values: readonly string[],
): Modalidad | 'mixto' {
  if (!Array.isArray(values)) {
    throw new BadRequestException('La selección de modalidades es inválida');
  }

  if (values.length < 1 || values.length > 2) {
    throw new BadRequestException('Seleccione una o dos modalidades');
  }

  if (new Set(values).size !== values.length) {
    throw new BadRequestException(
      'La selección contiene modalidades duplicadas',
    );
  }

  const modalidades = values.map(modalidadValida);

  if (
    modalidades.includes('modalidad_10') &&
    modalidades.includes('modalidad_40')
  ) {
    throw new BadRequestException('M10 y M40 no pueden coexistir');
  }

  return modalidades.length === 2 ? 'mixto' : modalidades[0];
}

export function seleccionActual(row: {
  aplica_m10: boolean;
  aplica_m40: boolean;
  aplica_m40r: boolean;
}): Modalidad[] {
  return MODALIDADES.filter((m) => row[CAMPOS[m].aplica]);
}

export function estadoGeneral(
  estados: NombreEstatusLegible[],
): 'CANCELADO' | 'FINALIZADO' | 'PENDIENTE' | 'EN PROCESO' | null {
  const aplicables = estados.filter((e) => e !== 'No aplica');

  if (aplicables.length === 0) return null;

  const todosCancelados = aplicables.every((e) => e === 'Cancelado');

  if (todosCancelados) return 'CANCELADO';

  const todosFinalizadosOCancelados = aplicables.every(
    (e) => e === 'Finalizado' || e === 'Cancelado',
  );

  if (
    todosFinalizadosOCancelados &&
    aplicables.some((e) => e === 'Finalizado')
  ) {
    return 'FINALIZADO';
  }

  const todosPorIniciar = aplicables.every((e) => e === 'Por iniciar');

  if (todosPorIniciar) return 'PENDIENTE';

  return 'EN PROCESO';
}

export function modalidadDeEtapa(
  etapa?: {
    numero_paso: number;
    nombre: string;
  } | null,
): Modalidad | null {
  if (!etapa) return null;

  const match = MODALIDADES.find(
    (m) =>
      CAMPOS[m].paso === etapa.numero_paso && CAMPOS[m].etapa === etapa.nombre,
  );

  return match ?? null;
}

export function hoyCancun(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Cancun',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const part = (type: string) => parts.find((p) => p.type === type)!.value;

  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function clasificarFecha(
  fecha: Date,
  now = new Date(),
): 'vencido' | 'hoy' | 'futuro' {
  const day = fecha.toISOString().slice(0, 10);
  const today = hoyCancun(now);

  return day < today ? 'vencido' : day === today ? 'hoy' : 'futuro';
}

export function clasificarEvento(
  fecha: Date,
  hora: Date | null,
  now = new Date(),
): 'vencido' | 'hoy' | 'futuro' {
  if (!hora) return clasificarFecha(fecha, now);

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Cancun',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);

  const part = (type: string) => parts.find((p) => p.type === type)!.value;

  const localNow = `${hoyCancun(now)}T${part('hour')}:${part('minute')}:${part('second')}`;

  const eventoCivil = `${fecha.toISOString().slice(0, 10)}T${hora.toISOString().slice(11, 19)}`;

  return eventoCivil < localNow ? 'vencido' : 'futuro';
}
