import { Controller, Get, Param, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { F1PdfService } from './pdf/f1-pdf.service';

// PDF del formato F1 (Diagnóstico Especializado) con la ruta de Isaac. Solo el asesor dueño.
@Controller('clientes/:clienteId/diagnostico')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Diagnóstico especializado (F1): PDF')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
@ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
export class DiagnosticoPdfController {
  constructor(private readonly service: F1PdfService) {}

  @Get('pdf')
  @ApiOperation({
    summary: 'Descargar el formato F1 en PDF',
    description: 'El formato oficial de 14 secciones con aviso de alcance y líneas de firma. Si el diagnóstico no está completo responde 409 con { message, faltantes: [{ seccion, campo, etiqueta }] }; sin diagnóstico, 409. Se puede descargar el de un cliente pausado.',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'El PDF del F1 (application/pdf).' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico o está incompleto (con la lista de faltantes).' })
  async descargar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<StreamableFile> {
    const { pdf, nombreArchivo } = await this.service.generarParaUsuario(usuario, clienteId);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `attachment; filename="${nombreArchivo}"`, length: pdf.length });
  }
}
