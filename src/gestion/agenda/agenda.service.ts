import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { reabrirAvisoAtendido } from '../avisos/alerta';
import { clientesVisibles, exigirAsesor, UsuarioAgenda } from './alcance-agenda';
import { CreateEventoAgendaDto } from './dto/create-evento-agenda.dto';
import { EventoAgendaRespuesta } from './dto/evento-agenda-respuesta.dto';
import { ListarAgendaQueryDto } from './dto/listar-agenda-query.dto';
import { UpdateEventoAgendaDto } from './dto/update-evento-agenda.dto';
import { aFechaTexto, aHoraTexto, aRespuesta, deFechaTexto, deHoraTexto, normalizarHora } from './formato-evento';

const select = { id: true, asesor_id: true, cliente_id: true, fecha: true, hora: true, motivo: true, estatus: true } as const;
const CLIENTE_NO_ENCONTRADO = 'Cliente no encontrado.';
const CLIENTE_PAUSADO = 'El cliente está pausado.';

@Injectable()
export class AgendaService {
  constructor(private readonly prisma: PrismaService) {}

  // Eventos de los clientes dentro del alcance del usuario (asesor: sus clientes; auxiliar administrativo:
  // los autorizados activos; administrador: todos), sin clientes pausados. Opcionalmente filtra por fecha y
  // estatus. Orden: fecha, hora (los sin hora al final), id.
  async listarEventos(usuario: UsuarioAgenda, consulta: ListarAgendaQueryDto): Promise<EventoAgendaRespuesta[]> {
    const filas = await this.prisma.eventos_agenda.findMany({
      where: {
        clientes: clientesVisibles(usuario),
        ...(consulta.fecha ? { fecha: deFechaTexto(consulta.fecha) } : {}),
        ...(consulta.estatus ? { estatus: consulta.estatus } : {}),
      },
      select,
      orderBy: [{ fecha: 'asc' }, { hora: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    });
    return filas.map(aRespuesta);
  }

  // 404 si el evento no existe, es de un cliente fuera del alcance o de un cliente pausado (mismo mensaje).
  async obtenerEvento(usuario: UsuarioAgenda, eventoId: string): Promise<EventoAgendaRespuesta> {
    const fila = await this.prisma.eventos_agenda.findFirst({
      where: { id: eventoId, clientes: clientesVisibles(usuario) },
      select,
    });
    if (!fila) throw new NotFoundException('Evento no encontrado.');
    return aRespuesta(fila);
  }

  // asesor_id sale siempre del token. El cliente debe ser del asesor (404 si no) y no estar pausado (409).
  async crearEvento(usuario: UsuarioAgenda, dto: CreateEventoAgendaDto): Promise<EventoAgendaRespuesta> {
    exigirAsesor(usuario);
    await this.validarClienteDelAsesor(usuario, dto.cliente_id);
    try {
      const fila = await this.prisma.eventos_agenda.create({
        data: {
          asesor_id: usuario.id,
          cliente_id: dto.cliente_id,
          fecha: deFechaTexto(dto.fecha),
          hora: deHoraTexto(dto.hora),
          motivo: dto.motivo,
          estatus: dto.estatus,
        },
        select,
      });
      return aRespuesta(fila);
    } catch (error) {
      return traducirError(error);
    }
  }

  // Reagendar, cumplir o cancelar. Cambiar la fecha o la hora es reagendar: si el aviso de la fecha resultante
  // ya existía y estaba atendido, vuelve a quedar pendiente; el cambio y la reapertura van en la misma
  // transacción. Un evento de un cliente pausado no se modifica (409).
  async actualizarEvento(
    usuario: UsuarioAgenda,
    eventoId: string,
    dto: UpdateEventoAgendaDto,
  ): Promise<EventoAgendaRespuesta> {
    exigirAsesor(usuario);
    const actual = await this.prisma.eventos_agenda.findFirst({
      where: { id: eventoId, clientes: { asesor_id: usuario.id } },
      select: { ...select, clientes: { select: { pausado: true } } },
    });
    if (!actual) throw new NotFoundException('Evento no encontrado.');
    if (actual.clientes.pausado) throw new ConflictException(CLIENTE_PAUSADO);
    if (dto.cliente_id !== undefined && dto.cliente_id !== actual.cliente_id) {
      await this.validarClienteDelAsesor(usuario, dto.cliente_id);
    }
    if (Object.keys(dto).length === 0) return aRespuesta(actual);

    const fechaActual = aFechaTexto(actual.fecha);
    const reagenda =
      (dto.fecha !== undefined && dto.fecha !== fechaActual) ||
      (dto.hora !== undefined && normalizarHora(dto.hora) !== (actual.hora ? aHoraTexto(actual.hora) : null));
    const data: Prisma.eventos_agendaUncheckedUpdateInput = {
      ...(dto.cliente_id !== undefined ? { cliente_id: dto.cliente_id } : {}),
      ...(dto.fecha !== undefined ? { fecha: deFechaTexto(dto.fecha) } : {}),
      ...(dto.hora !== undefined ? { hora: deHoraTexto(dto.hora) } : {}),
      ...(dto.motivo !== undefined ? { motivo: dto.motivo } : {}),
      ...(dto.estatus !== undefined ? { estatus: dto.estatus } : {}),
    };
    try {
      const fila = await this.prisma.$transaction(async (tx) => {
        const actualizada = await tx.eventos_agenda.update({ where: { id: eventoId }, data, select });
        if (reagenda) await reabrirAvisoAtendido(tx, { eventoId }, dto.fecha ?? fechaActual);
        return actualizada;
      });
      return aRespuesta(fila);
    } catch (error) {
      return traducirError(error);
    }
  }

  private async validarClienteDelAsesor(usuario: UsuarioAgenda, clienteId: string): Promise<void> {
    const cliente = await this.prisma.clientes.findFirst({
      where: { id: clienteId, asesor_id: usuario.id },
      select: { pausado: true },
    });
    if (!cliente) throw new NotFoundException(CLIENTE_NO_ENCONTRADO);
    if (cliente.pausado) throw new ConflictException(CLIENTE_PAUSADO);
  }
}

// Errores de la base que la validación no alcanza a cubrir: llave foránea (P2003) o valor inválido.
function traducirError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2003') throw new BadRequestException('El cliente indicado no existe.');
    if (['P2000', 'P2007', 'P2011'].includes(error.code)) {
      throw new BadRequestException('La fecha u hora del evento no es válida.');
    }
  }
  throw error;
}
