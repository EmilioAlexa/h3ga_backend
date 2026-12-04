import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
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
import { ClientesCatalogosService } from './clientes-catalogos.service';
import { CatalogoClienteRespuesta, ClienteObjetivoEspecificoRespuesta } from './dto/catalogos-clientes-respuesta.dto';
import { ReemplazarObjetivosEspecificosDto } from './dto/reemplazar-objetivos-especificos.dto';

// Catálogos del F0 y objetivos específicos del cliente (rutas de Isaac bajo /api). Catálogos: asesor, auxiliar
// administrativo y administrador. Objetivos: leen asesor y administrador (el auxiliar no ve el expediente) y escribe solo
// el asesor. El administrador financiero no tiene acceso a ninguna (403).
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Clientes (F0)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero) o sin permiso (auxiliar en el expediente; administrador al escribir).' })
export class ClientesCatalogosController {
  constructor(private readonly service: ClientesCatalogosService) {}

  @Get('catalogos/regimenes')
  @ApiOperation({ summary: 'Listar regímenes' })
  @ApiOkResponse({ type: CatalogoClienteRespuesta, isArray: true })
  listarRegimenes(): Promise<CatalogoClienteRespuesta[]> {
    return this.service.listarRegimenes();
  }

  @Get('catalogos/leyes-probables')
  @ApiOperation({ summary: 'Listar leyes probables' })
  @ApiOkResponse({ type: CatalogoClienteRespuesta, isArray: true })
  listarLeyesProbables(): Promise<CatalogoClienteRespuesta[]> {
    return this.service.listarLeyesProbables();
  }

  @Get('catalogos/afores')
  @ApiOperation({ summary: 'Listar AFORE' })
  @ApiOkResponse({ type: CatalogoClienteRespuesta, isArray: true })
  listarAfores(): Promise<CatalogoClienteRespuesta[]> {
    return this.service.listarAfores();
  }

  @Get('catalogos/objetivos-especificos')
  @ApiOperation({ summary: 'Listar el catálogo de objetivos específicos (F0)' })
  @ApiOkResponse({ type: CatalogoClienteRespuesta, isArray: true })
  listarObjetivosEspecificosInicial(): Promise<CatalogoClienteRespuesta[]> {
    return this.service.listarObjetivosEspecificosInicial();
  }

  @Get('clientes/:clienteId/objetivos-especificos')
  @Roles('asesor', 'administrador')
  @ApiOperation({
    summary: 'Listar los objetivos específicos marcados (F0)',
    description: 'Un cliente sin objetivos responde lista vacía. Se puede consultar un cliente pausado.',
  })
  @ApiOkResponse({ type: ClienteObjetivoEspecificoRespuesta, isArray: true })
  @ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
  listarObjetivosEspecificos(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
  ): Promise<ClienteObjetivoEspecificoRespuesta[]> {
    return this.service.listarObjetivosEspecificos(usuario, clienteId);
  }

  @Put('clientes/:clienteId/objetivos-especificos')
  @Roles('asesor')
  @ApiOperation({
    summary: 'Reemplazar los objetivos específicos marcados (F0)',
    description: 'Borra e inserta en una sola transacción: si algún objetivo no existe queda el conjunto anterior.',
  })
  @ApiOkResponse({ type: ClienteObjetivoEspecificoRespuesta, isArray: true })
  @ApiBadRequestResponse({ description: 'ids repetidos, no enteros o que no existen en el catálogo.' })
  @ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  reemplazarObjetivosEspecificos(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Body() dto: ReemplazarObjetivosEspecificosDto,
  ): Promise<ClienteObjetivoEspecificoRespuesta[]> {
    return this.service.reemplazarObjetivosEspecificos(usuario, clienteId, dto.objetivo_ids);
  }
}
