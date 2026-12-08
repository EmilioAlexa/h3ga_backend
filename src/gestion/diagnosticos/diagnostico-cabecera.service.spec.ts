import { ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { Prisma } from '../../generated/prisma/client';
import { DiagnosticoCabeceraController } from './diagnostico-cabecera.controller';
import { DiagnosticoCabeceraService, DIAGNOSTICO_YA_EXISTE, SIN_DIAGNOSTICO_PARA_EDITAR, aRespuesta } from './diagnostico-cabecera.service';
import { DiagnosticoCatalogosController } from './diagnostico-catalogos.controller';
import { DiagnosticoCatalogosService } from './diagnostico-catalogos.service';
import { ActualizarDiagnosticoDto, CrearDiagnosticoDto } from './dto/diagnostico-cabecera.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  existente?: object | null;
  pausadoEnBloqueo?: boolean;
  errorAlCrear?: unknown;
}
function montar(o: Opciones = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pausado: o.pausadoEnBloqueo ?? false }]),
    diagnostico_especializado: {
      findUnique: jest.fn().mockResolvedValue(o.existente === undefined ? null : o.existente),
      create: jest.fn().mockImplementation(({ data }) => (o.errorAlCrear ? Promise.reject(o.errorAlCrear) : Promise.resolve({ id: 'd1', ...data }))),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'd1', ...data })),
    },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    diagnostico_especializado: { findUnique: jest.fn().mockResolvedValue(o.existente === undefined ? null : o.existente) },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new DiagnosticoCabeceraService(prisma as never) };
}

describe('DiagnosticoCabeceraService', () => {
  describe('acceso (solo el asesor)', () => {
    it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en leer, crear y actualizar sin tocar la base', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.obtener(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.crear(usuario(rol), CLIENTE, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.actualizar(usuario(rol), CLIENTE, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('un cliente ajeno o inexistente da 404 sin escribir; el acceso filtra por asesor', async () => {
      const { service, prisma } = montar({ acceso: null });
      await expect(service.obtener(usuario('asesor'), CLIENTE)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.crear(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.actualizar(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual({ id: CLIENTE, asesor_id: ID });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('un cliente pausado se lee y no se escribe (409, también si se pausó durante el bloqueo)', async () => {
      const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
      await expect(pausado.service.obtener(usuario('asesor'), CLIENTE)).resolves.toBeNull();
      await expect(pausado.service.crear(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
      await expect(pausado.service.actualizar(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
      expect(pausado.prisma.$transaction).not.toHaveBeenCalled();
      const carrera = montar({ pausadoEnBloqueo: true, existente: { id: 'd1' } });
      await expect(carrera.service.crear(usuario('asesor'), CLIENTE, {})).rejects.toBeInstanceOf(ConflictException);
      await expect(carrera.service.actualizar(usuario('asesor'), CLIENTE, { edad_objetivo_pension: 60 })).rejects.toBeInstanceOf(ConflictException);
      expect(carrera.tx.diagnostico_especializado.create).not.toHaveBeenCalled();
      expect(carrera.tx.diagnostico_especializado.update).not.toHaveBeenCalled();
    });
  });

  describe('obtener', () => {
    it('sin diagnóstico responde null; con él, la fila con fechas AAAA-MM-DD y números', async () => {
      expect(await montar().service.obtener(usuario('asesor'), CLIENTE)).toBeNull();
      const fila = { id: 'd1', cliente_id: CLIENTE, fecha_analisis: new Date('2026-10-01T00:00:00Z'), fecha_ultima_baja: null, ultimo_salario_cotizado: new Prisma.Decimal('1234.50'), edad_objetivo_pension: 60 };
      const r = await montar({ existente: fila }).service.obtener(usuario('asesor'), CLIENTE);
      expect(r).toMatchObject({ fecha_analisis: '2026-10-01', fecha_ultima_baja: null, ultimo_salario_cotizado: 1234.5, edad_objetivo_pension: 60 });
    });

    it('aRespuesta no toca los demás campos ni inventa los ausentes', () => {
      expect(aRespuesta({ id: 'x', comentarios_cliente: 'a' })).toEqual({ id: 'x', comentarios_cliente: 'a' });
    });
  });

  describe('crear', () => {
    it('asesor_id es el que llama y cliente_id el del alcance (no los del cuerpo); fecha_analisis es hoy si no se envía', async () => {
      const { service, tx } = montar();
      await service.crear(usuario('asesor'), CLIENTE, { edad_objetivo_pension: 60 });
      const data = tx.diagnostico_especializado.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ cliente_id: CLIENTE, asesor_id: ID, edad_objetivo_pension: 60 });
      expect(data.fecha_analisis).toBeInstanceOf(Date);
      expect(data.fecha_analisis.toISOString().slice(10)).toBe('T00:00:00.000Z');
    });

    it('una fecha enviada se guarda como fecha y las fechas enviadas como null/undefined no pisan', async () => {
      const { service, tx } = montar();
      await service.crear(usuario('asesor'), CLIENTE, { fecha_analisis: '2026-10-01', fecha_ultima_baja: null, comentarios_cliente: undefined });
      const data = tx.diagnostico_especializado.create.mock.calls[0][0].data;
      expect(data.fecha_analisis.toISOString()).toBe('2026-10-01T00:00:00.000Z');
      expect(data.fecha_ultima_baja).toBeNull();
      expect(Object.keys(data)).not.toContain('comentarios_cliente');
    });

    it('si el cliente ya tiene diagnóstico, 409 sin crear; también si la base responde unicidad (P2002)', async () => {
      const ya = montar({ existente: { id: 'd1' } });
      await expect(ya.service.crear(usuario('asesor'), CLIENTE, {})).rejects.toThrow(DIAGNOSTICO_YA_EXISTE);
      expect(ya.tx.diagnostico_especializado.create).not.toHaveBeenCalled();
      const error = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
      const carrera = montar({ errorAlCrear: error });
      await expect(carrera.service.crear(usuario('asesor'), CLIENTE, {})).rejects.toThrow(DIAGNOSTICO_YA_EXISTE);
      const otro = montar({ errorAlCrear: new Error('boom') });
      await expect(otro.service.crear(usuario('asesor'), CLIENTE, {})).rejects.toThrow('boom');
    });

    it('bloquea la fila del cliente (FOR UPDATE, con el id como parámetro) antes de crear', async () => {
      const { service, tx } = montar();
      await service.crear(usuario('asesor'), CLIENTE, {});
      const sql = tx.$queryRaw.mock.calls[0][0];
      expect(sql.strings.join('?')).toMatch(/FROM clientes WHERE id = \?::uuid FOR UPDATE/);
      expect(sql.values).toEqual([CLIENTE]);
    });
  });

  describe('actualizar', () => {
    it('sin diagnóstico: 404; con {} no escribe; lo omitido no se toca y null borra; actualizado_en cambia', async () => {
      const sin = montar();
      await expect(sin.service.actualizar(usuario('asesor'), CLIENTE, {})).rejects.toThrow(SIN_DIAGNOSTICO_PARA_EDITAR);
      const { service, tx } = montar({ existente: { id: 'd1', cliente_id: CLIENTE } });
      await service.actualizar(usuario('asesor'), CLIENTE, {});
      expect(tx.diagnostico_especializado.update).not.toHaveBeenCalled();
      await service.actualizar(usuario('asesor'), CLIENTE, { comentarios_cliente: null, edad_objetivo_pension: 61, fecha_ultima_baja: '2026-01-31', semanas_efectivas_pension: undefined });
      const args = tx.diagnostico_especializado.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 'd1' });
      expect(args.data.comentarios_cliente).toBeNull();
      expect(args.data.edad_objetivo_pension).toBe(61);
      expect(args.data.fecha_ultima_baja.toISOString()).toBe('2026-01-31T00:00:00.000Z');
      expect(args.data.actualizado_en).toBeInstanceOf(Date);
      expect(Object.keys(args.data)).not.toContain('semanas_efectivas_pension');
    });
  });
});

describe('DTO de la cabecera', () => {
  const errores = async (clase: new () => object, datos: object) => (await validate(plainToInstance(clase, datos), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property).sort();
  const NUL = String.fromCharCode(0);

  it('acepta {} y los valores válidos; null limpia', async () => {
    expect(await errores(CrearDiagnosticoDto, {})).toEqual([]);
    expect(await errores(CrearDiagnosticoDto, { fecha_analisis: '2026-10-01', tipo_pension_probable: 'cesantia', edad_objetivo_pension: 60, ultimo_salario_cotizado: 1234.5, conclusion_modalidad_10: 'aplica', trabaja_cuenta_propia: 'parcialmente', conviene_pensionar_ahora: 'depende_escenario' })).toEqual([]);
    expect(await errores(ActualizarDiagnosticoDto, { comentarios_cliente: null, edad_objetivo_pension: null, tipo_pension_probable: null, fecha_ultima_baja: null })).toEqual([]);
  });

  it.each([
    ['enum', { tipo_pension_probable: 'jubilacion' }, 'tipo_pension_probable'],
    ['enum m10', { conclusion_modalidad_10: 'tal vez' }, 'conclusion_modalidad_10'],
    ['edad negativa', { edad_objetivo_pension: -1 }, 'edad_objetivo_pension'],
    ['edad 121', { edad_objetivo_pension: 121 }, 'edad_objetivo_pension'],
    ['semanas decimales', { semanas_efectivas_pension: 10.5 }, 'semanas_efectivas_pension'],
    ['semanas enormes', { semanas_efectivas_pension: 3000000000 }, 'semanas_efectivas_pension'],
    ['meses m40 > smallint', { meses_propuestos_m40: 40000 }, 'meses_propuestos_m40'],
    ['fecha inválida', { fecha_ultima_baja: 'ayer' }, 'fecha_ultima_baja'],
    ['fecha imposible', { fecha_ultima_baja: '2026-02-30' }, 'fecha_ultima_baja'],
    ['3 decimales', { ultimo_salario_cotizado: 1.234 }, 'ultimo_salario_cotizado'],
    ['dinero enorme', { ingreso_mensual_aproximado: 1e12 }, 'ingreso_mensual_aproximado'],
    ['dinero negativo', { salario_propuesto_m40: -1 }, 'salario_propuesto_m40'],
    ['booleano como texto', { cotizo_antes_julio_1997: 'si' }, 'cotizo_antes_julio_1997'],
    ['texto como número', { comentarios_cliente: 5 }, 'comentarios_cliente'],
    ['NUL', { comentarios_cliente: `a${NUL}b` }, 'comentarios_cliente'],
    ['asesor_id', { asesor_id: ID }, 'asesor_id'],
    ['cliente_id', { cliente_id: ID }, 'cliente_id'],
    ['creado_en', { creado_en: '2020-01-01' }, 'creado_en'],
  ])('rechaza %s', async (_caso, cuerpo, campo) => {
    expect(await errores(CrearDiagnosticoDto, cuerpo)).toEqual([campo]);
    expect(await errores(ActualizarDiagnosticoDto, cuerpo)).toEqual([campo]);
  });
});

describe('Controladores del F1 (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (clase: new (...a: never[]) => object, handler: unknown, rol: string): ExecutionContext =>
    ({ getHandler: () => handler, getClass: () => clase, switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }) }) as unknown as ExecutionContext;

  it('la cabecera es solo del asesor: auxiliar, administrador y financiero reciben 403', () => {
    const proto = DiagnosticoCabeceraController.prototype;
    expect(Reflect.getMetadata(ROLES_KEY, DiagnosticoCabeceraController)).toEqual(['asesor']);
    for (const m of [proto.obtener, proto.crear, proto.actualizar]) {
      expect(guard.canActivate(contexto(DiagnosticoCabeceraController, m, 'asesor'))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) expect(() => guard.canActivate(contexto(DiagnosticoCabeceraController, m, rol))).toThrow(ForbiddenException);
    }
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort()).toEqual(['actualizar', 'crear', 'obtener']);
  });

  it('los 8 catálogos los leen asesor, auxiliar y administrador; el financiero recibe 403; todos son lectura', () => {
    const proto = DiagnosticoCatalogosController.prototype;
    const metodos = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(metodos).toHaveLength(8);
    for (const nombre of metodos) {
      const m = (proto as unknown as Record<string, unknown>)[nombre];
      for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(DiagnosticoCatalogosController, m, rol))).toBe(true);
      expect(() => guard.canActivate(contexto(DiagnosticoCatalogosController, m, 'administrador financiero'))).toThrow(ForbiddenException);
    }
  });
});

describe('DiagnosticoCatalogosService', () => {
  it('cada catálogo lee su tabla completa, solo id y nombre, ordenado por id', async () => {
    const tablas = ['estrategia_recomendada_tipo', 'objetivo_diagnostico', 'tipo_inconsistencia_detectada', 'tipo_gestion_recuperacion', 'tipo_evidencia_recuperacion', 'objetivo_modalidad_10', 'objetivo_modalidad_40', 'tipo_documento_diagnostico'];
    const prisma = Object.fromEntries(tablas.map((t) => [t, { findMany: jest.fn().mockResolvedValue([{ id: 1, nombre: t }]) }]));
    const s = new DiagnosticoCatalogosService(prisma as never);
    const llamadas = [s.estrategiasRecomendadas(), s.objetivosDiagnostico(), s.tiposInconsistencia(), s.tiposGestionRecuperacion(), s.tiposEvidenciaRecuperacion(), s.objetivosModalidad10(), s.objetivosModalidad40(), s.documentosDiagnostico()];
    const r = await Promise.all(llamadas);
    expect(r.map((x) => x[0].nombre)).toEqual(tablas);
    for (const t of tablas) expect(prisma[t].findMany).toHaveBeenCalledWith({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } });
  });
});
