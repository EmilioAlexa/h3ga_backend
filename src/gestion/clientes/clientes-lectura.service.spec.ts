import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ClientesLecturaController } from './clientes-lectura.controller';
import { ClientesLecturaService } from './clientes-lectura.service';
import { ActualizarClienteF0Dto } from './dto/actualizar-cliente-f0.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const OTRO = '22222222-2222-4222-8222-222222222222';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });
const fila = (extra: object = {}) => ({
  id: CLIENTE,
  pausado: false,
  nombre: 'Ana',
  asesor_id: ID,
  fecha_ingreso: new Date('2026-11-01'),
  fecha_nacimiento: new Date('1970-05-17'),
  ...extra,
});

function montar(opciones: { acceso?: { id: string; pausado: boolean } | null; pausadoEnFila?: boolean; sinFila?: boolean; repetido?: boolean } = {}) {
  const acceso = opciones.acceso === undefined ? { id: CLIENTE, pausado: false } : opciones.acceso;
  const orden: string[] = [];
  const tx = {
    $queryRaw: jest.fn().mockImplementation(() => (orden.push('fila'), Promise.resolve(opciones.sinFila ? [] : [{ pausado: opciones.pausadoEnFila ?? false }]))),
    $executeRaw: jest.fn().mockImplementation(() => (orden.push('bloqueo'), Promise.resolve(1))),
    clientes: {
      findFirst: jest.fn().mockImplementation(() => (orden.push('consulta'), Promise.resolve(opciones.repetido ? { id: OTRO } : null))),
      update: jest.fn().mockImplementation(({ data }) => (orden.push('update'), Promise.resolve(fila(data)))),
    },
  };
  const prisma = {
    clientes: {
      findFirst: jest.fn().mockResolvedValue(acceso),
      findMany: jest.fn().mockResolvedValue([fila()]),
      findUniqueOrThrow: jest.fn().mockResolvedValue(fila()),
    },
    $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { orden, tx, prisma, service: new ClientesLecturaService(prisma as never) };
}
const dto = (cuerpo: object) => plainToInstance(ActualizarClienteF0Dto, cuerpo);

describe('ClientesLecturaService.listar', () => {
  it('el alcance depende del rol: asesor los suyos, auxiliar autorizaciones activas, administrador todos', async () => {
    const casos: Array<[string, unknown]> = [
      ['asesor', { asesor_id: ID }],
      ['auxiliar administrativo', { cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
      ['administrador', {}],
    ];
    for (const [rol, where] of casos) {
      const { service, prisma } = montar();
      await service.listar(usuario(rol));
      expect(prisma.clientes.findMany.mock.calls[0][0].where).toEqual(where);
    }
  });

  it('no filtra por pausado, ordena fecha_ingreso descendente (sin fecha al final) y luego id, y oculta las columnas internas', async () => {
    const { service, prisma } = montar();
    await service.listar(usuario('asesor'));
    const args = prisma.clientes.findMany.mock.calls[0][0];
    expect(args.where).not.toHaveProperty('pausado');
    expect(args.orderBy).toEqual([{ fecha_ingreso: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]);
    expect(args.omit).toEqual({ referido_por_cliente_id: true, grupo_principal_id: true });
  });

  it('devuelve un arreglo plano con las fechas AAAA-MM-DD y el estado pausado', async () => {
    const { service, prisma } = montar();
    prisma.clientes.findMany.mockResolvedValue([fila({ pausado: true }), fila({ id: OTRO, fecha_ingreso: null })]);
    const r = await service.listar(usuario('asesor'));
    expect(Array.isArray(r)).toBe(true);
    expect(r[0]).toMatchObject({ pausado: true, fecha_ingreso: '2026-11-01', fecha_nacimiento: '1970-05-17' });
    expect(r[1].fecha_ingreso).toBeNull();
  });

  it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.listar(usuario(rol))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findMany).not.toHaveBeenCalled();
  });

  it('un usuario sin rol recibe 403', async () => {
    await expect(montar().service.listar(usuario())).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ClientesLecturaService.obtener', () => {
  it('lee el expediente de un cliente accesible, también pausado', async () => {
    const { service, prisma } = montar({ acceso: { id: CLIENTE, pausado: true } });
    prisma.clientes.findUniqueOrThrow.mockResolvedValue(fila({ pausado: true }));
    expect((await service.obtener(usuario('asesor'), CLIENTE)).pausado).toBe(true);
  });

  it('el acceso depende del rol (asesor dueño, auxiliar autorizado, administrador todos)', async () => {
    const casos: Array<[string, unknown]> = [
      ['asesor', { id: CLIENTE, asesor_id: ID }],
      ['auxiliar administrativo', { id: CLIENTE, cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
      ['administrador', { id: CLIENTE }],
    ];
    for (const [rol, where] of casos) {
      const { service, prisma } = montar();
      await service.obtener(usuario(rol), CLIENTE);
      expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
    }
  });

  it('ajeno, inexistente o con un id que no es UUID da 404 con el mismo mensaje; el financiero 403', async () => {
    await expect(montar({ acceso: null }).service.obtener(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
    const mal = montar();
    await expect(mal.service.obtener(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
    expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    await expect(montar().service.obtener(usuario('administrador financiero'), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ClientesLecturaService.actualizar', () => {
  it.each(['administrador', 'auxiliar administrativo', 'administrador financiero'])('el rol "%s" no modifica (403) y no toca la base', async (rol) => {
    const { service, prisma } = montar();
    await expect(service.actualizar(usuario(rol), CLIENTE, dto({ nombre: 'X' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un cliente ajeno o inexistente da 404 y no abre transacción', async () => {
    const { service, prisma } = montar({ acceso: null });
    await expect(service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'X' }))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un cliente pausado da 409 sin abrir transacción; si se pausó entre la validación y el UPDATE también 409', async () => {
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'X' }))).rejects.toBeInstanceOf(ConflictException);
    expect(pausado.prisma.$transaction).not.toHaveBeenCalled();
    const carrera = montar({ pausadoEnFila: true });
    await expect(carrera.service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'X' }))).rejects.toBeInstanceOf(ConflictException);
    expect(carrera.tx.clientes.update).not.toHaveBeenCalled();
  });

  it('actualiza solo lo enviado, bloquea la fila antes del UPDATE y no toca asesor_id', async () => {
    const { service, tx, orden } = montar();
    await service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'Nuevo', telefono: '999' }));
    expect(orden).toEqual(['fila', 'update']);
    const args = tx.clientes.update.mock.calls[0][0];
    expect(args.where).toEqual({ id: CLIENTE });
    expect(args.data).toEqual({ nombre: 'Nuevo', telefono: '999' });
    expect(args.data).not.toHaveProperty('asesor_id');
  });

  it('convierte las fechas a Date', async () => {
    const { service, tx } = montar();
    await service.actualizar(usuario('asesor'), CLIENTE, dto({ fecha_ingreso: '2026-01-02', fecha_nacimiento: '1980-03-04' }));
    expect(tx.clientes.update.mock.calls[0][0].data).toEqual({ fecha_ingreso: new Date('2026-01-02T00:00:00.000Z'), fecha_nacimiento: new Date('1980-03-04T00:00:00.000Z') });
  });

  it('una CURP nueva: bloqueo advisory, consulta que excluye al propio cliente y luego UPDATE', async () => {
    const { service, tx, orden } = montar();
    await service.actualizar(usuario('asesor'), CLIENTE, dto({ curp: 'abcd900515hqrxyza1' }));
    expect(orden).toEqual(['fila', 'bloqueo', 'consulta', 'update']);
    expect(tx.clientes.findFirst.mock.calls[0][0].where).toEqual({ curp: { equals: 'ABCD900515HQRXYZA1', mode: 'insensitive' }, id: { not: CLIENTE } });
  });

  it('una CURP repetida en otro cliente responde 409 y no actualiza', async () => {
    const { service, tx } = montar({ repetido: true });
    await expect(service.actualizar(usuario('asesor'), CLIENTE, dto({ curp: 'ABCD900515HQRXYZA1' }))).rejects.toThrow('Ya existe un cliente con esa CURP.');
    expect(tx.clientes.update).not.toHaveBeenCalled();
  });

  it('sin CURP en el cuerpo no hay bloqueo ni consulta de duplicados', async () => {
    const { service, orden } = montar();
    await service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'X' }));
    expect(orden).toEqual(['fila', 'update']);
  });

  it('un cuerpo vacío no abre transacción y devuelve el cliente tal cual', async () => {
    const { service, prisma } = montar();
    expect((await service.actualizar(usuario('asesor'), CLIENTE, dto({}))).id).toBe(CLIENTE);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un null responde 400 (no se vacían columnas del F0) sin abrir transacción', async () => {
    const { service, prisma } = montar();
    await expect(service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: null }))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('una llave foránea inexistente (P2003) responde 400; otros errores se propagan', async () => {
    const fk = montar();
    fk.tx.clientes.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
    await expect(fk.service.actualizar(usuario('asesor'), CLIENTE, dto({ afore_id: 999 }))).rejects.toBeInstanceOf(BadRequestException);
    const otro = montar();
    otro.tx.clientes.update.mockRejectedValue(new Error('boom'));
    await expect(otro.service.actualizar(usuario('asesor'), CLIENTE, dto({ nombre: 'X' }))).rejects.toThrow('boom');
  });
});

describe('ActualizarClienteF0Dto', () => {
  const errores = async (cuerpo: object) => validate(plainToInstance(ActualizarClienteF0Dto, cuerpo), { whitelist: true, forbidNonWhitelisted: true });

  it('un cuerpo vacío o con un solo campo es válido (todos opcionales)', async () => {
    expect(await errores({})).toHaveLength(0);
    expect(await errores({ nombre: 'Ana' })).toHaveLength(0);
  });

  it('asesor_id no se acepta (no hay reasignación) ni referido_por_cliente_id ni columnas internas', async () => {
    for (const extra of [{ asesor_id: OTRO }, { referido_por_cliente_id: OTRO }, { pausado: true }]) expect(await errores(extra)).not.toHaveLength(0);
  });

  it('la CURP se normaliza y usa el formato de Emilio; los rangos y enums de siempre se mantienen', async () => {
    expect(plainToInstance(ActualizarClienteF0Dto, { curp: ' abcd900515hqrxyza1 ' }).curp).toBe('ABCD900515HQRXYZA1');
    for (const malo of [{ curp: 'CURP-INVALIDA' }, { estado_civil: 'otro' }, { regimen_id: 32768 }, { dependientes_economicos: -1 }, { fecha_nacimiento: '2026-02-31' }, { nss: '1'.repeat(12) }]) {
      expect(await errores(malo)).not.toHaveLength(0);
    }
  });
});

describe('ClientesLecturaController (roles por ruta)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = ClientesLecturaController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => ClientesLecturaController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('declara los roles: lectura para los tres, PATCH solo el asesor', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ClientesLecturaController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    expect(Reflect.getMetadata(ROLES_KEY, proto.actualizar)).toEqual(['asesor']);
    expect(Reflect.getMetadata(ROLES_KEY, proto.listar)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, proto.obtener)).toBeUndefined();
  });

  it('GET lista y detalle: pasan asesor, auxiliar y administrador; el financiero 403', () => {
    for (const m of [proto.listar, proto.obtener]) {
      for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(m, rol))).toBe(true);
      expect(() => guard.canActivate(contexto(m, 'administrador financiero'))).toThrow(ForbiddenException);
    }
  });

  it('PATCH: solo el asesor', () => {
    expect(guard.canActivate(contexto(proto.actualizar, 'asesor'))).toBe(true);
    for (const rol of ['administrador', 'auxiliar administrativo', 'administrador financiero']) expect(() => guard.canActivate(contexto(proto.actualizar, rol))).toThrow(ForbiddenException);
  });

  it('no existe una ruta para reasignar el asesor', () => {
    expect(Object.getOwnPropertyNames(proto).filter((n) => /asesor|reasignar/i.test(n))).toEqual([]);
  });
});
