import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ROL_ADMINISTRADOR,
  ROL_ASESOR,
  ROL_AUXILIAR,
  UsuarioAvisos,
} from '../avisos/alcance-clientes';

export type UsuarioAgenda = UsuarioAvisos;

// Filtro de clientes para LEER la agenda (lista y detalle), como relación `clientes` de eventos_agenda:
//  - asesor: sus clientes
//  - auxiliar administrativo: clientes con una autorización ACTIVA en cliente_auxiliares
//  - administrador: todos
// Los clientes pausados (clientes.pausado = true) quedan fuera de la lista y del detalle. Cualquier otro rol
// (incluido administrador financiero) o un usuario sin rol lanza ForbiddenException.
export function clientesVisibles(usuario: UsuarioAgenda): Prisma.clientesWhereInput {
  switch (usuario.roles?.nombre) {
    case ROL_ASESOR:
      return { pausado: false, asesor_id: usuario.id };
    case ROL_AUXILIAR:
      return { pausado: false, cliente_auxiliares: { some: { auxiliar_id: usuario.id, activo: true } } };
    case ROL_ADMINISTRADOR:
      return { pausado: false };
    default:
      throw new ForbiddenException('Tu rol no tiene acceso a la agenda');
  }
}

// Solo el asesor agenda y modifica eventos (el auxiliar y el administrador solo consultan).
export function exigirAsesor(usuario: UsuarioAgenda): void {
  if (usuario.roles?.nombre !== ROL_ASESOR) {
    throw new ForbiddenException('Solo el asesor puede agendar o modificar eventos');
  }
}
