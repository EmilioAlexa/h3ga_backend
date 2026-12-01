import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service';
import { ROL_ADMINISTRADOR, ROL_ASESOR, ROL_AUXILIAR, UsuarioAvisos } from '../avisos/alcance-clientes';

export type UsuarioClientes = UsuarioAvisos;

export const CLIENTE_NO_ENCONTRADO = 'Cliente no encontrado.';
export const CLIENTE_PAUSADO = 'El cliente está pausado.';

// Solo el asesor modifica el expediente del cliente (el administrador solo consulta; el auxiliar no lo ve).
export function exigirAsesor(usuario: UsuarioClientes): void {
  if (usuario.roles?.nombre !== ROL_ASESOR) {
    throw new ForbiddenException('Solo el asesor puede modificar el expediente del cliente');
  }
}

// Acceso a un cliente por rol (equivale al ClienteAccessGuard del backend de Isaac):
//  - asesor: solo sus clientes
//  - auxiliar administrativo: solo clientes con una autorización ACTIVA en cliente_auxiliares
//  - administrador: cualquier cliente existente
// Si el cliente no existe, no es accesible o el id no es un UUID, responde 404 con el mismo mensaje (no revela si el
// cliente existe). Cualquier otro rol (incluido administrador financiero) o un usuario sin rol lanza
// ForbiddenException. Los clientes pausados SÍ son accesibles para leer; quien escribe usa `exigirNoPausado`.
export async function clienteAccesible(
  prisma: PrismaService,
  usuario: UsuarioClientes,
  clienteId: string,
): Promise<{ id: string; pausado: boolean }> {
  const rol = usuario.roles?.nombre;
  if (rol !== ROL_ASESOR && rol !== ROL_AUXILIAR && rol !== ROL_ADMINISTRADOR) {
    throw new ForbiddenException('Tu rol no tiene acceso a los clientes');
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

// Las escrituras sobre un cliente pausado (los que se registraron y nunca volvieron) responden 409.
export function exigirNoPausado(cliente: { pausado: boolean }): void {
  if (cliente.pausado) throw new ConflictException(CLIENTE_PAUSADO);
}
