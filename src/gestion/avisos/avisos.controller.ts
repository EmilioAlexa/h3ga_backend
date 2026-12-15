import { Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import type { UsuarioAvisos } from './alcance-clientes';
import { AvisosService } from './avisos.service';
import { AvisoRespuesta } from './dto/aviso-respuesta.dto';
import { ListarAvisosQueryDto } from './dto/listar-avisos-query.dto';

// El administrador financiero no tiene acceso a los avisos (403).
@Controller('avisos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Avisos')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso a avisos (por ejemplo, administrador financiero).' })
export class AvisosController {
  constructor(private readonly service: AvisosService) {}

  @Get()
  @ApiOperation({
    summary: 'Listar avisos',
    description:
      'Genera los avisos que falten y devuelve la bandeja vigente del alcance del usuario. Asesor: sus clientes; auxiliar administrativo: clientes con autorización activa; administrador: todos. Los clientes pausados no generan avisos.',
  })
  @ApiOkResponse({ type: AvisoRespuesta, isArray: true })
  listarAvisos(@CurrentUser() usuario: UsuarioAvisos, @Query() consulta: ListarAvisosQueryDto): Promise<AvisoRespuesta[]> {
    return this.service.listar(usuario, consulta);
  }

  @Get(':avisoId')
  @ApiOperation({ summary: 'Obtener un aviso' })
  @ApiOkResponse({ type: AvisoRespuesta })
  @ApiNotFoundResponse({ description: 'El aviso no existe, es de un cliente fuera del alcance o de un cliente pausado.' })
  obtenerAviso(
    @CurrentUser() usuario: UsuarioAvisos,
    @Param('avisoId', ParseUUIDPipe) avisoId: string,
  ): Promise<AvisoRespuesta> {
    return this.service.obtenerAviso(usuario, avisoId);
  }

  // El administrador (supervisor) ve todos los avisos pero no los marca como atendidos: este @Roles reemplaza al de la clase.
  @Patch(':avisoId/atender')
  @Roles('asesor', 'auxiliar administrativo')
  @ApiOperation({ summary: 'Marcar un aviso como atendido', description: 'Solo asesor y auxiliar administrativo. El administrador puede ver los avisos pero recibe 403 al intentar atenderlos.' })
  @ApiForbiddenResponse({ description: 'El administrador (solo lectura de avisos) y el administrador financiero no pueden atender avisos.' })
  @ApiOkResponse({ type: AvisoRespuesta })
  @ApiNotFoundResponse({ description: 'El aviso no existe, es de un cliente fuera del alcance o de un cliente pausado.' })
  atenderAviso(
    @CurrentUser() usuario: UsuarioAvisos,
    @Param('avisoId', ParseUUIDPipe) avisoId: string,
  ): Promise<AvisoRespuesta> {
    return this.service.atender(usuario, avisoId);
  }
}
