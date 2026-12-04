import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DiagnosticoCabeceraService } from './diagnostico-cabecera.service';
import { ActualizarDiagnosticoDto, CrearDiagnosticoDto, DiagnosticoRespuesta } from './dto/diagnostico-cabecera.dto';

// Cabecera del diagnóstico especializado (F1) con las rutas de Isaac. Solo el asesor dueño: el auxiliar, el administrador y el
// administrador financiero reciben 403; un cliente ajeno o inexistente da 404 y las escrituras en uno pausado 409.
@Controller('clientes/:clienteId/diagnostico')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Diagnóstico especializado (F1)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
@ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
export class DiagnosticoCabeceraController {
  constructor(private readonly service: DiagnosticoCabeceraService) {}

  @Get()
  @ApiOperation({ summary: 'Obtener el diagnóstico especializado del cliente', description: 'Un cliente sin diagnóstico responde 200 sin cuerpo (null); se crea con POST.' })
  @ApiOkResponse({ type: DiagnosticoRespuesta })
  obtener(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<DiagnosticoRespuesta | null> {
    return this.service.obtener(usuario, clienteId);
  }

  @Post()
  @ApiOperation({ summary: 'Crear el borrador del diagnóstico', description: 'Todos los campos son opcionales. asesor_id es el asesor del cliente y fecha_analisis, hoy en Cancún si no se envía.' })
  @ApiCreatedResponse({ type: DiagnosticoRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'El cliente ya tiene diagnóstico o está pausado.' })
  crear(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CrearDiagnosticoDto): Promise<DiagnosticoRespuesta> {
    return this.service.crear(usuario, clienteId, dto);
  }

  @Patch()
  @ApiOperation({ summary: 'Actualizar el diagnóstico', description: 'Parcial: lo omitido no se toca y null borra el campo. Con {} responde 200 sin cambios.' })
  @ApiOkResponse({ type: DiagnosticoRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  actualizar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: ActualizarDiagnosticoDto): Promise<DiagnosticoRespuesta> {
    return this.service.actualizar(usuario, clienteId, dto);
  }
}
