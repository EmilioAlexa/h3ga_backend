import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from './acceso-cliente';
import { ClientesAltaService } from './clientes-alta.service';
import { ClienteF0Respuesta, CrearClienteF0Dto } from './dto/crear-cliente-f0.dto';

// Alta del cliente con el formulario F0 (equivale al POST /clientes de Isaac). Va bajo /api/ruta/clientes porque
// POST /api/clientes es el alta mínima de Emilio, que usa Finanzas y no cambia. Solo el asesor da de alta.
@Controller('ruta/clientes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Clientes (F0)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin permiso para dar de alta (solo el asesor).' })
export class ClientesAltaController {
  constructor(private readonly service: ClientesAltaService) {}

  @Post()
  @ApiOperation({
    summary: 'Dar de alta un cliente con el F0',
    description:
      'Crea el cliente y sus 16 etapas en "Por iniciar" en una sola transacción. asesor_id sale del token; fecha_ingreso, si falta, es la de hoy en Cancún; referido_por es solo texto.',
  })
  @ApiCreatedResponse({ type: ClienteF0Respuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido (campo faltante, CURP con formato inválido, fuera de rango, campo desconocido) o régimen, ley probable o AFORE inexistentes.' })
  @ApiConflictResponse({ description: 'Ya existe un cliente con esa CURP.' })
  crear(@CurrentUser() usuario: UsuarioClientes, @Body() dto: CrearClienteF0Dto): Promise<ClienteF0Respuesta> {
    return this.service.crear(usuario, dto);
  }
}
