import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DiagnosticoPatrimonialController } from './diagnostico-patrimonial.controller';
import { aRespuestaPatrimonial, DiagnosticoPatrimonialService, SIN_DIAGNOSTICO, SIN_PATRIMONIAL } from './diagnostico-patrimonial.service';
import { GuardarPatrimonialDto, HijoDto, ReemplazarHijosDto } from './dto/patrimonial.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DIAG = '88888888-8888-4888-8888-888888888888';
const PATR = '99999999-9999-4999-8999-999999999999';
const u2 = () => usuario('asesor');
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(o: { acceso?: { id: string; pausado: boolean } | null; diagnostico?: object | null; patrimonial?: object | null; pausadoEnBloqueo?: boolean } = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const patrimonial = o.patrimonial === undefined ? { id: PATR } : o.patrimonial;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pausado: o.pausadoEnBloqueo ?? false }]),
    diagnostico_especializado: { findUnique: jest.fn().mockResolvedValue(o.diagnostico === undefined ? { id: DIAG } : o.diagnostico) },
    situacion_patrimonial: { findUnique: jest.fn().mockResolvedValue(patrimonial), upsert: jest.fn().mockImplementation(({ create }) => Promise.resolve({ id: PATR, ...create })) },
    situacion_patrimonial_hijos: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }), create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'h', ...data })) },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    situacion_patrimonial: { findFirst: jest.fn().mockResolvedValue(patrimonial) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    situacion_patrimonial_hijos: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new DiagnosticoPatrimonialService(prisma as never) };
}

describe('DiagnosticoPatrimonialService', () => {
  it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en las cinco operaciones sin tocar la base', async (rol) => {
    const { service, prisma } = montar();
    const u = usuario(rol);
    await expect(service.obtener(u, CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.guardar(u, CLIENTE, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listarHijos(u, CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.agregarHijo(u, CLIENTE, { edad: 3 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reemplazarHijos(u, CLIENTE, [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cliente ajeno 404; pausado se lee y no se escribe (409, también si se pausó durante el bloqueo)', async () => {
    await expect(montar({ acceso: null }).service.guardar(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(NotFoundException);
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.obtener(usuario('asesor'), CLIENTE)).resolves.toEqual({ id: PATR });
    for (const escribir of [
      () => pausado.service.guardar(usuario('asesor'), CLIENTE, {}),
      () => pausado.service.agregarHijo(usuario('asesor'), CLIENTE, { edad: 1 }),
      () => pausado.service.reemplazarHijos(usuario('asesor'), CLIENTE, []),
    ]) await expect(escribir()).rejects.toBeInstanceOf(ConflictException);
    expect(pausado.prisma.$transaction).not.toHaveBeenCalled();
    const alBloquear = montar({ pausadoEnBloqueo: true });
    await expect(alBloquear.service.guardar(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
    expect(alBloquear.tx.situacion_patrimonial.upsert).not.toHaveBeenCalled();
  });

  it('guardar: sin diagnóstico 409; con diagnóstico hace upsert por diagnostico_f1_id y lo no enviado queda en null', async () => {
    const sin = montar({ diagnostico: null });
    await expect(sin.service.guardar(usuario('asesor'), CLIENTE, {})).rejects.toMatchObject({ message: SIN_DIAGNOSTICO });
    const { service, tx } = montar();
    const r = await service.guardar(usuario('asesor'), CLIENTE, { ingreso_mensual: 1500.5, estado_civil: 'casado' });
    const llamada = tx.situacion_patrimonial.upsert.mock.calls[0][0];
    expect(llamada.where).toEqual({ diagnostico_f1_id: DIAG });
    expect(llamada.create).toMatchObject({ diagnostico_f1_id: DIAG, ingreso_mensual: 1500.5, estado_civil: 'casado', seguros: null, edad_conyuge: null, saldo_cuenta_individual: null });
    expect(llamada.update).toEqual(expect.not.objectContaining({ diagnostico_f1_id: expect.anything() }));
    expect(Object.keys(llamada.update)).toHaveLength(14);
    expect(r.id).toBe(PATR);
  });

  it('los importes salen como número y las demás columnas no cambian', () => {
    const r = aRespuestaPatrimonial({ id: 'x', saldo_cuenta_individual: new Prisma.Decimal('1234.50'), ingreso_mensual: null, seguros: 'GMM' });
    expect(r).toEqual({ id: 'x', saldo_cuenta_individual: 1234.5, ingreso_mensual: null, seguros: 'GMM' });
  });

  it('hijos: POST y PUT sin situación patrimonial dan 409; el PUT borra y reinserta en la misma transacción con discapacidad false por omisión', async () => {
    const sin = montar({ patrimonial: null });
    await expect(sin.service.agregarHijo(usuario('asesor'), CLIENTE, { edad: 4 })).rejects.toMatchObject({ message: SIN_PATRIMONIAL });
    await expect(sin.service.reemplazarHijos(usuario('asesor'), CLIENTE, [])).rejects.toMatchObject({ message: SIN_PATRIMONIAL });
    expect(sin.tx.situacion_patrimonial_hijos.deleteMany).not.toHaveBeenCalled();
    const { service, tx, prisma } = montar();
    await service.reemplazarHijos(usuario('asesor'), CLIENTE, [{ edad: 5 }, { edad: 9, tiene_discapacidad: true }]);
    expect(tx.situacion_patrimonial_hijos.deleteMany).toHaveBeenCalledWith({ where: { situacion_patrimonial_id: PATR } });
    expect(tx.situacion_patrimonial_hijos.create.mock.calls.map((c) => c[0].data)).toEqual([
      { situacion_patrimonial_id: PATR, edad: 5, tiene_discapacidad: false },
      { situacion_patrimonial_id: PATR, edad: 9, tiene_discapacidad: true },
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('un fallo a la mitad del reemplazo se propaga (la transacción lo revierte) y no se traga el error', async () => {
    const { service, tx } = montar();
    tx.situacion_patrimonial_hijos.create.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'));
    await expect(service.reemplazarHijos(usuario('asesor'), CLIENTE, [{ edad: 1 }, { edad: 2 }])).rejects.toThrow('boom');
  });

  it('listar hijos: los pide del cliente en el orden de captura (orden_captura) y sin orden_captura en la respuesta', async () => {
    const { service, prisma } = montar({ patrimonial: null });
    await expect(service.listarHijos(u2(), CLIENTE)).resolves.toEqual([]);
    const args = prisma.situacion_patrimonial_hijos.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ situacion_patrimonial: { diagnostico_especializado: { cliente_id: CLIENTE } } });
    expect(args.orderBy).toEqual({ orden_captura: 'asc' });
    expect(Object.keys(args.select).sort()).toEqual(['edad', 'id', 'situacion_patrimonial_id', 'tiene_discapacidad']);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('DTO de la situación patrimonial', () => {
  const errores = async (clase: new () => object, valor: object) => (await validate(plainToInstance(clase, valor) as object, { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  it('acepta un cuerpo vacío y valores en rango', async () => {
    expect(await errores(GuardarPatrimonialDto, {})).toEqual([]);
    expect(await errores(GuardarPatrimonialDto, { saldo_cuenta_individual: 9999999999.99, edad_conyuge: 120, estado_salud: 'bueno', estado_civil: 'viudo', seguros: null })).toEqual([]);
  });
  it('rechaza negativos, exceso de decimales, fuera del NUMERIC(12,2), enums y enteros inválidos, NUL, campos extra', async () => {
    for (const malo of [{ ingreso_mensual: -1 }, { ingreso_mensual: 1.234 }, { ingreso_mensual: 10000000000 }, { estado_salud: 'pésimo' }, { estado_civil: 'x' }, { edad_conyuge: 121 }, { edad_conyuge: 1.5 }, { seguros: `a${String.fromCharCode(0)}b` }, { seguros: 5 }, { otro: 1 }]) {
      expect((await errores(GuardarPatrimonialDto, malo)).length).toBeGreaterThan(0);
    }
  });
  it('hijos: edad 0 a 120 entera, discapacidad booleana, máximo 100 y sin campos extra', async () => {
    expect(await errores(ReemplazarHijosDto, { items: [{ edad: 0 }, { edad: 120, tiene_discapacidad: true }] })).toEqual([]);
    expect(await errores(ReemplazarHijosDto, { items: [] })).toEqual([]);
    for (const malo of [{ items: [{ edad: -1 }] }, { items: [{ edad: 121 }] }, { items: [{ edad: 1.5 }] }, { items: [{}] }, { items: [{ edad: 1, tiene_discapacidad: 'si' }] }, { items: [{ edad: 1, x: 1 }] }, { items: 'no' }, { items: Array.from({ length: 101 }, () => ({ edad: 1 })) }, {}]) {
      expect((await errores(ReemplazarHijosDto, malo)).length).toBeGreaterThan(0);
    }
    expect(await errores(HijoDto, { edad: 3 })).toEqual([]);
  });
});

describe('DiagnosticoPatrimonialController: roles', () => {
  const guard = new RolesGuard(new Reflector());
  const permite = (nombre: string | null, metodo: keyof DiagnosticoPatrimonialController) => {
    const ctx = { getHandler: () => DiagnosticoPatrimonialController.prototype[metodo], getClass: () => DiagnosticoPatrimonialController, switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: nombre ? { nombre } : null } }) }) } as unknown as ExecutionContext;
    try { return guard.canActivate(ctx) === true; } catch { return false; }
  };
  it('las cinco rutas declaran solo al asesor', () => {
    for (const m of ['obtener', 'guardar', 'listarHijos', 'agregarHijo', 'reemplazarHijos'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, DiagnosticoPatrimonialController)).toEqual(['asesor']);
      expect(permite('asesor', m)).toBe(true);
      for (const otro of ['auxiliar administrativo', 'administrador', 'administrador financiero', null]) expect(permite(otro, m)).toBe(false);
    }
  });
});
