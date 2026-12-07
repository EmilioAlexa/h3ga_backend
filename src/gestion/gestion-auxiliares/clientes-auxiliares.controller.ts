import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { ClienteAuxiliarRespuesta, CreateClienteAuxiliarDto, UpdateClienteAuxiliarDto } from './dto/cliente-auxiliar.dto';
import { ClientesAuxiliaresService } from './clientes-auxiliares.service';

// Auxiliares autorizados de un cliente, con las rutas de Isaac bajo /api. Leen el asesor dueño y el administrador; escribe solo el asesor
// dueño. El auxiliar y el administrador financiero reciben 403.
@Controller('clientes/:clienteId/auxiliares')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'administrador')
@ApiTags('Gestión — Auxiliares del cliente')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (auxiliar, administrador financiero) o sin permiso de escritura (administrador).' })
@ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
export class ClientesAuxiliaresController {
  constructor(private readonly service: ClientesAuxiliaresService) {}

  @Get()
  @ApiOperation({ summary: 'Listar las autorizaciones de auxiliares del cliente', description: 'Todas, activas o no, de la más antigua a la más reciente. Un cliente sin autorizaciones responde []. Se puede consultar un cliente pausado.' })
  @ApiOkResponse({ type: ClienteAuxiliarRespuesta, isArray: true })
  listar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<ClienteAuxiliarRespuesta[]> {
    return this.service.listar(usuario, clienteId);
  }

  @Post()
  @Roles('asesor')
  @ApiOperation({ summary: 'Autorizar (o reactivar) a un auxiliar', description: 'Repetir el par cliente-auxiliar reactiva la misma fila sin duplicar. autorizado_por sale del token.' })
  @ApiCreatedResponse({ type: ClienteAuxiliarRespuesta })
  @ApiBadRequestResponse({ description: 'auxiliar_id inválido, o el usuario no existe, está inactivo o no es auxiliar administrativo.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  autorizar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CreateClienteAuxiliarDto): Promise<ClienteAuxiliarRespuesta> {
    return this.service.autorizar(usuario, clienteId, dto.auxiliar_id);
  }

  @Patch(':clienteAuxiliarId')
  @Roles('asesor')
  @ApiOperation({ summary: 'Activar o desactivar la autorización de un auxiliar', description: 'Surte efecto en la siguiente petición del auxiliar.' })
  @ApiOkResponse({ type: ClienteAuxiliarRespuesta })
  @ApiBadRequestResponse({ description: 'Id o cuerpo inválido.' })
  @ApiNotFoundResponse({ description: 'El cliente está fuera del alcance o la autorización no es de ese cliente.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  cambiar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Param('clienteAuxiliarId', ParseUUIDPipe) clienteAuxiliarId: string, @Body() dto: UpdateClienteAuxiliarDto): Promise<ClienteAuxiliarRespuesta> {
    return this.service.cambiar(usuario, clienteId, clienteAuxiliarId, dto.activo);
  }
}
