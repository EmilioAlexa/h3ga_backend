import { Controller, Get, Param, StreamableFile, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from './acceso-cliente';
import { F0PdfService } from './pdf/f0-pdf.service';

// PDF del formato F0 (Diagnóstico Inicial) del cliente (ruta de Isaac bajo /api). Lo descargan el asesor dueño, el auxiliar
// con autorización activa y el administrador; el administrador financiero no tiene acceso (403).
@Controller('clientes/:clienteId/diagnostico-inicial')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Clientes (F0)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero).' })
@ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario (asesor ajeno, auxiliar sin autorización activa).' })
export class F0PdfController {
  constructor(private readonly service: F0PdfService) {}

  @Get('pdf')
  @ApiOperation({
    summary: 'Descargar el formato F0 (Diagnóstico Inicial) en PDF',
    description: 'Se puede descargar el F0 de un cliente pausado. El PDF se genera en el servidor.',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'El PDF del formato F0 (application/pdf).' })
  async descargarF0(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<StreamableFile> {
    const pdf = await this.service.generarParaUsuario(usuario, clienteId);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `attachment; filename="F0-${clienteId}.pdf"` });
  }
}
