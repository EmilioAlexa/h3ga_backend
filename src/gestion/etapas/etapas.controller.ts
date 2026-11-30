import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiNotImplementedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioEtapas } from './acceso-cliente';
import { CambiarEstatusDto } from './dto/cambiar-estatus.dto';
import { CreateEtapaTramiteDto } from './dto/create-etapa-tramite.dto';
import {
  EstatusTramiteRespuesta,
  EtapasClienteRespuesta,
  EtapaTramiteRespuesta,
  HistorialEtapaRespuesta,
} from './dto/etapas-respuesta.dto';
import { EtapasService } from './etapas.service';

// Lectura: asesor, auxiliar administrativo y administrador (cada uno con su acceso a clientes). Escritura: solo el
// asesor. El administrador financiero no tiene acceso (403). Las rutas son las del backend de Isaac, bajo /api.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Etapas')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero) o sin permiso de escritura (auxiliar, administrador).' })
export class EtapasController {
  constructor(private readonly service: EtapasService) {}

  @Get('clientes/:clienteId/etapas')
  @ApiOperation({
    summary: 'Listar las etapas del cliente',
    description:
      'Las etapas en orden de paso (0 a 15) con el nombre del catálogo y el avance global. La primera consulta de un cliente sin etapas las crea (en Por iniciar). Se puede consultar un cliente pausado.',
  })
  @ApiOkResponse({ type: EtapasClienteRespuesta })
  @ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
  listarEtapas(@CurrentUser() usuario: UsuarioEtapas, @Param('clienteId') clienteId: string): Promise<EtapasClienteRespuesta> {
    return this.service.listarEtapas(usuario, clienteId);
  }

  @Post('clientes/:clienteId/etapas')
  @Roles('asesor')
  @ApiOperation({ summary: 'Registrar una etapa del cliente', description: 'No implementada (501), igual que en el backend de Isaac.' })
  @ApiNotImplementedResponse({ description: 'Las etapas se crean al consultar al cliente por primera vez.' })
  crearEtapa(
    @CurrentUser() usuario: UsuarioEtapas,
    @Param('clienteId') clienteId: string,
    @Body() dto: CreateEtapaTramiteDto,
  ): Promise<never> {
    return this.service.crearEtapa(usuario, clienteId, dto);
  }

  @Patch('clientes/:clienteId/etapas/:etapaTramiteId')
  @Roles('asesor')
  @ApiOperation({
    summary: 'Actualizar estatus, avance o acción de una etapa',
    description:
      'Si cambia fecha_compromiso y el aviso de la fecha resultante ya existía y estaba atendido, vuelve a quedar pendiente (en la misma transacción); los avisos de otras fechas no se tocan. Un cliente pausado no se modifica (409).',
  })
  @ApiOkResponse({ type: EtapaTramiteRespuesta })
  @ApiBadRequestResponse({ description: 'Estatus inexistente, avance fuera de 20 a 90 en En proceso, Bloqueado sin motivo_rechazo o fecha inválida.' })
  @ApiNotFoundResponse({ description: 'El cliente o la etapa no existen o están fuera del alcance del asesor.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  actualizarEtapa(
    @CurrentUser() usuario: UsuarioEtapas,
    @Param('clienteId') clienteId: string,
    @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string,
    @Body() dto: CambiarEstatusDto,
  ): Promise<EtapaTramiteRespuesta> {
    return this.service.cambiarEstatus(usuario, clienteId, etapaTramiteId, dto);
  }

  @Get('clientes/:clienteId/etapas/:etapaTramiteId/historial')
  @ApiOperation({ summary: 'Listar el historial de cambios de estatus de una etapa' })
  @ApiOkResponse({ type: HistorialEtapaRespuesta, isArray: true })
  @ApiNotFoundResponse({ description: 'El cliente o la etapa no existen o están fuera del alcance del usuario.' })
  listarHistorialEtapa(
    @CurrentUser() usuario: UsuarioEtapas,
    @Param('clienteId') clienteId: string,
    @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string,
  ): Promise<HistorialEtapaRespuesta[]> {
    return this.service.listarHistorial(usuario, clienteId, etapaTramiteId);
  }

  @Get('catalogos/etapas')
  @ApiOperation({ summary: 'Listar las etapas del proceso (0 a 15)', description: 'No implementada (501), igual que en el backend de Isaac.' })
  @ApiNotImplementedResponse({ description: 'Sin implementar.' })
  listarCatalogoEtapas(): Promise<never> {
    return this.service.listarCatalogoEtapas();
  }

  @Get('catalogos/estatus')
  @ApiOperation({ summary: 'Listar los estatus de trámite' })
  @ApiOkResponse({ type: EstatusTramiteRespuesta, isArray: true })
  listarEstatus(): Promise<EstatusTramiteRespuesta[]> {
    return this.service.listarEstatus();
  }
}
