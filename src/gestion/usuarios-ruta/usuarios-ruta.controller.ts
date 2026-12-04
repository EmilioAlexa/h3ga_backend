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
// administrador financiero no se listan, consultan, crean ni editan. En esta entrega no hay cambio de rol ni activar o
// desactivar usuarios (A4, a la espera del aviso a Gael).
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
    summary: 'Editar los datos de un usuario de Ruta',
    description: 'Nombre, apellidos, correo y tipo de asesor. rol_id y activo solo se aceptan con el valor actual; cambiarlos responde 400 (todavía no habilitado).',
  })
  @ApiOkResponse({ type: UsuarioRutaRespuesta })
  @ApiBadRequestResponse({ description: 'Sin campos, datos inválidos o intento de cambiar rol o estado.' })
  @ApiForbiddenResponse({ description: 'Solo el administrador (supervisor).' })
  @ApiNotFoundResponse({ description: 'No existe o no es un usuario de Ruta.' })
  @ApiConflictResponse({ description: 'Ya existe otro usuario con ese correo.' })
  actualizar(@Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Body() dto: ActualizarUsuarioRutaDto): Promise<UsuarioRutaRespuesta> {
    return this.service.actualizar(usuarioId, dto);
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
