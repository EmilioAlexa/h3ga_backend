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
import { GuardarHistorialLaboralDto, HistorialLaboralRespuesta } from './dto/historial-laboral.dto';
import { GuardarInformacionIsssteDto, InformacionIsssteRespuesta } from './dto/informacion-issste.dto';
import { HistorialLaboralService } from './historial-laboral.service';

// Historial laboral e información ISSSTE del cliente (rutas de Isaac bajo /api). Leen asesor y administrador (el
// auxiliar no ve el expediente); escribe solo el asesor dueño. El administrador financiero no tiene acceso (403).
@Controller('clientes/:clienteId/historial-laboral')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'administrador')
@ApiTags('Gestión — Clientes (F0)')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (auxiliar, administrador financiero) o sin permiso de escritura (administrador).' })
@ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
export class HistorialLaboralController {
  constructor(private readonly service: HistorialLaboralService) {}

  @Get()
  @ApiOperation({
    summary: 'Obtener el historial laboral',
    description: 'Un cliente sin historial laboral responde 200 con el cuerpo vacío. Se puede consultar un cliente pausado.',
  })
  @ApiOkResponse({ type: HistorialLaboralRespuesta })
  obtenerHistorialLaboral(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<HistorialLaboralRespuesta | null> {
    return this.service.obtenerHistorialLaboral(usuario, clienteId);
  }

  @Put()
  @Roles('asesor')
  @ApiOperation({ summary: 'Crear o reemplazar el historial laboral', description: 'Upsert por cliente: dos PUT iguales dejan un solo registro.' })
  @ApiOkResponse({ type: HistorialLaboralRespuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido (campos faltantes, enteros o montos fuera de rango, vigencia fuera del catálogo).' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  guardarHistorialLaboral(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Body() dto: GuardarHistorialLaboralDto,
  ): Promise<HistorialLaboralRespuesta> {
    return this.service.guardarHistorialLaboral(usuario, clienteId, dto);
  }

  @Get('issste')
  @ApiOperation({
    summary: 'Obtener la información ISSSTE',
    description: 'Sin historial laboral o sin información ISSSTE responde 200 con el cuerpo vacío.',
  })
  @ApiOkResponse({ type: InformacionIsssteRespuesta })
  obtenerInformacionIssste(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<InformacionIsssteRespuesta | null> {
    return this.service.obtenerInformacionIssste(usuario, clienteId);
  }

  @Put('issste')
  @Roles('asesor')
  @ApiOperation({
    summary: 'Crear o reemplazar la información ISSSTE',
    description:
      'Upsert por historial laboral: dos PUT dejan una sola fila y conservan su id. Si el cliente no tiene historial laboral responde 409 ("Primero registra el historial laboral del cliente."). Solo el asesor dueño; administrador y auxiliar reciben 403.',
  })
  @ApiOkResponse({ type: InformacionIsssteRespuesta })
  @ApiBadRequestResponse({ description: 'Cuerpo inválido (nss, régimen o años fuera de rango).' })
  @ApiConflictResponse({ description: 'El cliente no tiene historial laboral, el id ya es de otra fila o el cliente está pausado.' })
  guardarInformacionIssste(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Body() dto: GuardarInformacionIsssteDto,
  ): Promise<InformacionIsssteRespuesta> {
    return this.service.guardarInformacionIssste(usuario, clienteId, dto);
  }
}
