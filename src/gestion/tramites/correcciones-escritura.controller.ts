import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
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
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { CorreccionesEscrituraService } from './correcciones-escritura.service';
import { ActualizarCorreccionDto, CorreccionEscrita, CrearCorreccionDto } from './dto/escribir-correccion.dto';

// Alta, edición y baja de las correcciones F2 con las rutas de Isaac. Solo el asesor dueño; el auxiliar, el administrador y el
// administrador financiero reciben 403; un cliente ajeno o inexistente da 404 y uno pausado 409.
@Controller('clientes/:clienteId/correcciones')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Trámites (correcciones)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor modifica los trámites.' })
@ApiNotFoundResponse({ description: 'El cliente (o la corrección) no existe o no es del asesor.' })
@ApiConflictResponse({ description: 'El cliente está pausado.' })
export class CorreccionesEscrituraController {
  constructor(private readonly service: CorreccionesEscrituraService) {}

  @Post()
  @ApiOperation({ summary: 'Registrar una corrección', description: 'En los tipos que modifican el expediente, dato_correcto es obligatorio y se valida; el expediente no se modifica aquí.' })
  @ApiCreatedResponse({ type: CorreccionEscrita })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido, tipo inexistente o dato_correcto inválido para el tipo.' })
  crear(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: CrearCorreccionDto): Promise<CorreccionEscrita> {
    return this.service.crear(usuario, clienteId, dto);
  }

  @Patch(':correccionId')
  @ApiOperation({
    summary: 'Actualizar una corrección',
    description:
      'Parcial: observaciones, tiempo_promedio, dato_actual y dato_correcto (null borra; omitido se conserva; el tipo no se cambia). ' +
      'En los tipos que modifican el expediente, dato_correcto es obligatorio y no puede borrarse. Con {} responde 200 sin cambios.',
  })
  @ApiOkResponse({ type: CorreccionEscrita })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido o dato_correcto inválido para el tipo.' })
  actualizar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('correccionId', ParseUUIDPipe) correccionId: string,
    @Body() dto: ActualizarCorreccionDto,
  ): Promise<CorreccionEscrita> {
    return this.service.actualizar(usuario, clienteId, correccionId, dto);
  }

  @Delete(':correccionId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Quitar una corrección',
    description: 'Si es una unificación de NSS borra también su detalle y sus NSS secundarios (una transacción). No revierte lo que ya se hubiera aplicado al expediente.',
  })
  @ApiNoContentResponse({ description: 'La corrección se borró.' })
  eliminar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('correccionId', ParseUUIDPipe) correccionId: string,
  ): Promise<void> {
    return this.service.eliminar(usuario, clienteId, correccionId);
  }
}
