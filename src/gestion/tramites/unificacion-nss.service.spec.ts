import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { AgregarNssSecundarioDto, GuardarUnificacionNssDto } from './dto/unificacion-nss.dto';
import { UnificacionNssController } from './unificacion-nss.controller';
import {
  CORRECCION_NO_ENCONTRADA,
  NO_ES_UNIFICACION,
  PRIMERO_EL_DETALLE,
  PRINCIPAL_ES_SECUNDARIO,
  SECUNDARIO_ES_PRINCIPAL,
  SECUNDARIO_REPETIDO,
  SIN_DETALLE,
  TIPO_UNIFICACION_NSS,
  UnificacionNssService,
} from './unificacion-nss.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const CORRECCION = '55555555-5555-4555-8555-555555555555';
const DETALLE = '66666666-6666-4666-8666-666666666666';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });
const DTO = { nss_principal_elegido: '12345678901', criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' } as const;

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  correccion?: object | null;
  detalle?: object | null;
  secundario?: object | null;
  pausadoEnBloqueo?: boolean;
}
function montar(o: Opciones = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const correccion = o.correccion === undefined ? { id: CORRECCION, tipo_correccion: { nombre: TIPO_UNIFICACION_NSS }, unificacion_nss_detalle: null } : o.correccion;
  const detalle = o.detalle === undefined ? { id: DETALLE, nss_principal_elegido: '12345678901' } : o.detalle;
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    clientes: { findUnique: jest.fn().mockResolvedValue({ pausado: o.pausadoEnBloqueo ?? false }), findFirst: jest.fn().mockResolvedValue(acceso) },
    correcciones_cliente: { findFirst: jest.fn().mockResolvedValue(correccion) },
    unificacion_nss_detalle: {
      findUnique: jest.fn().mockResolvedValue(detalle),
      upsert: jest.fn().mockImplementation(({ create }) => Promise.resolve({ id: DETALLE, ...create })),
    },
    unificacion_nss_secundarios: {
      findFirst: jest.fn().mockResolvedValue(o.secundario ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 's1', ...data })),
    },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(db)),
  };
  return { db, service: new UnificacionNssService(db as never) };
}

describe('UnificacionNssService', () => {
  describe('acceso', () => {
    it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en las cuatro operaciones sin tocar la base', async (rol) => {
      const { db, service } = montar();
      const u = usuario(rol);
      await expect(service.obtener(u, CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.guardar(u, CLIENTE, CORRECCION, DTO)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.listarSecundarios(u, CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.agregarSecundario(u, CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.clientes.findFirst).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('cliente ajeno o inexistente: 404 sin leer ni escribir', async () => {
      const { db, service } = montar({ acceso: null });
      const u = usuario('asesor');
      await expect(service.obtener(u, CLIENTE, CORRECCION)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.guardar(u, CLIENTE, CORRECCION, DTO)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.listarSecundarios(u, CLIENTE, CORRECCION)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.agregarSecundario(u, CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toBeInstanceOf(NotFoundException);
      expect(db.correcciones_cliente.findFirst).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('un cliente pausado se lee; las escrituras dan 409 sin abrir transacción', async () => {
      const { db, service } = montar({ acceso: { id: CLIENTE, pausado: true } });
      const u = usuario('asesor');
      await expect(service.obtener(u, CLIENTE, CORRECCION)).resolves.toBeDefined();
      await expect(service.listarSecundarios(u, CLIENTE, CORRECCION)).resolves.toEqual([]);
      await expect(service.guardar(u, CLIENTE, CORRECCION, DTO)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.agregarSecundario(u, CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toBeInstanceOf(ConflictException);
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('si el cliente se pausó entre la comprobación y el bloqueo, también 409 y no se escribe', async () => {
      const { db, service } = montar({ pausadoEnBloqueo: true });
      const u = usuario('asesor');
      await expect(service.guardar(u, CLIENTE, CORRECCION, DTO)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.agregarSecundario(u, CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toBeInstanceOf(ConflictException);
      expect(db.unificacion_nss_detalle.upsert).not.toHaveBeenCalled();
      expect(db.unificacion_nss_secundarios.create).not.toHaveBeenCalled();
    });
  });

  describe('obtener y listar', () => {
    it('la corrección se busca por id Y por cliente; si no es del cliente, 404', async () => {
      const { db, service } = montar();
      await service.obtener(usuario('asesor'), CLIENTE, CORRECCION);
      expect(db.correcciones_cliente.findFirst.mock.calls[0][0].where).toEqual({ id: CORRECCION, cliente_id: CLIENTE });
      const sin = montar({ correccion: null });
      await expect(sin.service.obtener(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
      await expect(sin.service.listarSecundarios(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
    });

    it('sin detalle, obtener da 404 con su mensaje', async () => {
      const { service } = montar({ detalle: null });
      await expect(service.obtener(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toThrow(SIN_DETALLE);
    });

    it('los secundarios se leen del detalle de ESA corrección, ordenados por nss e id', async () => {
      const { db, service } = montar();
      await service.listarSecundarios(usuario('asesor'), CLIENTE, CORRECCION);
      const args = db.unificacion_nss_secundarios.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ unificacion_nss_detalle: { correccion_id: CORRECCION } });
      expect(args.orderBy).toEqual([{ nss: 'asc' }, { id: 'asc' }]);
    });
  });

  describe('guardar', () => {
    it('hace upsert por correccion_id con los tres campos; bloquea la corrección antes', async () => {
      const { db, service } = montar();
      const r = await service.guardar(usuario('asesor'), CLIENTE, CORRECCION, DTO);
      const args = db.unificacion_nss_detalle.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ correccion_id: CORRECCION });
      expect(args.update).toEqual(DTO);
      expect(args.create).toEqual({ correccion_id: CORRECCION, ...DTO });
      expect(r).toMatchObject({ correccion_id: CORRECCION, nss_principal_elegido: '12345678901' });
      expect(db.$queryRaw.mock.calls[0][0].strings.join('?')).toMatch(/FROM correcciones_cliente WHERE id = \?::uuid AND cliente_id = \?::uuid FOR UPDATE/);
    });

    it('solo aplica a correcciones de unificación de NSS (400 con otro tipo) y a correcciones del cliente (404)', async () => {
      const otro = montar({ correccion: { id: CORRECCION, tipo_correccion: { nombre: 'Otro' }, unificacion_nss_detalle: null } });
      await expect(otro.service.guardar(usuario('asesor'), CLIENTE, CORRECCION, DTO)).rejects.toThrow(NO_ES_UNIFICACION);
      expect(otro.db.unificacion_nss_detalle.upsert).not.toHaveBeenCalled();
      const ajena = montar({ correccion: null });
      await expect(ajena.service.guardar(usuario('asesor'), CLIENTE, CORRECCION, DTO)).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
    });

    it('si el nuevo principal ya es un secundario, 400 y no guarda', async () => {
      const { db, service } = montar({
        correccion: { id: CORRECCION, tipo_correccion: { nombre: TIPO_UNIFICACION_NSS }, unificacion_nss_detalle: { id: DETALLE } },
        secundario: { id: 's1' },
      });
      await expect(service.guardar(usuario('asesor'), CLIENTE, CORRECCION, DTO)).rejects.toThrow(PRINCIPAL_ES_SECUNDARIO);
      expect(db.unificacion_nss_secundarios.findFirst.mock.calls[0][0].where).toEqual({ unificacion_id: DETALLE, nss: DTO.nss_principal_elegido });
      expect(db.unificacion_nss_detalle.upsert).not.toHaveBeenCalled();
    });

    it('sin detalle previo no hay secundarios que comprobar', async () => {
      const { db, service } = montar();
      await service.guardar(usuario('asesor'), CLIENTE, CORRECCION, DTO);
      expect(db.unificacion_nss_secundarios.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('agregarSecundario', () => {
    it('crea el secundario en el detalle de la corrección, con observaciones null si faltan', async () => {
      const { db, service } = montar();
      const r = await service.agregarSecundario(usuario('asesor'), CLIENTE, CORRECCION, { nss: '10987654321' });
      expect(db.unificacion_nss_secundarios.create.mock.calls[0][0].data).toEqual({ unificacion_id: DETALLE, nss: '10987654321', observaciones: null });
      expect(r).toMatchObject({ unificacion_id: DETALLE, nss: '10987654321' });
    });

    it('sin detalle: 409 pidiendo registrar primero el principal', async () => {
      const { db, service } = montar({ detalle: null });
      await expect(service.agregarSecundario(usuario('asesor'), CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toThrow(PRIMERO_EL_DETALLE);
      expect(db.unificacion_nss_secundarios.create).not.toHaveBeenCalled();
    });

    it('igual al principal: 400; repetido: 409; en ambos casos no crea', async () => {
      const igual = montar();
      await expect(igual.service.agregarSecundario(usuario('asesor'), CLIENTE, CORRECCION, { nss: '12345678901' })).rejects.toThrow(SECUNDARIO_ES_PRINCIPAL);
      const repetido = montar({ secundario: { id: 's1' } });
      await expect(repetido.service.agregarSecundario(usuario('asesor'), CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toThrow(SECUNDARIO_REPETIDO);
      expect(repetido.db.unificacion_nss_secundarios.findFirst.mock.calls[0][0].where).toEqual({ unificacion_id: DETALLE, nss: '10987654321' });
      expect(igual.db.unificacion_nss_secundarios.create).not.toHaveBeenCalled();
      expect(repetido.db.unificacion_nss_secundarios.create).not.toHaveBeenCalled();
    });

    it('una corrección que no es del cliente da 404', async () => {
      const { service } = montar({ correccion: null });
      await expect(service.agregarSecundario(usuario('asesor'), CLIENTE, CORRECCION, { nss: '10987654321' })).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('DTO de unificación de NSS', () => {
  const errores = async (clase: new () => object, datos: object) => (await validate(plainToInstance(clase, datos), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property).sort();

  it('CP-32 el principal exige 11 dígitos, un criterio y una etapa válidos', async () => {
    expect(await errores(GuardarUnificacionNssDto, DTO)).toEqual([]);
    for (const nss of ['1234567890', '123456789012', 'abcdefghijk', '1234567890a', '', ' 12345678901', '12345678901\n']) {
      expect(await errores(GuardarUnificacionNssDto, { ...DTO, nss_principal_elegido: nss })).toEqual(['nss_principal_elegido']);
    }
    expect(await errores(GuardarUnificacionNssDto, { ...DTO, criterio_seleccion: 'otro' })).toEqual(['criterio_seleccion']);
    expect(await errores(GuardarUnificacionNssDto, { ...DTO, etapa_institucional_actual: 'otra' })).toEqual(['etapa_institucional_actual']);
    expect(await errores(GuardarUnificacionNssDto, {})).toEqual(['criterio_seleccion', 'etapa_institucional_actual', 'nss_principal_elegido']);
    for (const c of ['vinculo_curp', 'antiguedad', 'credito_infonavit', 'estatus_pension']) expect(await errores(GuardarUnificacionNssDto, { ...DTO, criterio_seleccion: c })).toEqual([]);
    for (const e of ['ingreso_validacion', 'dictaminacion_imss', 'migracion_historial', 'notificacion_consar_infonavit']) expect(await errores(GuardarUnificacionNssDto, { ...DTO, etapa_institucional_actual: e })).toEqual([]);
  });

  it('el secundario exige 11 dígitos; observaciones es texto opcional sin NUL; no acepta campos desconocidos', async () => {
    expect(await errores(AgregarNssSecundarioDto, { nss: '10987654321' })).toEqual([]);
    expect(await errores(AgregarNssSecundarioDto, { nss: '10987654321', observaciones: null })).toEqual([]);
    expect(await errores(AgregarNssSecundarioDto, { nss: '109' })).toEqual(['nss']);
    expect(await errores(AgregarNssSecundarioDto, { nss: '10987654321', observaciones: 5 })).toEqual(['observaciones']);
    expect(await errores(AgregarNssSecundarioDto, { nss: '10987654321', observaciones: `a${String.fromCharCode(0)}` })).toEqual(['observaciones']);
    expect(await errores(AgregarNssSecundarioDto, { nss: '10987654321', unificacion_id: ID })).toEqual(['unificacion_id']);
  });
});

describe('UnificacionNssController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = UnificacionNssController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({ getHandler: () => handler, getClass: () => UnificacionNssController, switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }) }) as unknown as ExecutionContext;

  it('declara solo asesor en las cuatro rutas; auxiliar, administrador y financiero reciben 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, UnificacionNssController)).toEqual(['asesor']);
    for (const m of [proto.obtener, proto.guardar, proto.listarSecundarios, proto.agregarSecundario]) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) expect(() => guard.canActivate(contexto(m, rol))).toThrow(ForbiddenException);
    }
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort()).toEqual(['agregarSecundario', 'guardar', 'listarSecundarios', 'obtener']);
  });
});
