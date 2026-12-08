import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DiagnosticoColeccionesController } from './diagnostico-colecciones.controller';
import { aRespuestaEscenario, DiagnosticoColeccionesService, NO_ESCENARIO, NO_PERIODO, NO_PLAN, ORDEN_REPETIDO, SIN_DIAGNOSTICO } from './diagnostico-colecciones.service';
import { ActualizarEscenarioDto, ActualizarPeriodoDto, ActualizarPlanDto, CrearEscenarioDto, CrearPeriodoDto, CrearPlanDto } from './dto/colecciones.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DIAG = '88888888-8888-4888-8888-888888888888';
const ELEM = '55555555-5555-4555-8555-555555555555';
const NUL = String.fromCharCode(0);
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });
const duplicada = () => new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: '7' });

function montar(o: { acceso?: { id: string; pausado: boolean } | null; diagnostico?: object | null; pausadoEnBloqueo?: boolean; encontrado?: object | null; count?: number } = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const encontrado = o.encontrado === undefined ? { id: ELEM } : o.encontrado;
  const modelo = () => ({
    create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'n', ...data })),
    findFirst: jest.fn().mockResolvedValue(encontrado),
    update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: ELEM, ...data })),
    deleteMany: jest.fn().mockResolvedValue({ count: o.count ?? 1 }),
  });
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pausado: o.pausadoEnBloqueo ?? false }]),
    diagnostico_especializado: { findUnique: jest.fn().mockResolvedValue(o.diagnostico === undefined ? { id: DIAG } : o.diagnostico) },
    escenario_pension: modelo(),
    plan_accion: modelo(),
    periodos_inconsistencias: modelo(),
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    escenario_pension: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new DiagnosticoColeccionesService(prisma as never) };
}
const u = usuario('asesor');

describe('DiagnosticoColeccionesService', () => {
  it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en las doce operaciones sin tocar la base', async (rol) => {
    const { service, prisma } = montar();
    const x = usuario(rol);
    const llamadas = [
      () => service.listarEscenarios(x, CLIENTE),
      () => service.crearEscenario(x, CLIENTE, { nombre_escenario: 'a', orden: 1 }),
      () => service.actualizarEscenario(x, CLIENTE, ELEM, {}),
      () => service.eliminarEscenario(x, CLIENTE, ELEM),
      () => service.listarPeriodos(x, CLIENTE),
      () => service.crearPeriodo(x, CLIENTE, {} as never),
      () => service.actualizarPeriodo(x, CLIENTE, ELEM, {}),
      () => service.eliminarPeriodo(x, CLIENTE, ELEM),
      () => service.listarPlan(x, CLIENTE),
      () => service.crearPlan(x, CLIENTE, { accion: 'a' }),
      () => service.actualizarPlan(x, CLIENTE, ELEM, {}),
      () => service.eliminarPlan(x, CLIENTE, ELEM),
    ];
    for (const llamar of llamadas) await expect(llamar()).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cliente ajeno 404; pausado se lee y no se escribe (409, también si se pausó durante el bloqueo)', async () => {
    await expect(montar({ acceso: null }).service.crearPlan(u, CLIENTE, { accion: 'a' })).rejects.toBeInstanceOf(NotFoundException);
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.listarEscenarios(u, CLIENTE)).resolves.toEqual([]);
    const escrituras = [
      () => pausado.service.crearEscenario(u, CLIENTE, { nombre_escenario: 'a', orden: 1 }),
      () => pausado.service.eliminarEscenario(u, CLIENTE, ELEM),
      () => pausado.service.crearPeriodo(u, CLIENTE, {} as never),
      () => pausado.service.actualizarPlan(u, CLIENTE, ELEM, {}),
    ];
    for (const escribir of escrituras) await expect(escribir()).rejects.toBeInstanceOf(ConflictException);
    expect(pausado.prisma.$transaction).not.toHaveBeenCalled();
    const alBloquear = montar({ pausadoEnBloqueo: true });
    await expect(alBloquear.service.crearPlan(u, CLIENTE, { accion: 'a' })).rejects.toBeInstanceOf(ConflictException);
    expect(alBloquear.tx.plan_accion.create).not.toHaveBeenCalled();
  });

  it('escenarios y plan exigen el diagnóstico (409) y los periodos no', async () => {
    const sin = montar({ diagnostico: null });
    await expect(sin.service.crearEscenario(u, CLIENTE, { nombre_escenario: 'a', orden: 1 })).rejects.toMatchObject({ message: SIN_DIAGNOSTICO });
    await expect(sin.service.crearPlan(u, CLIENTE, { accion: 'a' })).rejects.toMatchObject({ message: SIN_DIAGNOSTICO });
    await expect(sin.service.crearPeriodo(u, CLIENTE, { nombre_patron: 'x' } as never)).resolves.toMatchObject({ cliente_id: CLIENTE });
  });

  it('el orden repetido (P2002) es 409 en alta y edición; otros errores se relanzan', async () => {
    const m = montar();
    m.tx.escenario_pension.create.mockRejectedValueOnce(duplicada());
    await expect(m.service.crearEscenario(u, CLIENTE, { nombre_escenario: 'a', orden: 1 })).rejects.toMatchObject({ message: ORDEN_REPETIDO });
    m.tx.escenario_pension.update.mockRejectedValueOnce(duplicada());
    await expect(m.service.actualizarEscenario(u, CLIENTE, ELEM, { orden: 2 })).rejects.toMatchObject({ message: ORDEN_REPETIDO });
    m.tx.escenario_pension.create.mockRejectedValueOnce(new Error('boom'));
    await expect(m.service.crearEscenario(u, CLIENTE, { nombre_escenario: 'a', orden: 1 })).rejects.toThrow('boom');
  });

  it('PATCH: elemento ajeno o inexistente 404; sin cambios no escribe; con cambios envía solo lo definido (null borra)', async () => {
    const m = montar({ encontrado: null });
    await expect(m.service.actualizarEscenario(u, CLIENTE, ELEM, { orden: 1 })).rejects.toMatchObject({ message: NO_ESCENARIO });
    await expect(m.service.actualizarPeriodo(u, CLIENTE, ELEM, {})).rejects.toMatchObject({ message: NO_PERIODO });
    await expect(m.service.actualizarPlan(u, CLIENTE, ELEM, {})).rejects.toMatchObject({ message: NO_PLAN });
    const ok = montar();
    await ok.service.actualizarEscenario(u, CLIENTE, ELEM, {});
    expect(ok.tx.escenario_pension.update).not.toHaveBeenCalled();
    await ok.service.actualizarEscenario(u, CLIENTE, ELEM, { semanas_proyectadas: null, nombre_escenario: 'X' });
    expect(ok.tx.escenario_pension.update).toHaveBeenCalledWith({ where: { id: ELEM }, data: { semanas_proyectadas: null, nombre_escenario: 'X' } });
    await ok.service.actualizarPlan(u, CLIENTE, ELEM, { fecha_objetivo: '2027-03-15' });
    expect(ok.tx.plan_accion.update.mock.calls[0][0].data.fecha_objetivo).toEqual(new Date('2027-03-15T00:00:00.000Z'));
  });

  it('DELETE: sin filas borradas es 404 y el borrado filtra por cliente', async () => {
    const m = montar({ count: 0 });
    await expect(m.service.eliminarEscenario(u, CLIENTE, ELEM)).rejects.toMatchObject({ message: NO_ESCENARIO });
    await expect(m.service.eliminarPeriodo(u, CLIENTE, ELEM)).rejects.toMatchObject({ message: NO_PERIODO });
    await expect(m.service.eliminarPlan(u, CLIENTE, ELEM)).rejects.toMatchObject({ message: NO_PLAN });
    expect(m.tx.plan_accion.deleteMany).toHaveBeenCalledWith({ where: { id: ELEM, diagnostico_especializado: { cliente_id: CLIENTE } } });
    expect(m.tx.periodos_inconsistencias.deleteMany).toHaveBeenCalledWith({ where: { id: ELEM, cliente_id: CLIENTE } });
  });

  it('plan: estatus pendiente por omisión y la fecha se guarda como medianoche UTC', async () => {
    const { service, tx } = montar();
    await service.crearPlan(u, CLIENTE, { accion: 'a', fecha_objetivo: '2027-03-15' });
    expect(tx.plan_accion.create.mock.calls[0][0].data).toEqual({ diagnostico_id: DIAG, accion: 'a', fecha_objetivo: new Date('2027-03-15T00:00:00.000Z'), estatus: 'pendiente', observaciones: null });
  });

  it('los importes de un escenario salen como número', () => {
    expect(aRespuestaEscenario({ id: 'x', pension_mensual_estimada: new Prisma.Decimal('15000.50'), incremento_mensual: null, nombre_escenario: 'A' })).toEqual({ id: 'x', pension_mensual_estimada: 15000.5, incremento_mensual: null, nombre_escenario: 'A' });
  });
});

describe('DTO de escenarios, periodos y plan', () => {
  const errores = async (clase: new () => object, valor: object) => (await validate(plainToInstance(clase, valor) as object, { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  const periodo = { nombre_patron: 'P', periodo_reclamado: '2001', semanas_esperadas: 10, evidencia_disponible: 'e', accion_sugerida: 'a' };
  it('aceptan lo válido', async () => {
    expect(await errores(CrearEscenarioDto, { nombre_escenario: 'A', orden: 3, pension_mensual_estimada: 1.5, meses_recuperacion_inversion: 12.5, semanas_proyectadas: null })).toEqual([]);
    expect(await errores(ActualizarEscenarioDto, {})).toEqual([]);
    expect(await errores(CrearPeriodoDto, periodo)).toEqual([]);
    expect(await errores(ActualizarPeriodoDto, { estatus: 'recuperado' })).toEqual([]);
    expect(await errores(CrearPlanDto, { accion: 'a', fecha_objetivo: '2027-01-31', observaciones: null })).toEqual([]);
    expect(await errores(ActualizarPlanDto, { fecha_objetivo: null })).toEqual([]);
  });
  it('rechazan inválidos, null en campos obligatorios al editar, NUL y campos extra', async () => {
    const malos: Array<[new () => object, object]> = [
      [CrearEscenarioDto, {}],
      [CrearEscenarioDto, { nombre_escenario: 'A', orden: 4 }],
      [CrearEscenarioDto, { nombre_escenario: 'A', orden: 1, incremento_mensual: -1 }],
      [CrearEscenarioDto, { nombre_escenario: 'A', orden: 1, meses_recuperacion_inversion: 1.25 }],
      [CrearEscenarioDto, { nombre_escenario: 'A', orden: 1, otro: 1 }],
      [ActualizarEscenarioDto, { nombre_escenario: null }],
      [ActualizarEscenarioDto, { orden: null }],
      [ActualizarEscenarioDto, { orden: 0 }],
      [CrearPeriodoDto, {}],
      [CrearPeriodoDto, { ...periodo, semanas_esperadas: -1 }],
      [CrearPeriodoDto, { ...periodo, estatus: 'x' }],
      [CrearPeriodoDto, { ...periodo, accion_sugerida: `a${NUL}` }],
      [ActualizarPeriodoDto, { nombre_patron: null }],
      [ActualizarPeriodoDto, { semanas_esperadas: null }],
      [ActualizarPeriodoDto, { estatus: null }],
      [CrearPlanDto, {}],
      [CrearPlanDto, { accion: 'a', fecha_objetivo: '2027-02-30' }],
      [CrearPlanDto, { accion: 'a', estatus: 'x' }],
      [ActualizarPlanDto, { accion: null }],
      [ActualizarPlanDto, { estatus: null }],
      [ActualizarPlanDto, { fecha_objetivo: 'x' }],
    ];
    for (const [clase, valor] of malos) expect({ clase: clase.name, valor, conErrores: (await errores(clase, valor)).length > 0 }).toEqual({ clase: clase.name, valor, conErrores: true });
  });
});

describe('DiagnosticoColeccionesController: roles', () => {
  const guard = new RolesGuard(new Reflector());
  const permite = (nombre: string | null, metodo: keyof DiagnosticoColeccionesController) => {
    const ctx = { getHandler: () => DiagnosticoColeccionesController.prototype[metodo], getClass: () => DiagnosticoColeccionesController, switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: nombre ? { nombre } : null } }) }) } as unknown as ExecutionContext;
    try {
      return guard.canActivate(ctx) === true;
    } catch {
      return false;
    }
  };
  it('las doce rutas declaran solo al asesor', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DiagnosticoColeccionesController)).toEqual(['asesor']);
    const metodos = ['listarEscenarios', 'crearEscenario', 'actualizarEscenario', 'eliminarEscenario', 'listarPeriodos', 'crearPeriodo', 'actualizarPeriodo', 'eliminarPeriodo', 'listarPlan', 'crearPlan', 'actualizarPlan', 'eliminarPlan'] as const;
    for (const m of metodos) {
      expect(permite('asesor', m)).toBe(true);
      for (const otro of ['auxiliar administrativo', 'administrador', 'administrador financiero', null]) expect(permite(otro, m)).toBe(false);
    }
  });
});
