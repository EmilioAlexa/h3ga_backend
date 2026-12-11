import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { clienteAccesible, exigirNoPausado, UsuarioClientes } from '../clientes/acceso-cliente';
import { aRespuesta, DOCUMENTO_NO_ENCONTRADO, SELECT_PUBLICO } from './documentos-cliente.service';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';
import { RevisarDocumentoDto } from './dto/revisar-documento.dto';

export const SOLO_ASESOR_Y_AUXILIAR_REVISION = 'Solo el asesor y el auxiliar administrativo pueden revisar documentos.';
export const SIN_CAMBIOS_REVISION = 'Indica al menos un campo a revisar.';
export const OBSERVACION_REQUERIDA_REVISION = 'La observación es obligatoria cuando el documento tiene estatus "no".';
export const DOCUMENTO_CONFIRMADO_REVISION = 'El documento está aprobado o referenciado; las correcciones se registran con una nueva versión del envío.';

// Revisión parcial del documento del expediente (estatus, observaciones y número de referencia), la
// ruta que consume el frontend de Isaac. Reglas:
//  - Solo asesor y auxiliar administrativo; el administrador únicamente consulta.
//  - Un documento aprobado (`si`) o referenciado por un envío o un servicio complementario no se
//    revierte a `no`/`por_confirmar`: la corrección se registra con una nueva versión del envío (409).
//  - El estatus `no` exige una observación (en el cuerpo o ya guardada).
//  - El cliente pausado responde 409 y un documento de otro cliente 404.
@Injectable()
export class DocumentosRevisarService {
  constructor(private readonly prisma: PrismaService) {}

  async revisar(usuario: UsuarioClientes, clienteId: string, documentoId: string, dto: RevisarDocumentoDto): Promise<DocumentoClienteRespuesta> {
    if (!['asesor', 'auxiliar administrativo'].includes(usuario.roles?.nombre ?? '')) throw new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR_REVISION);
    if (dto.estatus === undefined && dto.observaciones === undefined && dto.numero_referencia === undefined) throw new BadRequestException(SIN_CAMBIOS_REVISION);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    const observaciones = dto.observaciones === undefined ? undefined : dto.observaciones?.trim() || null;
    const numeroReferencia = dto.numero_referencia === undefined ? undefined : dto.numero_referencia?.trim() || null;

    return this.prisma.$transaction(async (tx) => {
      // Bloquea el documento para serializar revisiones concurrentes del mismo registro.
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT d.id FROM documentos_clientes d WHERE d.id = ${documentoId}::uuid AND d.cliente_id = ${cliente.id}::uuid FOR UPDATE`;
      if (!rows.length) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);
      const doc = await tx.documentos_clientes.findUnique({
        where: { id: documentoId },
        select: { estatus: true, observaciones: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } },
      });
      if (!doc) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);

      // Política de corrección: lo ya aprobado o referenciado no se degrada; el historial se corrige con otra versión.
      if (dto.estatus !== undefined && dto.estatus !== 'si' && (doc.estatus === 'si' || doc._count.envios_documento > 0 || doc._count.serviciosComplementariosDocumentos > 0)) {
        throw new ConflictException(DOCUMENTO_CONFIRMADO_REVISION);
      }
      if (dto.estatus === 'no') {
        const observacionFinal = observaciones === undefined ? doc.observaciones : observaciones;
        if (!observacionFinal?.trim()) throw new BadRequestException(OBSERVACION_REQUERIDA_REVISION);
      }

      const data: Prisma.documentos_clientesUpdateInput = {};
      if (dto.estatus !== undefined) data.estatus = dto.estatus;
      if (observaciones !== undefined) data.observaciones = observaciones;
      if (numeroReferencia !== undefined) data.numero_referencia = numeroReferencia;
      const fila = await tx.documentos_clientes.update({ where: { id: documentoId }, data, select: SELECT_PUBLICO });
      return aRespuesta(fila);
    });
  }
}
