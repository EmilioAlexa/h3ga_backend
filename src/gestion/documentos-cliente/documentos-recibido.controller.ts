import { Controller, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DocumentosRecibidoService } from './documentos-recibido.service';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';

@Controller('clientes/:clienteId/documentos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo')
@ApiTags('Gestión — Documentos del cliente')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor y el auxiliar marcan documentos como recibidos.' })
export class DocumentosRecibidoController {
  constructor(private readonly service: DocumentosRecibidoService) {}

  @Patch(':documentoId/recibido')
  @ApiOperation({ summary: 'Marcar un documento del cliente como recibido (estatus «si»)', description: 'Sin cuerpo. Idempotente. No registra quién ni cuándo (la tabla no tiene columnas para eso).' })
  @ApiOkResponse({ type: DocumentoClienteRespuesta })
  @ApiNotFoundResponse({ description: 'El cliente o el documento no existen, están fuera del alcance del usuario, o el documento es de otro cliente.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  marcarRecibido(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('documentoId', ParseUUIDPipe) documentoId: string): Promise<DocumentoClienteRespuesta> {
    return this.service.marcarRecibido(usuario, clienteId, documentoId);
  }
}
