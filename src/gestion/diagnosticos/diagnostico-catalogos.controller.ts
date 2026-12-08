import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DiagnosticoCatalogosService } from './diagnostico-catalogos.service';
import { CatalogoF1Respuesta } from './dto/catalogo-respuesta.dto';

// Catálogos del F1 con las rutas de Isaac. Los leen el asesor, el auxiliar administrativo y el administrador; el administrador
// financiero recibe 403.
@Controller('catalogos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Diagnóstico especializado (F1): catálogos')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero).' })
export class DiagnosticoCatalogosController {
  constructor(private readonly service: DiagnosticoCatalogosService) {}

  @Get('estrategias-recomendadas')
  @ApiOperation({ summary: 'Estrategias recomendadas (sección 12)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  estrategiasRecomendadas() {
    return this.service.estrategiasRecomendadas();
  }

  @Get('objetivos-diagnostico')
  @ApiOperation({ summary: 'Objetivos del cliente (sección 1)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  objetivosDiagnostico() {
    return this.service.objetivosDiagnostico();
  }

  @Get('tipos-inconsistencia')
  @ApiOperation({ summary: 'Tipos de inconsistencia detectada (sección 4)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  tiposInconsistencia() {
    return this.service.tiposInconsistencia();
  }

  @Get('tipos-gestion-recuperacion')
  @ApiOperation({ summary: 'Tipos de gestión de recuperación (sección 5)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  tiposGestionRecuperacion() {
    return this.service.tiposGestionRecuperacion();
  }

  @Get('tipos-evidencia-recuperacion')
  @ApiOperation({ summary: 'Evidencia mínima de recuperación (sección 5)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  tiposEvidenciaRecuperacion() {
    return this.service.tiposEvidenciaRecuperacion();
  }

  @Get('objetivos-modalidad-10')
  @ApiOperation({ summary: 'Objetivos de Modalidad 10 (sección 7)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  objetivosModalidad10() {
    return this.service.objetivosModalidad10();
  }

  @Get('objetivos-modalidad-40')
  @ApiOperation({ summary: 'Objetivos de Modalidad 40 (sección 8)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  objetivosModalidad40() {
    return this.service.objetivosModalidad40();
  }

  @Get('documentos-diagnostico')
  @ApiOperation({ summary: 'Documentos requeridos del diagnóstico (sección 2)' })
  @ApiOkResponse({ type: CatalogoF1Respuesta, isArray: true })
  documentosDiagnostico() {
    return this.service.documentosDiagnostico();
  }
}
