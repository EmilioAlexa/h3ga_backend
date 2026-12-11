import { Body, Controller, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DocumentosRevisarService } from './documentos-revisar.service';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';
import { RevisarDocumentoDto } from './dto/revisar-documento.dto';

// Revisión parcial del documento del expediente con la ruta del frontend de Isaac
// (PATCH /api/clientes/:clienteId/documentos/:documentoId). La marcar como recibido
// (PATCH .../:documentoId/recibido) se conserva por compatibilidad.
@Controller('clientes/:clienteId/documentos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo')
@ApiTags('Gestión — Documentos del cliente')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor y el auxiliar administrativo revisan documentos.' })
export class DocumentosRevisarController {
  constructor(private readonly service: DocumentosRevisarService) {}

  @Patch(':documentoId')
  @ApiOperation({
    summary: 'Revisar un documento del cliente',
    description: 'Actualiza solo los campos enviados: estatus, observaciones y número de referencia. El estatus `no` exige observación. Un documento aprobado o referenciado no se revierte (409): la corrección se registra con una nueva versión del envío.',
  })
  @ApiOkResponse({ type: DocumentoClienteRespuesta })
  @ApiBadRequestResponse({ description: 'Sin campos a revisar, estatus inválido o falta la observación del estatus `no`.' })
  @ApiNotFoundResponse({ description: 'El cliente o el documento no existen, están fuera del alcance del usuario, o el documento es de otro cliente.' })
  @ApiConflictResponse({ description: 'El cliente está pausado o el documento está aprobado/referenciado y no se puede degradar.' })
  revisar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @Body() dto: RevisarDocumentoDto,
  ): Promise<DocumentoClienteRespuesta> {
    return this.service.revisar(usuario, clienteId, documentoId, dto);
  }
}
