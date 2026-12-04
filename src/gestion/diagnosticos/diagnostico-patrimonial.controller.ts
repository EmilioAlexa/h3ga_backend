import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DiagnosticoPatrimonialService } from './diagnostico-patrimonial.service';
import { GuardarPatrimonialDto, HijoDto, HijoRespuesta, PatrimonialRespuesta, ReemplazarHijosDto } from './dto/patrimonial.dto';

// Situación patrimonial y sus hijos del F1, con las rutas de Isaac. Solo el asesor dueño.
@Controller('clientes/:clienteId/diagnostico/situacion-patrimonial')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Diagnóstico especializado (F1): situación patrimonial')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
@ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
export class DiagnosticoPatrimonialController {
  constructor(private readonly service: DiagnosticoPatrimonialService) {}

  @Get()
  @ApiOperation({ summary: 'Obtener la situación patrimonial', description: 'Sin registro todavía responde 200 sin cuerpo (null).' })
  @ApiOkResponse({ type: PatrimonialRespuesta })
  obtener(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<PatrimonialRespuesta | null> {
    return this.service.obtener(usuario, clienteId);
  }

  @Put()
  @ApiOperation({ summary: 'Crear o reemplazar la situación patrimonial', description: 'Idempotente (1:1 con el diagnóstico). Todo es opcional: lo no enviado queda vacío.' })
  @ApiOkResponse({ type: PatrimonialRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'Falta el diagnóstico o el cliente está pausado.' })
  guardar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: GuardarPatrimonialDto): Promise<PatrimonialRespuesta> {
    return this.service.guardar(usuario, clienteId, dto);
  }

  @Get('hijos')
  @ApiOperation({ summary: 'Listar los hijos', description: 'Una fila por hijo, en el orden de captura. Sin situación patrimonial responde [].' })
  @ApiOkResponse({ type: HijoRespuesta, isArray: true })
  listarHijos(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<HijoRespuesta[]> {
    return this.service.listarHijos(usuario, clienteId);
  }

  @Post('hijos')
  @ApiOperation({ summary: 'Agregar un hijo', description: 'Cuerpo: { edad: entero de 0 a 120, tiene_discapacidad?: boolean }.' })
  @ApiCreatedResponse({ type: HijoRespuesta })
  @ApiBadRequestResponse({ description: 'Algún valor es inválido.' })
  @ApiConflictResponse({ description: 'Falta la situación patrimonial o el cliente está pausado.' })
  agregarHijo(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: HijoDto): Promise<HijoRespuesta> {
    return this.service.agregarHijo(usuario, clienteId, dto);
  }

  @Put('hijos')
  @ApiOperation({ summary: 'Reemplazar la lista de hijos', description: 'Cuerpo: { items: [{ edad, tiene_discapacidad? }] } con la lista COMPLETA. Sin situación patrimonial responde 409.' })
  @ApiOkResponse({ type: HijoRespuesta, isArray: true })
  @ApiBadRequestResponse({ description: 'Algún elemento es inválido.' })
  @ApiConflictResponse({ description: 'Falta la situación patrimonial o el cliente está pausado.' })
  reemplazarHijos(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: ReemplazarHijosDto): Promise<HijoRespuesta[]> {
    return this.service.reemplazarHijos(usuario, clienteId, dto.items);
  }
}
