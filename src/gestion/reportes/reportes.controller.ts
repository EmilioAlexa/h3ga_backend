import { Controller, Get, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ConsultaReporteDto } from './dto/consulta-reporte.dto';
import { ReporteOperativo } from './reporte-operativo';
import { ReportePdfService } from './pdf/reporte-pdf.service';
import { ReportesService } from './reportes.service';
import type { UsuarioReporte } from './reportes.service';

// 'ruta/reportes' es el alias de compatibilidad con el frontend de Isaac (misma convención que 'ruta/dashboard'); la ruta propia
// de este repo es 'gestion/reportes'. Ambas usan el mismo servicio.
@Controller(['gestion/reportes', 'ruta/reportes'])
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'administrador')
@ApiTags('reportes')
@ApiBearerAuth('jwt')
export class ReportesController {
  constructor(private readonly service: ReportesService, private readonly pdf: ReportePdfService) {}

  @Get()
  @ApiOperation({ summary: 'Reporte operativo del periodo según el alcance del usuario' })
  @ApiOkResponse({ type: ReporteOperativo })
  @ApiBadRequestResponse({ description: 'periodo o fecha inválidos.' })
  @ApiUnauthorizedResponse({ description: 'JWT requerido.' })
  @ApiForbiddenResponse({ description: 'Solo asesor y administrador.' })
  generar(@CurrentUser() usuario: UsuarioReporte, @Query() consulta: ConsultaReporteDto): Promise<ReporteOperativo> {
    return this.service.generar(usuario, consulta);
  }

  // El PDF imprime exactamente lo que devuelve el JSON (mismo alcance, rol y números): se genera a partir del mismo reporte.
  @Get('pdf')
  @ApiOperation({ summary: 'Reporte operativo del periodo en PDF (mismo contenido que el JSON)' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'PDF del reporte; Content-Disposition: attachment; filename="Reporte-operativo-{periodo}-{desde}.pdf".' })
  @ApiBadRequestResponse({ description: 'periodo o fecha inválidos.' })
  @ApiUnauthorizedResponse({ description: 'JWT requerido.' })
  @ApiForbiddenResponse({ description: 'Solo asesor y administrador.' })
  async descargar(@CurrentUser() usuario: UsuarioReporte, @Query() consulta: ConsultaReporteDto): Promise<StreamableFile> {
    const reporte = await this.service.generar(usuario, consulta);
    const pdf = await this.pdf.generar(reporte);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="Reporte-operativo-${reporte.periodo}-${reporte.desde}.pdf"`,
      length: pdf.length,
    });
  }
}
