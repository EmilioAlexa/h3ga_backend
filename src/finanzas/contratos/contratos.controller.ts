import { CreateApdModalityDto, UpdateApdModalityDto } from './dto/apd-modalities.dto';
import { UpdateSeguimientoContratoDto, CreateProveedorApdDto, UpdateProveedorApdDto } from './dto/update-seguimiento-contrato.dto';
import { CorrectCondicionesContratoDto } from './dto/correct-condiciones-contrato.dto';
import { ChangeEstadoContratoDto } from './dto/change-estado-contrato.dto';
import { ContratoConCondicionesRespuestaDto } from './dto/contrato-con-condiciones-respuesta.dto';
import { ContratosConResumenRespuestaDto } from './dto/contratos-con-resumen-respuesta.dto';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CreateContratoDto } from './dto/create-contrato.dto';
import { QueryContratosDto } from './dto/query-contratos.dto';
import { UpdateContratoDto } from './dto/update-contrato.dto';
import { ContratosService } from './contratos.service';

interface UsuarioAutenticado {
  id: string;
  activo: boolean;
  roles: { nombre: string };
}

@Controller('finanzas/contratos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('administrador', 'administrador financiero', 'asesor')
@ApiTags('Finanzas — Contratos')
@ApiBearerAuth('jwt')
export class ContratosController {
  constructor(private readonly contratosService: ContratosService) {}

  @Get('modalidades-apd')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Consultar modalidades APD activas e históricas para mantenimiento'})
  apdModalities(@CurrentUser() user: UsuarioAutenticado) { return this.contratosService.apdModalities(user); }

  @Post('modalidades-apd')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Registrar modalidad APD activa, sin tasas o importes derivados'})
  createApdModality(@Body() dto: CreateApdModalityDto, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.createApdModality(dto,user); }

  @Patch('modalidades-apd/:id')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Editar o activar/desactivar modalidad APD conservando nombres utilizados'})
  updateApdModality(@Param('id',ParseIntPipe) id:number, @Body() dto: UpdateApdModalityDto, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.updateApdModality(id,dto,user); }

  @Get('proveedores-apd')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Consultar catálogo de proveedores APD, incluidos inactivos para mantenimiento'})
  providers(@CurrentUser() user: UsuarioAutenticado) { return this.contratosService.providers(user); }

  @Post('proveedores-apd')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Registrar proveedor APD sin crear usuarios ni movimientos'})
  createProvider(@Body() dto: CreateProveedorApdDto, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.createProvider(dto,user); }

  @Patch('proveedores-apd/:id')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Actualizar o desactivar proveedor APD sin eliminar relaciones históricas'})
  updateProvider(@Param('id',ParseIntPipe) id:number, @Body() dto: UpdateProveedorApdDto, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.updateProvider(id,dto,user); }

  @Get(':id/historial')
  @ApiOperation({summary:'Consultar cambios contractuales del contrato autorizado; información limitada para Asesor'})
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.contratosService.history(id, user);
  }

  @Get(':id/seguimiento')
  @ApiOperation({summary:'Consultar seguimiento real de la modalidad y sus condiciones; Asesor solo propios'})
  followup(@Param('id',ParseUUIDPipe) id:string, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.followup(id,user); }

  @Patch(':id/seguimiento')
  @Roles('administrador','administrador financiero')
  @ApiOperation({summary:'Actualizar avance del servicio con versión y auditoría; no genera obligaciones ni pagos'})
  @ApiConflictResponse({description:'Versión desactualizada o conflicto concurrente'})
  @ApiServiceUnavailableResponse({description:'Historial de cambios no instalado'})
  updateFollowup(@Param('id',ParseUUIDPipe) id:string, @Body() dto: UpdateSeguimientoContratoDto, @CurrentUser() user: UsuarioAutenticado) { return this.contratosService.updateFollowup(id,dto,user); }

  @Get('opciones')
  @ApiOperation({summary: 'Catalogos autorizados para alta contractual; tipos de venta persistibles actualmente solo en APD'})
  options(@CurrentUser() user: UsuarioAutenticado) {
    return this.contratosService.options(user);
  }

  @Get()
  @ApiOperation({
    summary: 'Consultar contratos',
    description:
      'Administrador y administrador financiero consultan el conjunto filtrado. El asesor solo recibe contratos cuyo contratos.asesor_id coincide con su usuario autenticado.',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Página desde 1.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Resultados por página (máximo 100).',
  })
  @ApiQuery({
    name: 'cliente_id',
    required: false,
    type: String,
    description: 'Filtra por UUID de cliente.',
  })
  @ApiQuery({
    name: 'servicio_id',
    required: false,
    type: Number,
    description: 'Filtra por servicio.',
  })
  @ApiQuery({
    name: 'estado_contrato_id',
    required: false,
    type: Number,
    description: 'Filtra por estado contractual.',
  })
  @ApiQuery({
    name: 'asesor_id',
    required: false,
    type: String,
    description:
      'Filtro administrativo por asesor. En asesores se ignora el parámetro y se usa el JWT.',
  })
  @ApiQuery({
    name: 'fecha_desde',
    required: false,
    type: String,
    format: 'date',
  })
  @ApiQuery({
    name: 'fecha_hasta',
    required: false,
    type: String,
    format: 'date',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description: 'Busca folios.',
  })
  @ApiOkResponse({
    description:
      'Página de contratos con datos mínimos del cliente, servicio, asesor y estado.',
    type: ContratosConResumenRespuestaDto,
  })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'El rol no puede consultar contratos.' })
  @ApiBadRequestResponse({
    description:
      'Algún filtro es inválido o el rango de fechas está invertido.',
  })
  findAll(
    @Query() query: QueryContratosDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.contratosService.findAll(query, usuario);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Consultar un contrato por UUID',
    description:
      'El asesor solo obtiene contratos asignados directamente a su usuario mediante contratos.asesor_id.',
  })
  @ApiParam({ name: 'id', description: 'UUID del contrato.', format: 'uuid' })
  @ApiOkResponse({
    description: 'Contrato y relaciones de visualización seguras.',
    type: ContratoConCondicionesRespuestaDto,
  })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'El rol no puede consultar contratos.' })
  @ApiNotFoundResponse({
    description: 'Contrato inexistente o fuera del alcance del asesor.',
  })
  @ApiBadRequestResponse({
    description: 'El identificador no es un UUID válido.',
  })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.contratosService.findOne(id, usuario);
  }

  @Post()
  @Roles('administrador', 'administrador financiero', 'asesor')
  @ApiOperation({
    summary: 'Registrar un contrato Activo con folio generado por el backend',
    description:
      'Asesores, administradores y administradores financieros pueden registrar contratos. Todo contrato nuevo queda Activo, resuelto por nombre en el catálogo. estado_contrato_id no se admite en el cuerpo. El cliente del asesor debe pertenecerle; al asesor se le asigna contratos.asesor_id desde el usuario autenticado; debe omitir asesor_id del cuerpo. Administración debe proporcionar asesor_id de un usuario activo con rol asesor.',
  })
  @ApiCreatedResponse({
    description: 'Contrato creado con sus relaciones de visualización.',
    type: ContratoConCondicionesRespuestaDto,
  })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({
    description: 'El rol no puede crear contratos o la cuenta no está activa.',
  })
  @ApiBadRequestResponse({
    description:
      'Datos inválidos, estado_contrato_id inyectado, asesor_id enviado por un asesor, o una referencia no existe/no está activa.',
  })
  @ApiNotFoundResponse({ description: 'Cliente fuera del alcance del asesor.' })
  @ApiConflictResponse({
    description: 'Cliente pausado, catálogo sin Activo o conflicto con una restricción de la base.',
  })
  create(
    @Body() dto: CreateContratoDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.contratosService.create(dto, usuario);
  }

  @Get(':id/condiciones/opciones')
  @Roles('administrador', 'administrador financiero')
  @ApiOperation({ summary: 'Consultar valores persistidos y disponibilidad de corrección inicial' })
  correctionOptions(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.contratosService.correctionOptions(id, user);
  }

  @Patch(':id/condiciones')
  @Roles('administrador', 'administrador financiero')
  @ApiOperation({
    summary: 'Corregir condiciones iniciales sin referencias incompatibles',
    description: 'Exige auditoría instalada, versión vigente, solicitud idempotente y motivo. No cambia modalidad, folio, cliente, asesor ni estado. No genera movimientos.',
  })
  @ApiOkResponse({ type: ContratoConCondicionesRespuestaDto })
  @ApiConflictResponse({ description: 'Dependencias, actividad posterior o versión incompatible.' })
  @ApiServiceUnavailableResponse({ description: 'Auditoría de correcciones pendiente; observaciones sigue funcionando.' })
  correctConditions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectCondicionesContratoDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.contratosService.correctConditions(id, dto, user);
  }

  @Get(':id/estado/opciones')
  @Roles('administrador', 'administrador financiero')
  @ApiOperation({ summary: 'Consultar disponibilidad del cambio contractual auditado' })
  @ApiOkResponse({ schema: { type: 'object', properties: { disponible: { type: 'boolean' } } } })
  stateOptions(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: UsuarioAutenticado) {
    return this.contratosService.stateOptions(id, user);
  }

  @Patch(':id/estado')
  @Roles('administrador', 'administrador financiero')
  @ApiOperation({ summary: 'Finalizar o cancelar un contrato Activo sin alterar finanzas', description: 'Exige auditoría instalada y solicitud_id estable. Bloquea dependencias abiertas o no verificables. No permite reaperturas. Cancelar requiere motivo. La misma solicitud exacta no duplica auditoría.' })
  @ApiOkResponse({ type: ContratoConCondicionesRespuestaDto })
  @ApiBadRequestResponse({ description: 'Destino, solicitud o motivo inválidos.' })
  @ApiUnauthorizedResponse({ description: 'JWT requerido.' })
  @ApiForbiddenResponse({ description: 'Solo administración activa.' })
  @ApiNotFoundResponse({ description: 'Contrato inexistente.' })
  @ApiConflictResponse({ description: 'Transición, dependencias o concurrencia incompatibles.' })
  @ApiServiceUnavailableResponse({ description: 'Auditoría contractual pendiente de autorización y aplicación; observaciones sigue disponible.' })
  changeState(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeEstadoContratoDto, @CurrentUser() user: UsuarioAutenticado) {
    return this.contratosService.changeState(id, dto, user);
  }

  @Patch(':id')
  @Roles('administrador', 'administrador financiero', 'asesor')
  @ApiOperation({
    summary: 'Actualizar observaciones del contrato',
    description:
      'Administración puede actualizar observaciones. El asesor solo puede actualizar contratos cuyo contratos.asesor_id coincide con su usuario autenticado. No cambia folio, relaciones, fecha, pagos ni estado.',
  })
  @ApiParam({ name: 'id', description: 'UUID del contrato.', format: 'uuid' })
  @ApiOkResponse({
    description: 'Contrato con observaciones actualizadas.',
    type: ContratoConCondicionesRespuestaDto,
  })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({
    description:
      'El rol no puede actualizar contratos o la cuenta no está activa.',
  })
  @ApiNotFoundResponse({ description: 'Contrato no encontrado.' })
  @ApiBadRequestResponse({
    description: 'UUID inválido o cuerpo vacío/no permitido.',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContratoDto,
    @CurrentUser() usuario: UsuarioAutenticado,
  ) {
    return this.contratosService.update(id, dto, usuario);
  }
}
