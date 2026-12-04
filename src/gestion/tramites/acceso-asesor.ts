import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ROL_ASESOR } from '../avisos/alcance-clientes';
import { clienteAccesible, UsuarioClientes } from '../clientes/acceso-cliente';

// Los trámites (correcciones F2, unificación de NSS F3) son solo del asesor, como en el backend de Isaac: el auxiliar, el
// administrador y el administrador financiero reciben 403 aunque el cliente exista, y un cliente ajeno o inexistente da 404
// con el mismo mensaje. Este ayudante es idéntico en cada módulo de trámites (cada uno se puede abrir desde main sin
// depender de otro).
export const SOLO_ASESOR = 'Solo el asesor puede consultar o modificar los trámites del cliente.';

export function exigirAsesorDeTramites(usuario: UsuarioClientes): void {
  if (usuario.roles?.nombre !== ROL_ASESOR) throw new ForbiddenException(SOLO_ASESOR);
}

export async function clienteDelAsesor(
  prisma: PrismaService,
  usuario: UsuarioClientes,
  clienteId: string,
): Promise<{ id: string; pausado: boolean }> {
  exigirAsesorDeTramites(usuario);
  return clienteAccesible(prisma, usuario, clienteId);
}
