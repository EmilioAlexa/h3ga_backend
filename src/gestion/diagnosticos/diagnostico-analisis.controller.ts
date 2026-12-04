import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DiagnosticoAnalisisService } from './diagnostico-analisis.service';
import { GuardarRecuperacionSemanasDto, GuardarRetroactivoDto, RecuperacionSemanasRespuesta, RetroactivoRespuesta } from './dto/analisis.dto';

// Análisis de recuperación de semanas y de Modalidad 40 con pago retroactivo del F1, con las rutas de Isaac. Solo el asesor dueño.
@Controller('clientes/:clienteId/diagnostico')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Diagnóstico especializado (F1): análisis')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
@ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
export class DiagnosticoAnalisisController {
  constructor(private readonly service: DiagnosticoAnalisisService) {}

  @Get('recuperacion-semanas')
  @ApiOperation({ summary: 'Análisis de recuperación de semanas', description: 'Sin análisis todavía responde 200 sin cuerpo (null).' })
  @ApiOkResponse({ type: RecuperacionSemanasRespuesta })
  obtenerRecuperacion(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<RecuperacionSemanasRespuesta | null> {
    return this.service.obtenerRecuperacion(usuario, clienteId);
  }

  @Put('recuperacion-semanas')
  @ApiOperation({ summary: 'Guardar el análisis de recuperación de semanas', description: 'Idempotente (1:1 con el diagnóstico). No actualiza semanas_imss_reconocidas del cliente (regla D3 pendiente).' })
  @ApiOkResponse({ type: RecuperacionSemanasRespuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido (aplica es obligatorio).' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico o el cliente está pausado.' })
  guardarRecuperacion(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: GuardarRecuperacionSemanasDto): Promise<RecuperacionSemanasRespuesta> {
    return this.service.guardarRecuperacion(usuario, clienteId, dto);
  }

  @Get('modalidad-40-retroactivo')
  @ApiOperation({ summary: 'Análisis de Modalidad 40 con pago retroactivo', description: 'Sin análisis todavía responde 200 sin cuerpo (null).' })
  @ApiOkResponse({ type: RetroactivoRespuesta })
  obtenerRetroactivo(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<RetroactivoRespuesta | null> {
    return this.service.obtenerRetroactivo(usuario, clienteId);
  }

  @Put('modalidad-40-retroactivo')
  @ApiOperation({ summary: 'Guardar el análisis de Modalidad 40 con pago retroactivo', description: 'Crea o reemplaza (1:1 con el diagnóstico). Todo es opcional: lo no enviado queda vacío.' })
  @ApiOkResponse({ type: RetroactivoRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico o el cliente está pausado.' })
  guardarRetroactivo(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: GuardarRetroactivoDto): Promise<RetroactivoRespuesta> {
    return this.service.guardarRetroactivo(usuario, clienteId, dto);
  }
}
