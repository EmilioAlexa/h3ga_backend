import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service';
import { ROL_ADMINISTRADOR, ROL_ASESOR, ROL_AUXILIAR, UsuarioAvisos } from '../avisos/alcance-clientes';

export type UsuarioEtapas = UsuarioAvisos;

export const CLIENTE_NO_ENCONTRADO = 'Cliente no encontrado.';

// Solo el asesor modifica etapas (el auxiliar administrativo y el administrador solo consultan).
export function exigirAsesor(usuario: UsuarioEtapas): void {
  if (usuario.roles?.nombre !== ROL_ASESOR) {
    throw new ForbiddenException('Solo el asesor puede modificar etapas');
  }
}

// Acceso a un cliente por rol (equivale al ClienteAccessGuard de Isaac):
//  - asesor: solo sus clientes
//  - auxiliar administrativo: solo clientes con una autorización ACTIVA en cliente_auxiliares
//  - administrador: cualquier cliente existente
// Si el cliente no existe, no es accesible o el id no es un UUID, responde 404 con el mismo mensaje (no revela si el
// cliente existe). Cualquier otro rol (incluido administrador financiero) lanza ForbiddenException. Los clientes
// pausados SÍ son accesibles (la lectura de sus etapas es válida); quien escribe debe revisar `pausado`.
export async function clienteAccesible(
  prisma: PrismaService,
  usuario: UsuarioEtapas,
  clienteId: string,
): Promise<{ id: string; pausado: boolean }> {
  const rol = usuario.roles?.nombre;
  if (rol !== ROL_ASESOR && rol !== ROL_AUXILIAR && rol !== ROL_ADMINISTRADOR) {
    throw new ForbiddenException('Tu rol no tiene acceso a las etapas');
  }
  if (!isUUID(clienteId)) throw new NotFoundException(CLIENTE_NO_ENCONTRADO);
  const cliente = await prisma.clientes.findFirst({
    where: {
      id: clienteId,
      ...(rol === ROL_ASESOR ? { asesor_id: usuario.id } : {}),
      ...(rol === ROL_AUXILIAR ? { cliente_auxiliares: { some: { auxiliar_id: usuario.id, activo: true } } } : {}),
    },
    select: { id: true, pausado: true },
  });
  if (!cliente) throw new NotFoundException(CLIENTE_NO_ENCONTRADO);
  return cliente;
}
