import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import type { UsuarioAgenda } from './alcance-agenda';
import { AgendaService } from './agenda.service';
import { CreateEventoAgendaDto } from './dto/create-evento-agenda.dto';
import { EventoAgendaRespuesta } from './dto/evento-agenda-respuesta.dto';
import { ListarAgendaQueryDto } from './dto/listar-agenda-query.dto';
import { UpdateEventoAgendaDto } from './dto/update-evento-agenda.dto';

// Lectura: asesor, auxiliar administrativo y administrador (cada uno con su alcance de clientes). Escritura: solo
// el asesor. El administrador financiero no tiene acceso (403).
@Controller('agenda')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Agenda')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero) o sin permiso de escritura (auxiliar, administrador).' })
export class AgendaController {
  constructor(private readonly service: AgendaService) {}

  @Get()
  @ApiOperation({
    summary: 'Listar eventos de la agenda',
    description:
      'Asesor: eventos de sus clientes; auxiliar administrativo: de los clientes con autorización activa; administrador: todos. Los clientes pausados no aparecen. Filtros opcionales por fecha y estatus.',
  })
  @ApiOkResponse({ type: EventoAgendaRespuesta, isArray: true })
  listarEventos(@CurrentUser() usuario: UsuarioAgenda, @Query() consulta: ListarAgendaQueryDto): Promise<EventoAgendaRespuesta[]> {
    return this.service.listarEventos(usuario, consulta);
  }

  @Get(':eventoId')
  @ApiOperation({ summary: 'Obtener un evento' })
  @ApiOkResponse({ type: EventoAgendaRespuesta })
  @ApiNotFoundResponse({ description: 'El evento no existe, es de un cliente fuera del alcance o de un cliente pausado.' })
  obtenerEvento(
    @CurrentUser() usuario: UsuarioAgenda,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
  ): Promise<EventoAgendaRespuesta> {
    return this.service.obtenerEvento(usuario, eventoId);
  }

  @Post()
  @Roles('asesor')
  @ApiOperation({ summary: 'Agendar un evento', description: 'asesor_id sale del token (el del cuerpo se ignora).' })
  @ApiCreatedResponse({ type: EventoAgendaRespuesta })
  @ApiBadRequestResponse({ description: 'Fecha, hora o estatus inválidos.' })
  @ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
  @ApiConflictResponse({ description: 'El cliente está pausado.' })
  crearEvento(@CurrentUser() usuario: UsuarioAgenda, @Body() dto: CreateEventoAgendaDto): Promise<EventoAgendaRespuesta> {
    return this.service.crearEvento(usuario, dto);
  }

  @Patch(':eventoId')
  @Roles('asesor')
  @ApiOperation({
    summary: 'Reagendar, cumplir o cancelar un evento',
    description:
      'Cambiar la fecha o la hora es reagendar: si el aviso de la fecha resultante ya existía y estaba atendido, vuelve a quedar pendiente (en la misma transacción); los avisos de otras fechas no se tocan. Una cita pendiente o reagendada genera aviso; cumplida y cancelada no.',
  })
  @ApiOkResponse({ type: EventoAgendaRespuesta })
  @ApiBadRequestResponse({ description: 'Fecha, hora o estatus inválidos.' })
  @ApiNotFoundResponse({ description: 'El evento no existe o es de otro asesor.' })
  @ApiConflictResponse({ description: 'El cliente del evento está pausado.' })
  actualizarEvento(
    @CurrentUser() usuario: UsuarioAgenda,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
    @Body() dto: UpdateEventoAgendaDto,
  ): Promise<EventoAgendaRespuesta> {
    return this.service.actualizarEvento(usuario, eventoId, dto);
  }
}
