import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { AgregarNssSecundarioDto, GuardarUnificacionNssDto, NssSecundarioRespuesta, UnificacionNssRespuesta } from './dto/unificacion-nss.dto';
import { UnificacionNssService } from './unificacion-nss.service';

// Unificación de NSS (F3) de una corrección, con las rutas de Isaac. Solo el asesor dueño; el auxiliar, el administrador y el
// administrador financiero reciben 403; un cliente o una corrección ajenos o inexistentes dan 404 y las escrituras en un cliente
// pausado 409.
@Controller('clientes/:clienteId/correcciones/:correccionId/unificacion-nss')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Trámites (unificación de NSS)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede a los trámites.' })
@ApiNotFoundResponse({ description: 'El cliente o la corrección no existen, o no son del asesor.' })
export class UnificacionNssController {
  constructor(private readonly service: UnificacionNssService) {}

  @Get()
  @ApiOperation({ summary: 'Obtener el detalle de unificación de NSS', description: '404 si la corrección todavía no tiene detalle.' })
  @ApiOkResponse({ type: UnificacionNssRespuesta })
  obtener(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('correccionId', ParseUUIDPipe) correccionId: string): Promise<UnificacionNssRespuesta> {
    return this.service.obtener(usuario, clienteId, correccionId);
  }

  @Put()
  @ApiOperation({ summary: 'Crear o reemplazar el detalle de unificación de NSS', description: 'Solo en correcciones de tipo «Unificación de NSS»; el principal no puede ser uno de los secundarios.' })
  @ApiOkResponse({ type: UnificacionNssRespuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido, la corrección no es de unificación de NSS o el principal es un secundario.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  guardar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('correccionId', ParseUUIDPipe) correccionId: string,
    @Body() dto: GuardarUnificacionNssDto,
  ): Promise<UnificacionNssRespuesta> {
    return this.service.guardar(usuario, clienteId, correccionId, dto);
  }

  @Get('secundarios')
  @ApiOperation({ summary: 'Listar los NSS secundarios', description: 'Sin detalle de unificación o sin secundarios responde 200 con [].' })
  @ApiOkResponse({ type: NssSecundarioRespuesta, isArray: true })
  listarSecundarios(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('correccionId', ParseUUIDPipe) correccionId: string): Promise<NssSecundarioRespuesta[]> {
    return this.service.listarSecundarios(usuario, clienteId, correccionId);
  }

  @Post('secundarios')
  @ApiOperation({ summary: 'Agregar un NSS secundario' })
  @ApiCreatedResponse({ type: NssSecundarioRespuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido o el secundario es igual al principal.' })
  @ApiConflictResponse({ description: 'Falta registrar el detalle, el NSS ya está registrado o el cliente está pausado.' })
  agregarSecundario(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('correccionId', ParseUUIDPipe) correccionId: string,
    @Body() dto: AgregarNssSecundarioDto,
  ): Promise<NssSecundarioRespuesta> {
    return this.service.agregarSecundario(usuario, clienteId, correccionId, dto);
  }
}
