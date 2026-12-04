import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { AgendaController } from './agenda.controller';
import { AgendaService } from './agenda.service';
import { CreateEventoAgendaDto } from './dto/create-evento-agenda.dto';
import { ListarAgendaQueryDto } from './dto/listar-agenda-query.dto';
import { UpdateEventoAgendaDto } from './dto/update-evento-agenda.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const EVENTO = '22222222-2222-4222-8222-222222222222';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

const fila = (extra: Record<string, unknown> = {}) => ({
  id: EVENTO,
  asesor_id: ID,
  cliente_id: CLIENTE,
  fecha: new Date('2026-11-12T00:00:00Z'),
  hora: new Date('1970-01-01T10:00:00Z'),
  motivo: 'Revisión',
  estatus: 'pendiente',
  ...extra,
});

function montar() {
  const tx = {
    eventos_agenda: { update: jest.fn() },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const prisma = {
    eventos_agenda: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), create: jest.fn() },
    clientes: { findFirst: jest.fn() },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new AgendaService(prisma as never) };
}

describe('AgendaService', () => {
  describe('roles y alcance de lectura', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe ForbiddenException y no toca la base', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.listarEventos(usuario(rol), {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.obtenerEvento(usuario(rol), EVENTO)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.crearEvento(usuario(rol), dtoCrear())).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.actualizarEvento(usuario(rol), EVENTO, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.eventos_agenda.findMany).not.toHaveBeenCalled();
      expect(prisma.eventos_agenda.findFirst).not.toHaveBeenCalled();
      expect(prisma.eventos_agenda.create).not.toHaveBeenCalled();
    });

    it('un usuario sin rol recibe ForbiddenException', async () => {
      await expect(montar().service.listarEventos(usuario(), {})).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('asesor: sus clientes; auxiliar administrativo: autorización activa; administrador: todos; siempre sin pausados', async () => {
      const casos: Array<[string, unknown]> = [
        ['asesor', { pausado: false, asesor_id: ID }],
        ['auxiliar administrativo', { pausado: false, cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
        ['administrador', { pausado: false }],
      ];
      for (const [rol, esperado] of casos) {
        const { service, prisma } = montar();
        await service.listarEventos(usuario(rol), {});
        expect(prisma.eventos_agenda.findMany.mock.calls[0][0].where.clientes).toEqual(esperado);
        prisma.eventos_agenda.findFirst.mockResolvedValue(null);
        await expect(service.obtenerEvento(usuario(rol), EVENTO)).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.eventos_agenda.findFirst.mock.calls[0][0].where.clientes).toEqual(esperado);
      }
    });
  });

  describe('listar', () => {
    it('aplica los filtros de fecha y estatus y ordena por fecha, hora (nulos al final) e id', async () => {
      const { service, prisma } = montar();
      await service.listarEventos(usuario('administrador'), { fecha: '2026-11-12', estatus: 'pendiente' });
      const args = prisma.eventos_agenda.findMany.mock.calls[0][0];
      expect(args.where.fecha).toEqual(new Date('2026-11-12T00:00:00.000Z'));
      expect(args.where.estatus).toBe('pendiente');
      expect(args.orderBy).toEqual([{ fecha: 'asc' }, { hora: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]);
    });

    it('sin filtros no manda fecha ni estatus', async () => {
      const { service, prisma } = montar();
      await service.listarEventos(usuario('asesor'), {});
      expect(prisma.eventos_agenda.findMany.mock.calls[0][0].where).not.toHaveProperty('fecha');
      expect(prisma.eventos_agenda.findMany.mock.calls[0][0].where).not.toHaveProperty('estatus');
    });

    it('devuelve fecha AAAA-MM-DD y hora HH:mm:ss como texto y tolera hora, motivo y estatus nulos', async () => {
      const { service, prisma } = montar();
      prisma.eventos_agenda.findMany.mockResolvedValue([fila(), fila({ id: 'x', hora: null, motivo: null, estatus: null })]);
      const [a, b] = await service.listarEventos(usuario('asesor'), {});
      expect(a).toEqual({ id: EVENTO, asesor_id: ID, cliente_id: CLIENTE, fecha: '2026-11-12', hora: '10:00:00', motivo: 'Revisión', estatus: 'pendiente' });
      expect(b).toMatchObject({ hora: null, motivo: null, estatus: null });
    });
  });

  describe('crear', () => {
    it('solo el asesor agenda: auxiliar y administrador reciben 403', async () => {
      for (const rol of ['auxiliar administrativo', 'administrador']) {
        await expect(montar().service.crearEvento(usuario(rol), dtoCrear())).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('asesor_id sale del token y se ignora el del cuerpo; el cliente debe ser del asesor', async () => {
      const { service, prisma } = montar();
      prisma.clientes.findFirst.mockResolvedValue({ pausado: false });
      prisma.eventos_agenda.create.mockResolvedValue(fila());
      await service.crearEvento(usuario('asesor'), dtoCrear({ asesor_id: '99999999-9999-4999-8999-999999999999' }));
      expect(prisma.clientes.findFirst).toHaveBeenCalledWith({ where: { id: CLIENTE, asesor_id: ID }, select: { pausado: true } });
      const data = prisma.eventos_agenda.create.mock.calls[0][0].data;
      expect(data).toEqual({
        asesor_id: ID,
        cliente_id: CLIENTE,
        fecha: new Date('2026-11-12T00:00:00.000Z'),
        hora: new Date('1970-01-01T10:00:00.000Z'),
        motivo: 'Revisión',
        estatus: 'pendiente',
      });
    });

    it('cliente ajeno o inexistente: 404 y no crea', async () => {
      const { service, prisma } = montar();
      prisma.clientes.findFirst.mockResolvedValue(null);
      await expect(service.crearEvento(usuario('asesor'), dtoCrear())).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.eventos_agenda.create).not.toHaveBeenCalled();
    });

    it('cliente pausado: 409 y no crea', async () => {
      const { service, prisma } = montar();
      prisma.clientes.findFirst.mockResolvedValue({ pausado: true });
      await expect(service.crearEvento(usuario('asesor'), dtoCrear())).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.eventos_agenda.create).not.toHaveBeenCalled();
    });

    it('una llave foránea inexistente (P2003) se traduce a 400', async () => {
      const { service, prisma } = montar();
      prisma.clientes.findFirst.mockResolvedValue({ pausado: false });
      prisma.eventos_agenda.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
      await expect(service.crearEvento(usuario('asesor'), dtoCrear())).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('actualizar y reapertura de avisos', () => {
    const existente = (extra: Record<string, unknown> = {}) => fila({ clientes: { pausado: false }, ...extra });
    const montarConEvento = (extra: Record<string, unknown> = {}) => {
      const m = montar();
      m.prisma.eventos_agenda.findFirst.mockResolvedValue(existente(extra));
      m.tx.eventos_agenda.update.mockResolvedValue(fila());
      return m;
    };

    it('solo el asesor modifica: auxiliar y administrador reciben 403', async () => {
      for (const rol of ['auxiliar administrativo', 'administrador']) {
        await expect(montar().service.actualizarEvento(usuario(rol), EVENTO, { motivo: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('evento inexistente o de otro asesor: 404 (la búsqueda se limita a los clientes del asesor)', async () => {
      const { service, prisma } = montar();
      prisma.eventos_agenda.findFirst.mockResolvedValue(null);
      await expect(service.actualizarEvento(usuario('asesor'), EVENTO, { fecha: '2026-11-13' })).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.eventos_agenda.findFirst.mock.calls[0][0].where).toEqual({ id: EVENTO, clientes: { asesor_id: ID } });
    });

    it('evento de un cliente pausado: 409 y no actualiza ni reabre', async () => {
      const { service, prisma, tx } = montar();
      prisma.eventos_agenda.findFirst.mockResolvedValue(existente({ clientes: { pausado: true } }));
      await expect(service.actualizarEvento(usuario('asesor'), EVENTO, { fecha: '2026-11-13' })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('CP-194 cambiar la fecha reabre el aviso atendido de la fecha nueva, en la misma transacción', async () => {
      const { service, prisma, tx } = montarConEvento();
      await service.actualizarEvento(usuario('asesor'), EVENTO, { fecha: '2026-11-15' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.eventos_agenda.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: EVENTO }, data: { fecha: new Date('2026-11-15T00:00:00.000Z') } }));
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      const sql: Prisma.Sql = tx.$executeRaw.mock.calls[0][0];
      expect(sql.sql).toContain('WHERE evento_id = ?::uuid');
      expect(sql.values).toEqual([EVENTO, '2026-11-15']);
    });

    it('CP-195 cambiar solo la hora reabre con la fecha actual del evento', async () => {
      const { service, tx } = montarConEvento();
      await service.actualizarEvento(usuario('asesor'), EVENTO, { hora: '16:30' });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(tx.$executeRaw.mock.calls[0][0].values).toEqual([EVENTO, '2026-11-12']);
    });

    it.each([
      ['la misma hora con y sin segundos (10:00 = 10:00:00)', { hora: '10:00' }],
      ['la misma hora con segundos', { hora: '10:00:00' }],
      ['la misma fecha', { fecha: '2026-11-12' }],
      ['solo el motivo', { motivo: 'Otro motivo' }],
      ['solo el estatus', { estatus: 'cumplido' }],
      ['la misma fecha y hora más otros campos', { fecha: '2026-11-12', hora: '10:00', motivo: 'x', estatus: 'reagendado' }],
    ])('CP-195 no reabre avisos si cambia %s', async (_caso, dto) => {
      const { service, tx } = montarConEvento();
      await service.actualizarEvento(usuario('asesor'), EVENTO, dto as UpdateEventoAgendaDto);
      expect(tx.eventos_agenda.update).toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('un evento sin hora que recibe una hora cuenta como reagendado', async () => {
      const { service, tx } = montarConEvento({ hora: null });
      await service.actualizarEvento(usuario('asesor'), EVENTO, { hora: '09:00' });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('un PATCH vacío no abre transacción y devuelve el evento tal cual', async () => {
      const { service, prisma } = montarConEvento();
      const r = await service.actualizarEvento(usuario('asesor'), EVENTO, {});
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(r).toMatchObject({ id: EVENTO, fecha: '2026-11-12', hora: '10:00:00' });
    });

    it('mover el evento a otro cliente exige que sea del asesor (404) y que no esté pausado (409)', async () => {
      const otro = '55555555-5555-4555-8555-555555555555';
      const noEs = montarConEvento();
      noEs.prisma.clientes.findFirst.mockResolvedValue(null);
      await expect(noEs.service.actualizarEvento(usuario('asesor'), EVENTO, { cliente_id: otro })).rejects.toBeInstanceOf(NotFoundException);
      expect(noEs.prisma.$transaction).not.toHaveBeenCalled();

      const pausado = montarConEvento();
      pausado.prisma.clientes.findFirst.mockResolvedValue({ pausado: true });
      await expect(pausado.service.actualizarEvento(usuario('asesor'), EVENTO, { cliente_id: otro })).rejects.toBeInstanceOf(ConflictException);
    });

    it('si falla la actualización dentro de la transacción no se reabre nada más (la excepción se propaga)', async () => {
      const { service, tx } = montarConEvento();
      tx.eventos_agenda.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
      await expect(service.actualizarEvento(usuario('asesor'), EVENTO, { fecha: '2026-11-15' })).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });
});

describe('DTOs de agenda', () => {
  const base = { cliente_id: CLIENTE, fecha: '2026-11-12', hora: '10:00', motivo: 'm', estatus: 'pendiente' };
  const errores = async (cls: new () => object, plano: object) => (await validate(plainToInstance(cls, plano), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

  it('acepta un evento válido (hora con o sin segundos) y asesor_id opcional', async () => {
    expect(await errores(CreateEventoAgendaDto, base)).toEqual([]);
    expect(await errores(CreateEventoAgendaDto, { ...base, hora: '23:59:59', asesor_id: ID })).toEqual([]);
  });

  it.each([
    ['fecha imposible 2026-02-30', { fecha: '2026-02-30' }, 'fecha'],
    ['fecha con formato distinto', { fecha: '12/11/2026' }, 'fecha'],
    ['fecha con hora (timestamp)', { fecha: '2026-11-12T10:00:00Z' }, 'fecha'],
    ['hora 24:00', { hora: '24:00' }, 'hora'],
    ['hora sin formato', { hora: '10' }, 'hora'],
    ['estatus fuera del catálogo', { estatus: 'archivado' }, 'estatus'],
    ['cliente_id que no es UUID', { cliente_id: 'abc' }, 'cliente_id'],
  ])('rechaza %s', async (_caso, cambio, campo) => {
    expect(await errores(CreateEventoAgendaDto, { ...base, ...cambio })).toContain(campo);
  });

  it('acepta los cuatro estatus del catálogo', async () => {
    for (const estatus of ['pendiente', 'cumplido', 'reagendado', 'cancelado']) {
      expect(await errores(CreateEventoAgendaDto, { ...base, estatus })).toEqual([]);
    }
  });

  it('el PATCH acepta cualquier subconjunto, pero no asesor_id (el asesor del evento no cambia)', async () => {
    expect(await errores(UpdateEventoAgendaDto, {})).toEqual([]);
    expect(await errores(UpdateEventoAgendaDto, { hora: '16:30', estatus: 'reagendado' })).toEqual([]);
    expect(await errores(UpdateEventoAgendaDto, { asesor_id: ID })).toContain('asesor_id');
    expect(await errores(UpdateEventoAgendaDto, { fecha: '2026-02-30' })).toContain('fecha');
  });

  it('el filtro de la lista valida fecha y estatus', async () => {
    expect(await errores(ListarAgendaQueryDto, {})).toEqual([]);
    expect(await errores(ListarAgendaQueryDto, { fecha: '2026-11-12', estatus: 'pendiente' })).toEqual([]);
    expect(await errores(ListarAgendaQueryDto, { fecha: '2026-13-01' })).toContain('fecha');
    expect(await errores(ListarAgendaQueryDto, { estatus: 'x' })).toContain('estatus');
  });
});

describe('AgendaController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string, handler: (...a: never[]) => unknown): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => AgendaController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
    }) as unknown as ExecutionContext;
  const lecturas = [AgendaController.prototype.listarEventos, AgendaController.prototype.obtenerEvento];
  const escrituras = [AgendaController.prototype.crearEvento, AgendaController.prototype.actualizarEvento];

  it('la lectura declara los tres roles y la escritura solo asesor', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AgendaController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    for (const m of escrituras) expect(Reflect.getMetadata(ROLES_KEY, m)).toEqual(['asesor']);
    for (const m of lecturas) expect(Reflect.getMetadata(ROLES_KEY, m)).toBeUndefined();
  });

  it.each(['asesor', 'auxiliar administrativo', 'administrador'])('el rol "%s" pasa el guard en las lecturas', (rol) => {
    for (const m of lecturas) expect(guard.canActivate(contexto(rol, m as never))).toBe(true);
  });

  it('en las escrituras solo pasa el asesor; auxiliar y administrador reciben 403', () => {
    for (const m of escrituras) {
      expect(guard.canActivate(contexto('asesor', m as never))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador']) {
        expect(() => guard.canActivate(contexto(rol, m as never))).toThrow(ForbiddenException);
      }
    }
  });

  it('administrador financiero recibe 403 en todas las rutas', () => {
    for (const m of [...lecturas, ...escrituras]) {
      expect(() => guard.canActivate(contexto('administrador financiero', m as never))).toThrow(ForbiddenException);
    }
  });
});

function dtoCrear(extra: Record<string, unknown> = {}): CreateEventoAgendaDto {
  return { cliente_id: CLIENTE, fecha: '2026-11-12', hora: '10:00', motivo: 'Revisión', estatus: 'pendiente', ...extra } as CreateEventoAgendaDto;
}
