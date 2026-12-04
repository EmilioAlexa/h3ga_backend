import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { CorreccionesLecturaService } from './correcciones-lectura.service';
import { CorreccionesListadoRespuesta, CorreccionRespuesta, TipoCorreccionRespuesta } from './dto/correccion-respuesta.dto';

// Lectura de los trámites de corrección (F2) con las rutas de Isaac. Solo el asesor: el auxiliar, el administrador y el
// administrador financiero reciben 403; un cliente ajeno o inexistente da 404. La excepción es el catálogo de tipos de
// corrección, que (como en Isaac) leen el asesor, el auxiliar y el administrador; el administrador financiero recibe 403.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Trámites (correcciones)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso: los trámites son solo del asesor (el catálogo, también del auxiliar y el administrador).' })
export class CorreccionesLecturaController {
  constructor(private readonly service: CorreccionesLecturaService) {}

  @Get('correcciones')
  @ApiOperation({
    summary: 'Clientes del asesor que requieren correcciones (fases F2, F3 y F4)',
    description:
      'Solo los clientes del asesor que requieren al menos una fase, por actualizado_el descendente, máximo 500. Cada cliente trae ' +
      'siempre las fases 2, 3 y 4; si no tiene la etapa, estatus null y avance 0.',
  })
  @ApiOkResponse({ type: CorreccionesListadoRespuesta })
  listarTramites(@CurrentUser() usuario: UsuarioClientes): Promise<CorreccionesListadoRespuesta> {
    return this.service.listarTramites(usuario);
  }

  @Get('clientes/:clienteId/correcciones')
  @ApiOperation({ summary: 'Listar las correcciones del cliente', description: 'En el orden de inserción (el del PDF del F0). Sin correcciones responde 200 con [].' })
  @ApiOkResponse({ type: CorreccionRespuesta, isArray: true })
  @ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
  listar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<CorreccionRespuesta[]> {
    return this.service.listar(usuario, clienteId);
  }

  @Get('clientes/:clienteId/correcciones/:correccionId')
  @ApiOperation({ summary: 'Obtener una corrección' })
  @ApiOkResponse({ type: CorreccionRespuesta })
  @ApiNotFoundResponse({ description: 'El cliente o la corrección no existen, o la corrección es de otro cliente.' })
  obtener(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('correccionId', ParseUUIDPipe) correccionId: string,
  ): Promise<CorreccionRespuesta> {
    return this.service.obtener(usuario, clienteId, correccionId);
  }

  @Get('catalogos/tipos-correccion')
  @Roles('asesor', 'auxiliar administrativo', 'administrador')
  @ApiOperation({ summary: 'Listar los tipos de corrección', description: 'Catálogo completo (12) ordenado por id.' })
  @ApiOkResponse({ type: TipoCorreccionRespuesta, isArray: true })
  listarTipos(): Promise<TipoCorreccionRespuesta[]> {
    return this.service.listarTipos();
  }
}
