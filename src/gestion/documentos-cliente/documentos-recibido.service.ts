import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { clienteAccesible, exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { aRespuesta, DOCUMENTO_NO_ENCONTRADO, SELECT_PUBLICO } from './documentos-cliente.service';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';

export const SOLO_ASESOR_Y_AUXILIAR_RECIBIDO = 'Solo el asesor y el auxiliar administrativo pueden marcar un documento como recibido.';

// Marca un documento del cliente como recibido (estatus «si»). Mismas reglas de rol que la subida: el asesor dueño y el auxiliar con
// autorización activa; el administrador (que solo lee) recibe 403. Un cliente pausado responde 409. Es idempotente: marcar uno que ya
// está en «si» devuelve el documento sin cambios. No guarda quién ni cuándo lo recibió: la tabla no tiene columnas para eso.
@Injectable()
export class DocumentosRecibidoService {
  constructor(private readonly prisma: PrismaService) {}

  async marcarRecibido(usuario: UsuarioClientes, clienteId: string, documentoId: string): Promise<DocumentoClienteRespuesta> {
    if (!['asesor', 'auxiliar administrativo'].includes(usuario.roles?.nombre ?? '')) throw new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR_RECIBIDO);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    // updateMany acota por cliente en la misma sentencia: un documento de otro cliente no se toca.
    const { count } = await this.prisma.documentos_clientes.updateMany({ where: { id: documentoId, cliente_id: cliente.id, eliminado_en: null }, data: { estatus: 'si' } });
    if (count === 0) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);
    const fila = await this.prisma.documentos_clientes.findFirst({ where: { id: documentoId, cliente_id: cliente.id, eliminado_en: null }, select: SELECT_PUBLICO });
    if (!fila) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);
    return aRespuesta(fila);
  }
}
