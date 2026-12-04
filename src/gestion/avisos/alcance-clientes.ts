import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

export interface UsuarioAvisos {
  id: string;
  roles?: { nombre: string } | null;
}

export const ROL_ASESOR = 'asesor';
export const ROL_AUXILIAR = 'auxiliar administrativo';
export const ROL_ADMINISTRADOR = 'administrador';

// Un cliente pausado (clientes.pausado = true) no genera avisos ni aparece en la bandeja. El alias de la
// tabla clientes en las consultas de avisos es siempre `c`.
export const CLIENTE_NO_PAUSADO = Prisma.sql`NOT c.pausado`;

// Condición SQL que limita las consultas de avisos a los clientes del alcance del usuario (alias `c`):
//  - asesor: sus clientes (asesor_id = usuario.id)
//  - auxiliar administrativo: clientes con una autorización ACTIVA en cliente_auxiliares
//  - administrador: todos
// Cualquier otro rol (incluido administrador financiero) o un usuario sin rol lanza ForbiddenException:
// un rol nuevo nunca ve avisos por omisión. Todo valor va como parámetro de Prisma.sql, nunca concatenado.
export function alcanceClientes(usuario: UsuarioAvisos): Prisma.Sql {
  switch (usuario.roles?.nombre) {
    case ROL_ASESOR:
      return Prisma.sql`c.asesor_id = ${usuario.id}::uuid`;
    case ROL_AUXILIAR:
      return Prisma.sql`EXISTS (
        SELECT 1 FROM cliente_auxiliares ca_alcance
        WHERE ca_alcance.cliente_id = c.id
          AND ca_alcance.auxiliar_id = ${usuario.id}::uuid
          AND ca_alcance.activo = true)`;
    case ROL_ADMINISTRADOR:
      return Prisma.sql`TRUE`;
    default:
      throw new ForbiddenException('Tu rol no tiene acceso a los avisos');
  }
}
