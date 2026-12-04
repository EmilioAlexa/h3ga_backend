import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ClientesCatalogosController } from './clientes-catalogos.controller';
import { ClientesCatalogosService } from './clientes-catalogos.service';
import { ReemplazarObjetivosEspecificosDto } from './dto/reemplazar-objetivos-especificos.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(opciones: { cliente?: { id: string; pausado: boolean } | null } = {}) {
  const cliente = opciones.cliente === undefined ? { id: CLIENTE, pausado: false } : opciones.cliente;
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(cliente) },
    regimen_principal: { findMany: jest.fn().mockResolvedValue([{ id: 1, nombre: 'IMSS' }]) },
    ley_probable: { findMany: jest.fn().mockResolvedValue([]) },
    afore: { findMany: jest.fn().mockResolvedValue([]) },
    objetivo_especifico_inicial: { findMany: jest.fn().mockResolvedValue([]) },
    cliente_objetivos_especificos: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $transaction: jest.fn(),
  };
  // La transacción interactiva usa el mismo cliente simulado más el bloqueo de la fila del cliente.
  const tx = { ...prisma, $queryRaw: jest.fn().mockResolvedValue([{ id: CLIENTE }]) };
  prisma.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
  return { prisma, tx, service: new ClientesCatalogosService(prisma as never) };
}

describe('ClientesCatalogosService', () => {
  describe('catálogos', () => {
    it('devuelven id y nombre ordenados por id', async () => {
      const { service, prisma } = montar();
      expect(await service.listarRegimenes()).toEqual([{ id: 1, nombre: 'IMSS' }]);
      await service.listarLeyesProbables();
      await service.listarAfores();
      await service.listarObjetivosEspecificosInicial();
      for (const tabla of [prisma.regimen_principal, prisma.ley_probable, prisma.afore, prisma.objetivo_especifico_inicial]) {
        expect(tabla.findMany).toHaveBeenCalledWith({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } });
      }
    });
  });

  describe('roles y acceso al cliente (objetivos)', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.listarObjetivosEspecificos(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.reemplazarObjetivosEspecificos(usuario(rol), CLIENTE, [1])).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('un usuario sin rol recibe 403', async () => {
      await expect(montar().service.listarObjetivosEspecificos(usuario(), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('el acceso depende del rol: asesor sus clientes, administrador todos', async () => {
      const casos: Array<[string, unknown]> = [
        ['asesor', { id: CLIENTE, asesor_id: ID }],
        ['administrador', { id: CLIENTE }],
      ];
      for (const [rol, where] of casos) {
        const { service, prisma } = montar();
        await service.listarObjetivosEspecificos(usuario(rol), CLIENTE);
        expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
      }
    });

    it('un cliente ajeno, inexistente o con un id que no es UUID da 404 con el mismo mensaje', async () => {
      const ajeno = montar({ cliente: null });
      await expect(ajeno.service.listarObjetivosEspecificos(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
      const mal = montar();
      await expect(mal.service.listarObjetivosEspecificos(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('el administrador no escribe: PUT da 403 aunque el cliente exista', async () => {
      const { service, prisma } = montar();
      await expect(service.reemplazarObjetivosEspecificos(usuario('administrador'), CLIENTE, [1])).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('objetivos específicos', () => {
    it('lista ordenada por objetivo_id y sin objetivos responde lista vacía', async () => {
      const { service, prisma } = montar();
      expect(await service.listarObjetivosEspecificos(usuario('asesor'), CLIENTE)).toEqual([]);
      expect(prisma.cliente_objetivos_especificos.findMany).toHaveBeenCalledWith({
        where: { cliente_id: CLIENTE },
        select: { cliente_id: true, objetivo_id: true },
        orderBy: { objetivo_id: 'asc' },
      });
    });

    it('reemplaza borrando e insertando en una sola transacción con la fila del cliente bloqueada y devuelve el conjunto nuevo', async () => {
      const { service, prisma, tx } = montar();
      prisma.cliente_objetivos_especificos.findMany.mockResolvedValue([{ cliente_id: CLIENTE, objetivo_id: 1 }, { cliente_id: CLIENTE, objetivo_id: 4 }]);
      const r = await service.reemplazarObjetivosEspecificos(usuario('asesor'), CLIENTE, [4, 1]);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
      expect(tx.$queryRaw.mock.calls[0][0].values).toEqual([CLIENTE]);
      expect(prisma.cliente_objetivos_especificos.deleteMany).toHaveBeenCalledWith({ where: { cliente_id: CLIENTE } });
      expect(prisma.cliente_objetivos_especificos.createMany).toHaveBeenCalledWith({
        data: [{ cliente_id: CLIENTE, objetivo_id: 4 }, { cliente_id: CLIENTE, objetivo_id: 1 }],
      });
      expect(r.map((x) => x.objetivo_id)).toEqual([1, 4]);
    });

    it('[] quita todos los objetivos', async () => {
      const { service, prisma } = montar();
      expect(await service.reemplazarObjetivosEspecificos(usuario('asesor'), CLIENTE, [])).toEqual([]);
      expect(prisma.cliente_objetivos_especificos.createMany).toHaveBeenCalledWith({ data: [] });
    });

    it('un objetivo inexistente (P2003) responde 400 y no se relee ni se modifica nada más', async () => {
      const { service, prisma } = montar();
      prisma.cliente_objetivos_especificos.createMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
      await expect(service.reemplazarObjetivosEspecificos(usuario('asesor'), CLIENTE, [999])).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.cliente_objetivos_especificos.findMany).not.toHaveBeenCalled();
    });

    it('otro error de la base se propaga', async () => {
      const { service, prisma } = montar();
      prisma.cliente_objetivos_especificos.deleteMany.mockRejectedValue(new Error('caída'));
      await expect(service.reemplazarObjetivosEspecificos(usuario('asesor'), CLIENTE, [1])).rejects.toThrow('caída');
    });

    it('cliente pausado: la lectura funciona y la escritura responde 409 sin abrir transacción', async () => {
      const { service, prisma } = montar({ cliente: { id: CLIENTE, pausado: true } });
      await expect(service.listarObjetivosEspecificos(usuario('asesor'), CLIENTE)).resolves.toEqual([]);
      await expect(service.reemplazarObjetivosEspecificos(usuario('asesor'), CLIENTE, [1])).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('ReemplazarObjetivosEspecificosDto', () => {
  const errores = async (plano: object) =>
    (await validate(plainToInstance(ReemplazarObjetivosEspecificosDto, plano), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

  it('acepta una lista de enteros sin repetir, incluida la vacía', async () => {
    expect(await errores({ objetivo_ids: [] })).toEqual([]);
    expect(await errores({ objetivo_ids: [1, 2, 12] })).toEqual([]);
    expect(await errores({ objetivo_ids: [32767] })).toEqual([]);
  });

  it.each([
    ['sin el campo', {}],
    ['no es un arreglo', { objetivo_ids: 3 }],
    ['ids repetidos', { objetivo_ids: [1, 1] }],
    ['un id no entero', { objetivo_ids: [1.5] }],
    ['un id como texto', { objetivo_ids: ['1'] }],
    ['un id menor que 1', { objetivo_ids: [0] }],
    ['un id fuera del rango de smallint (daría 500)', { objetivo_ids: [32768] }],
    ['un campo desconocido', { objetivo_ids: [1], otro: true }],
  ])('rechaza %s', async (_caso, cuerpo) => {
    expect((await errores(cuerpo)).length).toBeGreaterThan(0);
  });
});

describe('ClientesCatalogosController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string, handler: (...a: never[]) => unknown): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => ClientesCatalogosController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
    }) as unknown as ExecutionContext;
  const proto = ClientesCatalogosController.prototype;
  const catalogos = [proto.listarRegimenes, proto.listarLeyesProbables, proto.listarAfores, proto.listarObjetivosEspecificosInicial];
  const ok = (rol: string, m: unknown) => guard.canActivate(contexto(rol, m as never));

  it('declara los roles por ruta', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ClientesCatalogosController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    expect(Reflect.getMetadata(ROLES_KEY, proto.listarObjetivosEspecificos)).toEqual(['asesor', 'administrador']);
    expect(Reflect.getMetadata(ROLES_KEY, proto.reemplazarObjetivosEspecificos)).toEqual(['asesor']);
    for (const m of catalogos) expect(Reflect.getMetadata(ROLES_KEY, m)).toBeUndefined();
  });

  it('catálogos: pasan asesor, auxiliar administrativo y administrador; el financiero recibe 403', () => {
    for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) for (const m of catalogos) expect(ok(rol, m)).toBe(true);
    for (const m of catalogos) expect(() => ok('administrador financiero', m)).toThrow(ForbiddenException);
  });

  it('GET de objetivos: asesor y administrador; el auxiliar (aun autorizado) y el financiero reciben 403', () => {
    expect(ok('asesor', proto.listarObjetivosEspecificos)).toBe(true);
    expect(ok('administrador', proto.listarObjetivosEspecificos)).toBe(true);
    for (const rol of ['auxiliar administrativo', 'administrador financiero']) expect(() => ok(rol, proto.listarObjetivosEspecificos)).toThrow(ForbiddenException);
  });

  it('PUT de objetivos: solo el asesor', () => {
    expect(ok('asesor', proto.reemplazarObjetivosEspecificos)).toBe(true);
    for (const rol of ['administrador', 'auxiliar administrativo', 'administrador financiero']) expect(() => ok(rol, proto.reemplazarObjetivosEspecificos)).toThrow(ForbiddenException);
  });
});
