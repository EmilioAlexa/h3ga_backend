import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CorreccionesEscrituraController } from './correcciones-escritura.controller';
import { CORRECCION_NO_ENCONTRADA, CorreccionesEscrituraService, TIPO_NO_EXISTE } from './correcciones-escritura.service';
import { ActualizarCorreccionDto, CrearCorreccionDto } from './dto/escribir-correccion.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const CORRECCION = '55555555-5555-4555-8555-555555555555';
const CURP = 'PEPJ700517HQRRRN09';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  tipo?: { id: number; nombre: string } | null;
  actual?: object | null;
  pausadoEnBloqueo?: boolean;
}
function montar(o: Opciones = {}) {
  const acceso = o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso;
  const actual =
    o.actual === undefined
      ? { id: CORRECCION, cliente_id: CLIENTE, tipo_correccion_id: 1, observaciones: 'a', tiempo_promedio: null, dato_actual: null, dato_correcto: CURP, tipo_correccion: { nombre: 'Corrección de CURP' } }
      : o.actual;
  const tx = {
    $queryRaw: jest.fn().mockImplementation(() => Promise.resolve([{ pausado: o.pausadoEnBloqueo ?? false }])),
    correcciones_cliente: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: CORRECCION, ...data })),
      findFirst: jest.fn().mockResolvedValue(actual),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: CORRECCION, cliente_id: CLIENTE, ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    unificacion_nss_secundarios: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    unificacion_nss_detalle: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso) },
    tipo_correccion: { findUnique: jest.fn().mockResolvedValue(o.tipo === undefined ? { id: 1, nombre: 'Corrección de CURP' } : o.tipo) },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma, tx, service: new CorreccionesEscrituraService(prisma as never) };
}

describe('CorreccionesEscrituraService', () => {
  describe('acceso', () => {
    it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor'])('el rol "%s" recibe 403 en alta, edición y baja sin abrir transacción', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.crear(usuario(rol), CLIENTE, { tipo_correccion_id: 1 })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.actualizar(usuario(rol), CLIENTE, CORRECCION, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.eliminar(usuario(rol), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('un cliente ajeno o inexistente da 404 sin escribir', async () => {
      const { service, prisma } = montar({ acceso: null });
      await expect(service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1 })).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.eliminar(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('un cliente pausado da 409 en alta, edición y baja sin abrir transacción', async () => {
      const { service, prisma } = montar({ acceso: { id: CLIENTE, pausado: true } });
      await expect(service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1, dato_correcto: CURP })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { observaciones: 'x' })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.eliminar(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('si el cliente se pausó entre la comprobación y el bloqueo, también 409 y no se escribe', async () => {
      const { service, tx } = montar({ pausadoEnBloqueo: true });
      await expect(service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1, dato_correcto: CURP })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { observaciones: 'x' })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.eliminar(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ConflictException);
      expect(tx.correcciones_cliente.create).not.toHaveBeenCalled();
      expect(tx.correcciones_cliente.update).not.toHaveBeenCalled();
      expect(tx.correcciones_cliente.delete).not.toHaveBeenCalled();
    });
  });

  describe('crear', () => {
    it('guarda con el cliente del alcance (no el del cuerpo), dato_correcto sin espacios y los omitidos como null', async () => {
      const { service, tx } = montar();
      const r = await service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1, dato_correcto: `  ${CURP} ` });
      expect(tx.correcciones_cliente.create.mock.calls[0][0].data).toEqual({
        cliente_id: CLIENTE,
        tipo_correccion_id: 1,
        observaciones: null,
        tiempo_promedio: null,
        dato_actual: null,
        dato_correcto: CURP,
      });
      expect(r.dato_correcto).toBe(CURP);
    });

    it('un tipo inexistente da 400 sin escribir', async () => {
      const { service, tx } = montar({ tipo: null });
      await expect(service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 999 })).rejects.toThrow(TIPO_NO_EXISTE);
      expect(tx.correcciones_cliente.create).not.toHaveBeenCalled();
    });

    it('en un tipo que modifica el expediente, dato_correcto es obligatorio y se valida (400 sin escribir)', async () => {
      const { service, tx } = montar();
      for (const dato of [undefined, null, '  ', 'no-es-curp']) {
        await expect(service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1, dato_correcto: dato })).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(tx.correcciones_cliente.create).not.toHaveBeenCalled();
    });

    it('en un tipo que no modifica el expediente, dato_correcto es libre y puede faltar', async () => {
      const { service, tx } = montar({ tipo: { id: 12, nombre: 'Otro' } });
      await service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 12 });
      await service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 12, dato_correcto: 'lo que sea' });
      expect(tx.correcciones_cliente.create).toHaveBeenCalledTimes(2);
    });

    it('el expediente (clientes) no se escribe: ninguna operación sobre clientes', async () => {
      const { service, prisma, tx } = montar();
      await service.crear(usuario('asesor'), CLIENTE, { tipo_correccion_id: 1, dato_correcto: CURP });
      expect(Object.keys(prisma).sort()).toEqual(['$transaction', 'clientes', 'tipo_correccion']);
      expect(Object.keys(prisma.clientes)).toEqual(['findFirst']);
      expect(Object.keys(tx)).not.toContain('clientes');
    });
  });

  describe('actualizar', () => {
    it('lo omitido no se toca y null borra; el tipo y el cliente nunca van en el UPDATE', async () => {
      const { service, tx } = montar({ tipo: null });
      await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { observaciones: null, tiempo_promedio: '2 semanas' });
      const args = tx.correcciones_cliente.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: CORRECCION });
      expect(args.data).toEqual({ observaciones: null, tiempo_promedio: '2 semanas' });
    });

    it('con {} no escribe y devuelve la corrección sin el tipo anidado', async () => {
      const { service, tx } = montar();
      const r = await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, {});
      expect(tx.correcciones_cliente.update).not.toHaveBeenCalled();
      expect(r).toEqual({ id: CORRECCION, cliente_id: CLIENTE, tipo_correccion_id: 1, observaciones: 'a', tiempo_promedio: null, dato_actual: null, dato_correcto: CURP });
    });

    it('busca la corrección por id Y por cliente, y la bloquea antes; si no existe, 404', async () => {
      const { service, tx } = montar();
      await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { observaciones: 'x' });
      expect(tx.correcciones_cliente.findFirst.mock.calls[0][0].where).toEqual({ id: CORRECCION, cliente_id: CLIENTE });
      const sql = tx.$queryRaw.mock.calls.map((c) => c[0].strings.join('?')).join('|');
      expect(sql).toMatch(/FROM correcciones_cliente WHERE id = \?::uuid AND cliente_id = \?::uuid FOR UPDATE/);
      const sin = montar({ actual: null });
      await expect(sin.service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, {})).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
    });

    it('en un tipo que modifica el expediente, dato_correcto no se puede borrar ni dejar inválido; un cambio ajeno a él sí', async () => {
      const { service, tx } = montar();
      for (const dato of [null, '', '   ', 'no-es-curp']) {
        await expect(service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { dato_correcto: dato })).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(tx.correcciones_cliente.update).not.toHaveBeenCalled();
      await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { observaciones: 'nueva' });
      await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { dato_correcto: ` ${CURP.replace('N09', 'N08')} ` });
      expect(tx.correcciones_cliente.update.mock.calls[1][0].data.dato_correcto).toBe(CURP.replace('N09', 'N08'));
    });

    it('en un tipo libre, dato_correcto sí puede quedar vacío', async () => {
      const { service, tx } = montar({ actual: { id: CORRECCION, cliente_id: CLIENTE, tipo_correccion_id: 12, observaciones: null, tiempo_promedio: null, dato_actual: null, dato_correcto: 'x', tipo_correccion: { nombre: 'Otro' } } });
      await service.actualizar(usuario('asesor'), CLIENTE, CORRECCION, { dato_correcto: null });
      expect(tx.correcciones_cliente.update.mock.calls[0][0].data).toEqual({ dato_correcto: null });
    });
  });

  describe('eliminar', () => {
    it('borra primero los secundarios y el detalle de la unificación y luego la corrección, en una transacción', async () => {
      const { service, tx, prisma } = montar();
      const orden: string[] = [];
      tx.unificacion_nss_secundarios.deleteMany.mockImplementation(() => (orden.push('secundarios'), Promise.resolve({})));
      tx.unificacion_nss_detalle.deleteMany.mockImplementation(() => (orden.push('detalle'), Promise.resolve({})));
      tx.correcciones_cliente.delete.mockImplementation(() => (orden.push('correccion'), Promise.resolve({})));
      await service.eliminar(usuario('asesor'), CLIENTE, CORRECCION);
      expect(orden).toEqual(['secundarios', 'detalle', 'correccion']);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.unificacion_nss_secundarios.deleteMany.mock.calls[0][0].where).toEqual({ unificacion_nss_detalle: { correccion_id: CORRECCION } });
      expect(tx.correcciones_cliente.delete.mock.calls[0][0].where).toEqual({ id: CORRECCION });
    });

    it('una corrección inexistente o de otro cliente da 404 y no borra nada', async () => {
      const { service, tx } = montar({ actual: null });
      await expect(service.eliminar(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
      expect(tx.correcciones_cliente.delete).not.toHaveBeenCalled();
      expect(tx.unificacion_nss_detalle.deleteMany).not.toHaveBeenCalled();
      expect(tx.correcciones_cliente.findFirst.mock.calls[0][0].where).toEqual({ id: CORRECCION, cliente_id: CLIENTE });
    });
  });
});

describe('DTO de correcciones', () => {
  const errores = async (clase: new () => object, datos: object) => (await validate(plainToInstance(clase, datos), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  const NUL = String.fromCharCode(0);

  it('el alta exige un tipo entero y textos; acepta null y omitidos en los textos', async () => {
    expect(await errores(CrearCorreccionDto, { tipo_correccion_id: 1 })).toEqual([]);
    expect(await errores(CrearCorreccionDto, { tipo_correccion_id: 1, observaciones: null, dato_correcto: 'x' })).toEqual([]);
    expect(await errores(CrearCorreccionDto, {})).toEqual(['tipo_correccion_id']);
    expect(await errores(CrearCorreccionDto, { tipo_correccion_id: '1' })).toEqual(['tipo_correccion_id']);
    expect(await errores(CrearCorreccionDto, { tipo_correccion_id: 1.5 })).toEqual(['tipo_correccion_id']);
    expect(await errores(CrearCorreccionDto, { tipo_correccion_id: 1, observaciones: 5 })).toEqual(['observaciones']);
  });

  it('el PATCH rechaza el tipo, el cliente, el id y campos desconocidos', async () => {
    for (const extra of [{ tipo_correccion_id: 1 }, { cliente_id: ID }, { id: ID }, { otro: 'x' }]) {
      expect(await errores(ActualizarCorreccionDto, extra)).toHaveLength(1);
    }
    expect(await errores(ActualizarCorreccionDto, {})).toEqual([]);
  });

  it('el carácter NUL se rechaza (sería un 500 en PostgreSQL) en todos los textos', async () => {
    for (const campo of ['observaciones', 'tiempo_promedio', 'dato_actual', 'dato_correcto']) {
      expect(await errores(ActualizarCorreccionDto, { [campo]: `a${NUL}b` })).toEqual([campo]);
      expect(await errores(CrearCorreccionDto, { tipo_correccion_id: 1, [campo]: `a${NUL}b` })).toEqual([campo]);
    }
  });
});

describe('CorreccionesEscrituraController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = CorreccionesEscrituraController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({ getHandler: () => handler, getClass: () => CorreccionesEscrituraController, switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }) }) as unknown as ExecutionContext;

  it('declara solo asesor en las tres rutas; auxiliar, administrador y financiero reciben 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CorreccionesEscrituraController)).toEqual(['asesor']);
    for (const m of [proto.crear, proto.actualizar, proto.eliminar]) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) expect(() => guard.canActivate(contexto(m, rol))).toThrow(ForbiddenException);
    }
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort()).toEqual(['actualizar', 'crear', 'eliminar']);
  });
});
