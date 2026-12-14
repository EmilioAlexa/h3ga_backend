import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser as CurrentUserDecorator } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CreateAsignacionDto } from './dto/create-asignacion.dto';
import { CreateTareaDto } from './dto/create-tarea.dto';
import { QueryAsignacionesDto } from './dto/query-asignaciones.dto';
import { QueryTareasDto } from './dto/query-tareas.dto';
import { RevisarEnvioDto } from './dto/revisar-envio.dto';
import { GuardarObservacionesEnvioDto } from './dto/guardar-observaciones-envio.dto';
import { UpdateAsignacionDto } from './dto/update-asignacion.dto';
import { UpdateTareaEstadoDto } from './dto/update-tarea-estado.dto';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';
import type { CurrentUser } from './gestion-auxiliares.service';
@Controller('gestion/auxiliares')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiTags('Gestión de auxiliares')
@ApiBearerAuth('jwt')
export class GestionAuxiliaresController {
  constructor(private readonly service: GestionAuxiliaresService) {}

  @Get('disponibles')
  @Roles('asesor')
  listAuxiliares(@CurrentUserDecorator() user: CurrentUser) { return this.service.listAuxiliares(user); }

  @Post('asignaciones')
  @Roles('asesor')
  createAsignacion(@Body() dto: CreateAsignacionDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.createAsignacion(dto, user); }

  @Get('asignaciones')
  @Roles('asesor', 'auxiliar administrativo')
  @ApiOperation({ summary: 'Listar asignaciones autorizadas', description: 'Devuelve un arreglo. Los filtros AFORE y fechas corresponden al cliente y no modifican el alcance por rol.' })
  @ApiOkResponse({ description: 'Arreglo de asignaciones con cliente, asesor actual y auxiliar.', schema: { type: 'array', items: { type: 'object', properties: {
    id: { type: 'string', format: 'uuid' }, cliente_id: { type: 'string', format: 'uuid' }, auxiliar_id: { type: 'string', format: 'uuid' }, autorizado_por: { type: 'string', format: 'uuid' }, fecha_autorizacion: { type: 'string', format: 'date-time' }, activo: { type: 'boolean' },
    clientes: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, nombre: { type: 'string' }, apellido_paterno: { type: 'string' }, apellido_materno: { type: 'string', nullable: true }, asesor_id: { type: 'string', format: 'uuid', nullable: true }, fecha_ingreso: { type: 'string', format: 'date-time', nullable: true, description: 'Fecha civil a medianoche UTC.' }, afore_id: { type: 'integer', nullable: true }, afore: { type: 'object', nullable: true, properties: { id: { type: 'integer' }, nombre: { type: 'string' } } }, asesor: { type: 'object', nullable: true, description: 'Asesor actualmente asociado al cliente; puede diferir de autorizado_por.', properties: { id: { type: 'string', format: 'uuid' }, nombre: { type: 'string' }, apellido_paterno: { type: 'string' }, apellido_materno: { type: 'string', nullable: true } } } } },
    usuario_auxiliar: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, nombre: { type: 'string' }, apellido_paterno: { type: 'string' }, correo_electronico: { type: 'string', nullable: true } } },
  } } } })
  @ApiBadRequestResponse({ description: 'UUID, AFORE o fechas inválidos, o rango invertido.' })
  @ApiUnauthorizedResponse({ description: 'JWT ausente o inválido.' })
  @ApiForbiddenResponse({ description: 'Rol sin acceso a asignaciones.' })
  findAsignaciones(@Query() query: QueryAsignacionesDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.findAsignaciones(query, user); }

  @Patch('asignaciones/:id')
  @Roles('asesor')
  updateAsignacion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAsignacionDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.updateAsignacion(id, dto.activo, user); }

  @Post('tareas')
  @Roles('asesor')
  createTarea(@Body() dto: CreateTareaDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.createTarea(dto, user); }

  @Get('tareas')
  @Roles('asesor', 'auxiliar administrativo')
  findTareas(@Query() query: QueryTareasDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.findTareas(query, user); }

  @Patch('tareas/:id/estado')
  @Roles('asesor', 'auxiliar administrativo')
  updateEstado(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTareaEstadoDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.updateEstadoTarea(id, dto.estatus, user); }

  @Get('tareas/:id/envios')
  @Roles('asesor', 'auxiliar administrativo')
  findEnvios(@Param('id', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.findEnviosTarea(id, user); }

  @Patch('envios/:id/revision')
  @Roles('asesor')
  revisar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RevisarEnvioDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.revisarEnvio(id, dto.resultado, dto.comentario ?? dto.observacion, user); }

  @Patch('envios/:id/observaciones')
  @Roles('asesor')
  @ApiOperation({ summary: 'Guardar observaciones de la última versión pendiente sin revisar el envío' })
  @ApiOkResponse({ description: 'Versión actualizada.', schema: { type: 'object', required: ['id', 'comentario'], properties: { id: { type: 'string', format: 'uuid' }, comentario: { type: 'string', maxLength: 4000 } } } })
  @ApiBadRequestResponse({ description: 'UUID, comentario o versión pendiente inválidos.' })
  @ApiUnauthorizedResponse({ description: 'JWT ausente o inválido.' })
  @ApiForbiddenResponse({ description: 'Rol sin permiso.' })
  @ApiNotFoundResponse({ description: 'Envío inexistente, ajeno o eliminado lógicamente.' })
  @ApiConflictResponse({ description: 'Envío cerrado o última versión ya revisada.' })
  guardarObservaciones(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GuardarObservacionesEnvioDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.guardarObservacionesEnvio(id, dto.comentario, user); }
}
