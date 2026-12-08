import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ROL_ASESOR } from '../avisos/alcance-clientes';
import { clienteAccesible, UsuarioClientes } from '../clientes/acceso-cliente';

// El diagnóstico especializado (F1) es solo del asesor, como en el backend de Isaac: el auxiliar, el administrador y el
// administrador financiero reciben 403 aunque el cliente exista, y un cliente ajeno o inexistente da 404 con el mismo mensaje.
// Este ayudante es idéntico en cada PR del F1 (cada uno se puede abrir desde main sin depender de otro).
export const SOLO_ASESOR_F1 = 'Solo el asesor puede consultar o modificar el diagnóstico especializado (F1).';

export function exigirAsesorDelF1(usuario: UsuarioClientes): void {
  if (usuario.roles?.nombre !== ROL_ASESOR) throw new ForbiddenException(SOLO_ASESOR_F1);
}

export async function clienteDelAsesorF1(
  prisma: PrismaService,
  usuario: UsuarioClientes,
  clienteId: string,
): Promise<{ id: string; pausado: boolean }> {
  exigirAsesorDelF1(usuario);
  return clienteAccesible(prisma, usuario, clienteId);
}
