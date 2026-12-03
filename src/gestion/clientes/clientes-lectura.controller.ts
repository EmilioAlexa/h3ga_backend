import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
import type { UsuarioClientes } from './acceso-cliente';
import { ClientesLecturaService } from './clientes-lectura.service';
import { ActualizarClienteF0Dto } from './dto/actualizar-cliente-f0.dto';
import { ClienteF0Respuesta } from './dto/crear-cliente-f0.dto';

// Lista, expediente y edición del F0 (equivalen a GET /clientes, GET /clientes/:id y PATCH /clientes/:id de Isaac). Van bajo
// /api/ruta/clientes porque esas rutas de /api/clientes son de Emilio (las usa Finanzas) y no cambian. Lee el asesor (sus
// clientes), el auxiliar administrativo (los autorizados activos) y el administrador (todos); modifica solo el asesor dueño.
// El administrador financiero no tiene acceso (403).
@Controller('ruta/clientes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Clientes (F0)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero) o sin permiso de escritura (auxiliar, administrador).' })
export class ClientesLecturaController {
  constructor(private readonly service: ClientesLecturaService) {}

  @Get()
  @ApiOperation({
    summary: 'Listar los clientes del alcance del usuario',
    description:
      'Arreglo plano, orden fecha_ingreso descendente (los sin fecha al final) y id. Incluye los clientes pausados (campo pausado). Asesor: los suyos; auxiliar: los autorizados activos; administrador: todos.',
  })
  @ApiOkResponse({ type: ClienteF0Respuesta, isArray: true })
  listar(@CurrentUser() usuario: UsuarioClientes): Promise<ClienteF0Respuesta[]> {
    return this.service.listar(usuario);
  }

  @Get(':clienteId')
  @ApiOperation({ summary: 'Obtener el expediente completo de un cliente', description: 'Se puede consultar un cliente pausado.' })
  @ApiOkResponse({ type: ClienteF0Respuesta })
  @ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
  obtener(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<ClienteF0Respuesta> {
    return this.service.obtener(usuario, clienteId);
  }

  @Patch(':clienteId')
  @Roles('asesor')
  @ApiOperation({
    summary: 'Actualizar campos del F0',
    description:
      'Solo el asesor dueño. Todos los campos son opcionales; asesor_id y null no se aceptan. Una CURP ya registrada en otro cliente responde 409. Un cliente pausado responde 409.',
  })
  @ApiOkResponse({ type: ClienteF0Respuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido (formato de CURP, rangos, campo desconocido, null) o régimen, ley probable o AFORE inexistentes.' })
  @ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
  @ApiConflictResponse({ description: 'CURP ya registrada en otro cliente o cliente pausado.' })
  actualizar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Body() dto: ActualizarClienteF0Dto,
  ): Promise<ClienteF0Respuesta> {
    return this.service.actualizar(usuario, clienteId, dto);
  }
}
