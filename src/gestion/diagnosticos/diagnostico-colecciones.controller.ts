import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DiagnosticoColeccionesService } from './diagnostico-colecciones.service';
import { ActualizarEscenarioDto, ActualizarPeriodoDto, ActualizarPlanDto, CrearEscenarioDto, CrearPeriodoDto, CrearPlanDto, EscenarioRespuesta, PeriodoRespuesta, PlanRespuesta } from './dto/colecciones.dto';

// Escenarios de pensión, plan de acción y periodos de inconsistencias del F1, con las rutas de Isaac. Solo el asesor dueño.
@Controller('clientes/:clienteId')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Diagnóstico especializado (F1): escenarios, plan y periodos')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
@ApiNotFoundResponse({ description: 'El cliente (o el elemento) no existe o no es del asesor.' })
export class DiagnosticoColeccionesController {
  constructor(private readonly service: DiagnosticoColeccionesService) {}

  // ----- Escenarios -----
  @Get('diagnostico/escenarios')
  @ApiOperation({ summary: 'Listar los escenarios de pensión', description: 'Ordenados por su orden (1 a 3). Sin diagnóstico responde [].' })
  @ApiOkResponse({ type: EscenarioRespuesta, isArray: true })
  listarEscenarios(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<EscenarioRespuesta[]> {
    return this.service.listarEscenarios(u, clienteId);
  }

  @Post('diagnostico/escenarios')
  @ApiOperation({ summary: 'Agregar un escenario de pensión', description: 'nombre_escenario y orden (1 a 3, sin repetirse) son obligatorios.' })
  @ApiCreatedResponse({ type: EscenarioRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico, ya existe un escenario con ese orden o el cliente está pausado.' })
  crearEscenario(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CrearEscenarioDto): Promise<EscenarioRespuesta> {
    return this.service.crearEscenario(u, clienteId, dto);
  }

  @Patch('diagnostico/escenarios/:escenarioId')
  @ApiOperation({ summary: 'Actualizar un escenario de pensión', description: 'Lo omitido no se toca y null borra el campo (nombre y orden no pueden ir vacíos).' })
  @ApiOkResponse({ type: EscenarioRespuesta })
  @ApiConflictResponse({ description: 'Ya existe un escenario con ese orden o el cliente está pausado.' })
  actualizarEscenario(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('escenarioId', ParseUUIDPipe) id: string, @Body() dto: ActualizarEscenarioDto): Promise<EscenarioRespuesta> {
    return this.service.actualizarEscenario(u, clienteId, id, dto);
  }

  @Delete('diagnostico/escenarios/:escenarioId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar un escenario de pensión', description: 'Libera su orden para crear otro.' })
  @ApiNoContentResponse({ description: 'Escenario eliminado.' })
  eliminarEscenario(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('escenarioId', ParseUUIDPipe) id: string): Promise<void> {
    return this.service.eliminarEscenario(u, clienteId, id);
  }

  // ----- Periodos de inconsistencias -----
  @Get('periodos-inconsistencias')
  @ApiOperation({ summary: 'Listar los periodos con inconsistencias', description: 'En el orden de captura.' })
  @ApiOkResponse({ type: PeriodoRespuesta, isArray: true })
  listarPeriodos(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<PeriodoRespuesta[]> {
    return this.service.listarPeriodos(u, clienteId);
  }

  @Post('periodos-inconsistencias')
  @ApiOperation({ summary: 'Agregar un periodo con inconsistencia', description: 'Cuelga del cliente (no exige el diagnóstico).' })
  @ApiCreatedResponse({ type: PeriodoRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  crearPeriodo(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CrearPeriodoDto): Promise<PeriodoRespuesta> {
    return this.service.crearPeriodo(u, clienteId, dto);
  }

  @Patch('periodos-inconsistencias/:periodoId')
  @ApiOperation({ summary: 'Actualizar un periodo con inconsistencia', description: 'Lo omitido no se toca.' })
  @ApiOkResponse({ type: PeriodoRespuesta })
  actualizarPeriodo(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('periodoId', ParseUUIDPipe) id: string, @Body() dto: ActualizarPeriodoDto): Promise<PeriodoRespuesta> {
    return this.service.actualizarPeriodo(u, clienteId, id, dto);
  }

  @Delete('periodos-inconsistencias/:periodoId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar un periodo con inconsistencia' })
  @ApiNoContentResponse({ description: 'Periodo eliminado.' })
  eliminarPeriodo(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('periodoId', ParseUUIDPipe) id: string): Promise<void> {
    return this.service.eliminarPeriodo(u, clienteId, id);
  }

  // ----- Plan de acción -----
  @Get('diagnostico/plan-accion')
  @ApiOperation({ summary: 'Listar el plan de acción', description: 'En el orden de captura. Sin diagnóstico responde [].' })
  @ApiOkResponse({ type: PlanRespuesta, isArray: true })
  listarPlan(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<PlanRespuesta[]> {
    return this.service.listarPlan(u, clienteId);
  }

  @Post('diagnostico/plan-accion')
  @ApiOperation({ summary: 'Agregar una acción al plan', description: 'El estatus por omisión es pendiente.' })
  @ApiCreatedResponse({ type: PlanRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico o el cliente está pausado.' })
  crearPlan(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CrearPlanDto): Promise<PlanRespuesta> {
    return this.service.crearPlan(u, clienteId, dto);
  }

  @Patch('diagnostico/plan-accion/:planAccionId')
  @ApiOperation({ summary: 'Actualizar una acción del plan', description: 'Lo omitido no se toca y null borra la fecha o las observaciones.' })
  @ApiOkResponse({ type: PlanRespuesta })
  actualizarPlan(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('planAccionId', ParseUUIDPipe) id: string, @Body() dto: ActualizarPlanDto): Promise<PlanRespuesta> {
    return this.service.actualizarPlan(u, clienteId, id, dto);
  }

  @Delete('diagnostico/plan-accion/:planAccionId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar una acción del plan' })
  @ApiNoContentResponse({ description: 'Acción eliminada.' })
  eliminarPlan(@CurrentUser() u: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('planAccionId', ParseUUIDPipe) id: string): Promise<void> {
    return this.service.eliminarPlan(u, clienteId, id);
  }
}
