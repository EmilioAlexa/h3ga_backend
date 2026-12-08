import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DiagnosticoAnalisisController } from './diagnostico-analisis.controller';
import { aRespuestaRetroactivo, DiagnosticoAnalisisService, SIN_DIAGNOSTICO } from './diagnostico-analisis.service';
import { GuardarRecuperacionSemanasDto, GuardarRetroactivoDto } from './dto/analisis.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const DIAG = '88888888-8888-4888-8888-888888888888';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(o: { acceso?: { id: string; pausado: boolean } | null; diagnostico?: object | null; pausadoEnBloqueo?: boolean } = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pausado: o.pausadoEnBloqueo ?? false }]),
    diagnostico_especializado: { findUnique: jest.fn().mockResolvedValue(o.diagnostico === undefined ? { id: DIAG } : o.diagnostico) },
    analisis_recuperacion_semanas: { upsert: jest.fn().mockImplementation(({ create }) => Promise.resolve({ id: 'a1', ...create })) },
    analisis_modalidad40_retroactivo: { upsert: jest.fn().mockImplementation(({ create }) => Promise.resolve({ id: 'r1', ...create })) },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    analisis_recuperacion_semanas: { findFirst: jest.fn().mockResolvedValue(null) },
    analisis_modalidad40_retroactivo: { findFirst: jest.fn().mockResolvedValue(null) },
    clientesTx: tx,
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new DiagnosticoAnalisisService(prisma as never) };
}

describe('DiagnosticoAnalisisService', () => {
  it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en las cuatro operaciones sin tocar la base', async (rol) => {
    const { service, prisma } = montar();
    const u = usuario(rol);
    await expect(service.obtenerRecuperacion(u, CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.guardarRecuperacion(u, CLIENTE, { aplica: 'si' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.obtenerRetroactivo(u, CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.guardarRetroactivo(u, CLIENTE, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cliente ajeno 404; pausado se lee y no se escribe (409, también si se pausó durante el bloqueo)', async () => {
    const ajeno = montar({ acceso: null });
    await expect(ajeno.service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'si' })).rejects.toBeInstanceOf(NotFoundException);
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.obtenerRecuperacion(usuario('asesor'), CLIENTE)).resolves.toBeNull();
    await expect(pausado.service.obtenerRetroactivo(usuario('asesor'), CLIENTE)).resolves.toBeNull();
    await expect(pausado.service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'si' })).rejects.toBeInstanceOf(ConflictException);
    await expect(pausado.service.guardarRetroactivo(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
    expect(pausado.prisma.$transaction).not.toHaveBeenCalled();
    const carrera = montar({ pausadoEnBloqueo: true });
    await expect(carrera.service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'si' })).rejects.toBeInstanceOf(ConflictException);
    await expect(carrera.service.guardarRetroactivo(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
    expect(carrera.tx.analisis_recuperacion_semanas.upsert).not.toHaveBeenCalled();
    expect(carrera.tx.analisis_modalidad40_retroactivo.upsert).not.toHaveBeenCalled();
  });

  it('sin diagnóstico: 409 y no se guarda nada', async () => {
    const { service, tx } = montar({ diagnostico: null });
    await expect(service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'si' })).rejects.toThrow(SIN_DIAGNOSTICO);
    await expect(service.guardarRetroactivo(usuario('asesor'), CLIENTE, {})).rejects.toThrow(SIN_DIAGNOSTICO);
    expect(tx.analisis_recuperacion_semanas.upsert).not.toHaveBeenCalled();
    expect(tx.analisis_modalidad40_retroactivo.upsert).not.toHaveBeenCalled();
  });

  describe('recuperación de semanas', () => {
    it('lee por el cliente del alcance; PUT es upsert por diagnostico_id con aplica y observaciones (null si faltan)', async () => {
      const { service, prisma, tx } = montar();
      await service.obtenerRecuperacion(usuario('asesor'), CLIENTE);
      expect(prisma.analisis_recuperacion_semanas.findFirst.mock.calls[0][0].where).toEqual({ diagnostico_especializado: { cliente_id: CLIENTE } });
      await service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'requiere_mas_evidencia' });
      const args = tx.analisis_recuperacion_semanas.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ diagnostico_id: DIAG });
      expect(args.update).toEqual({ aplica: 'requiere_mas_evidencia', observaciones: null });
      expect(args.create).toEqual({ diagnostico_id: DIAG, aplica: 'requiere_mas_evidencia', observaciones: null });
    });

    it('NO escribe en clientes: la transacción solo toca el diagnóstico y el análisis', async () => {
      const { service, tx } = montar();
      await service.guardarRecuperacion(usuario('asesor'), CLIENTE, { aplica: 'si', observaciones: 'x' });
      expect(Object.keys(tx).sort()).toEqual(['$queryRaw', 'analisis_modalidad40_retroactivo', 'analisis_recuperacion_semanas', 'diagnostico_especializado']);
      const sql = tx.$queryRaw.mock.calls.map((c) => (c[0] as Prisma.Sql).strings.join('?'));
      expect(sql).toHaveLength(1);
      expect(sql[0]).toBe('SELECT pausado FROM clientes WHERE id = ?::uuid FOR UPDATE');
    });
  });

  describe('retroactivo', () => {
    it('PUT reemplaza: todos los campos van al upsert, los no enviados como null, y las fechas como Date', async () => {
      const { service, tx } = montar();
      await service.guardarRetroactivo(usuario('asesor'), CLIENTE, { fecha_solicitud: '2026-05-01', total_estimado_pagar: 1500.5, baja_por_mora_previa: false });
      const args = tx.analisis_modalidad40_retroactivo.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ diagnostico_id: DIAG });
      expect(args.update.fecha_solicitud.toISOString()).toBe('2026-05-01T00:00:00.000Z');
      expect(args.update).toMatchObject({ total_estimado_pagar: 1500.5, baja_por_mora_previa: false, comentarios: null, conclusion_retroactivo: null, fecha_propuesta_inicio_m40: null, meses_retroactivos_estimados: null });
      expect(Object.keys(args.update)).toHaveLength(11);
    });

    it('la lectura devuelve fechas AAAA-MM-DD e importes como número', () => {
      const r = aRespuestaRetroactivo({ id: 'r', diagnostico_id: 'd', fecha_solicitud: new Date('2026-05-01T00:00:00Z'), fecha_propuesta_inicio_m40: null, cuotas_estimadas: new Prisma.Decimal('1200.50'), total_estimado_pagar: null, comentarios: 'a' });
      expect(r).toMatchObject({ fecha_solicitud: '2026-05-01', fecha_propuesta_inicio_m40: null, cuotas_estimadas: 1200.5, total_estimado_pagar: null, comentarios: 'a' });
    });
  });
});

describe('DTO del análisis', () => {
  const errores = async (clase: new () => object, datos: object) => (await validate(plainToInstance(clase, datos), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property).sort();
  const NUL = String.fromCharCode(0);

  it('recuperación: aplica es obligatorio y del enum; no acepta semanas_imss_reconocidas (D3 pendiente) ni otros campos', async () => {
    expect(await errores(GuardarRecuperacionSemanasDto, { aplica: 'si' })).toEqual([]);
    for (const a of ['si', 'no', 'requiere_mas_evidencia']) expect(await errores(GuardarRecuperacionSemanasDto, { aplica: a, observaciones: 'x' })).toEqual([]);
    expect(await errores(GuardarRecuperacionSemanasDto, {})).toEqual(['aplica']);
    expect(await errores(GuardarRecuperacionSemanasDto, { aplica: 'tal vez' })).toEqual(['aplica']);
    expect(await errores(GuardarRecuperacionSemanasDto, { aplica: 'si', semanas_imss_reconocidas: 500 })).toEqual(['semanas_imss_reconocidas']);
    expect(await errores(GuardarRecuperacionSemanasDto, { aplica: 'si', observaciones: `a${NUL}` })).toEqual(['observaciones']);
    expect(await errores(GuardarRecuperacionSemanasDto, { aplica: 'si', diagnostico_id: ID })).toEqual(['diagnostico_id']);
  });

  it('retroactivo: todo opcional y null limpia; rangos, enums, fechas e importes validados', async () => {
    expect(await errores(GuardarRetroactivoDto, {})).toEqual([]);
    expect(await errores(GuardarRetroactivoDto, { fecha_solicitud: '2026-05-01', meses_retroactivos_estimados: 12, salario_diario_propuesto: 500.25, cuotas_estimadas: 1e9, baja_por_mora_previa: true, dentro_de_plazo_reingreso: 'requiere_validar', conclusion_retroactivo: 'conviene', comentarios: 'ok' })).toEqual([]);
    expect(await errores(GuardarRetroactivoDto, { fecha_solicitud: null, meses_retroactivos_estimados: null, comentarios: null, conclusion_retroactivo: null })).toEqual([]);
    for (const [campo, valor] of [['fecha_solicitud', '2026-02-30'], ['fecha_propuesta_inicio_m40', 'ayer'], ['meses_retroactivos_estimados', 40000], ['meses_retroactivos_estimados', -1], ['meses_retroactivos_estimados', 1.5], ['salario_diario_propuesto', 1e12], ['salario_diario_propuesto', -1], ['cuotas_estimadas', 1.234], ['total_estimado_pagar', 1e13], ['baja_por_mora_previa', 'si'], ['dentro_de_plazo_reingreso', 'x'], ['conclusion_retroactivo', 'x'], ['comentarios', 5], ['comentarios', `a${NUL}`], ['diagnostico_id', ID]] as const) {
      expect({ campo, e: await errores(GuardarRetroactivoDto, { [campo]: valor }) }).toEqual({ campo, e: [campo] });
    }
  });
});

describe('DiagnosticoAnalisisController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = DiagnosticoAnalisisController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({ getHandler: () => handler, getClass: () => DiagnosticoAnalisisController, switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }) }) as unknown as ExecutionContext;

  it('solo asesor en las cuatro rutas; auxiliar, administrador y financiero reciben 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DiagnosticoAnalisisController)).toEqual(['asesor']);
    for (const m of [proto.obtenerRecuperacion, proto.guardarRecuperacion, proto.obtenerRetroactivo, proto.guardarRetroactivo]) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) expect(() => guard.canActivate(contexto(m, rol))).toThrow(ForbiddenException);
    }
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor')).toHaveLength(4);
  });
});
