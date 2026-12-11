import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import {
  ActualizarUsuarioRutaDto,
  AuxiliarRutaRespuesta,
  CrearUsuarioRutaDto,
  ListarUsuariosRutaQueryDto,
  RestablecerContrasenaRutaDto,
  RolRutaRespuesta,
  TipoAsesorRutaRespuesta,
  UsuarioRutaRespuesta,
} from './dto/usuarios-ruta.dto';
import { UsuariosRutaService } from './usuarios-ruta.service';

// Usuarios y catálogos con el contrato de Isaac (usuarios-roles) bajo /api/ruta, para que su pantalla de usuarios funcione sin
// tocar /api/usuarios (de Emilio). Ruta solo gestiona asesor, auxiliar y administrador (supervisor): los usuarios con rol
// administrador financiero no se listan, consultan, crean ni editan. PATCH /usuarios/:id también cambia el rol y el estado
// (activo) con las reglas de protección de A4 (ver UsuariosRutaService.actualizar).
@Controller('ruta')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiTags('Gestión — Usuarios de Ruta')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
export class UsuariosRutaController {
  constructor(private readonly service: UsuariosRutaService) {}

  @Get('usuarios')
  @Roles('administrador')
  @ApiOperation({ summary: 'Listar usuarios de Ruta', description: 'Arreglo plano ordenado por correo. Sin usuarios del administrador financiero. Filtro opcional activo=true|false.' })
  @ApiOkResponse({ type: UsuarioRutaRespuesta, isArray: true })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  listar(@Query() consulta: ListarUsuariosRutaQueryDto): Promise<UsuarioRutaRespuesta[]> {
    return this.service.listar({ activo: consulta.activo });
  }

  @Get('usuarios/:usuarioId')
  @Roles('administrador')
  @ApiOperation({ summary: 'Obtener un usuario de Ruta' })
  @ApiOkResponse({ type: UsuarioRutaRespuesta })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  @ApiNotFoundResponse({ description: 'No existe o no es un usuario de Ruta.' })
  obtener(@Param('usuarioId', ParseUUIDPipe) usuarioId: string): Promise<UsuarioRutaRespuesta> {
    return this.service.obtener(usuarioId);
  }

  @Post('usuarios')
  @Roles('administrador')
  @ApiOperation({ summary: 'Crear un usuario de Ruta', description: 'rol_id es el id de Ruta (1 asesor, 2 auxiliar, 3 supervisor). tipo_asesor_id solo para asesores.' })
  @ApiCreatedResponse({ type: UsuarioRutaRespuesta })
  @ApiBadRequestResponse({ description: 'Datos inválidos, rol_id que no existe en Ruta o tipo_asesor_id que no corresponde.' })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  @ApiConflictResponse({ description: 'Ya existe un usuario con ese correo.' })
  crear(@Body() dto: CrearUsuarioRutaDto): Promise<UsuarioRutaRespuesta> {
    return this.service.crear(dto);
  }

  @Patch('usuarios/:usuarioId')
  @Roles('administrador')
  @ApiOperation({
    summary: 'Editar un usuario de Ruta, cambiarle el rol o activarlo y desactivarlo',
    description:
      'Nombre, apellidos, correo, tipo de asesor, rol_id (id de Ruta: 1 asesor, 2 auxiliar, 3 supervisor) y activo. No se puede cambiar el propio rol ni el propio estado (400) ' +
      'ni dejar al sistema sin administradores activos (409). Desactivar o reactivar siempre se permite y no toca clientes, autorizaciones ni tareas; el token de un desactivado ' +
      'deja de servir en la siguiente petición. Cambiar el rol es 409 si el asesor tiene clientes o contratos, o si el auxiliar tiene autorizaciones activas o tareas abiertas; al ' +
      'salir de asesor, tipo_asesor_id pasa a null.',
  })
  @ApiOkResponse({ type: UsuarioRutaRespuesta })
  @ApiBadRequestResponse({ description: 'Sin campos, datos inválidos, rol_id que no existe en Ruta o intento de cambiar el propio rol o estado.' })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  @ApiNotFoundResponse({ description: 'No existe o no es un usuario de Ruta.' })
  @ApiConflictResponse({
    description: 'Correo repetido, tipo de asesor con contratos, último administrador activo o cambio de rol de un asesor o auxiliar con datos asociados.',
  })
  actualizar(
    @Param('usuarioId', ParseUUIDPipe) usuarioId: string,
    @Body() dto: ActualizarUsuarioRutaDto,
    @CurrentUser() actor: { id: string },
  ): Promise<UsuarioRutaRespuesta> {
    return this.service.actualizar(usuarioId, dto, actor.id);
  }

  @Patch('usuarios/:usuarioId/contrasena')
  @Roles('administrador')
  @HttpCode(204)
  @ApiOperation({ summary: 'Restablecer la contraseña de un usuario de Ruta', description: 'Sin pedir la actual; funciona con usuarios inactivos. Sin cuerpo en la respuesta.' })
  @ApiNoContentResponse({ description: 'Contraseña restablecida.' })
  @ApiBadRequestResponse({ description: 'Contraseña ausente o fuera de 8 a 72 caracteres.' })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  @ApiNotFoundResponse({ description: 'No existe o no es un usuario de Ruta.' })
  restablecerContrasena(@Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Body() dto: RestablecerContrasenaRutaDto): Promise<void> {
    return this.service.restablecerContrasena(usuarioId, dto.contrasena);
  }

  @Get('auxiliares')
  @Roles('asesor', 'administrador')
  @ApiOperation({ summary: 'Listar los usuarios con rol auxiliar', description: 'Activos e inactivos, ordenados por nombre; sin datos de acceso.' })
  @ApiOkResponse({ type: AuxiliarRutaRespuesta, isArray: true })
  @ApiForbiddenResponse({ description: 'El auxiliar y el administrador financiero no pueden consultarlos.' })
  listarAuxiliares(): Promise<AuxiliarRutaRespuesta[]> {
    return this.service.listarAuxiliares();
  }

  @Get('catalogos/roles')
  @Roles('asesor', 'auxiliar administrativo', 'administrador')
  @ApiOperation({ summary: 'Listar los roles de Ruta', description: 'Con los ids de Ruta (1 asesor, 2 auxiliar, 3 supervisor); no incluye el administrador financiero.' })
  @ApiOkResponse({ type: RolRutaRespuesta, isArray: true })
  @ApiForbiddenResponse({ description: 'El administrador financiero no tiene acceso a Ruta.' })
  listarRoles(): Promise<RolRutaRespuesta[]> {
    return this.service.listarRoles();
  }

  @Get('catalogos/tipos-asesor')
  @Roles('asesor', 'auxiliar administrativo', 'administrador')
  @ApiOperation({ summary: 'Listar los tipos de asesor', description: 'Solo lectura de la tabla tipos_asesor (la usa Finanzas).' })
  @ApiOkResponse({ type: TipoAsesorRutaRespuesta, isArray: true })
  @ApiForbiddenResponse({ description: 'El administrador financiero no tiene acceso a Ruta.' })
  listarTiposAsesor(): Promise<TipoAsesorRutaRespuesta[]> {
    return this.service.listarTiposAsesor();
  }
}
