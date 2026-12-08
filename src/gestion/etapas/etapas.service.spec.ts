import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException, NotImplementedException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Reloj } from '../../common/fechas';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CambiarEstatusDto } from './dto/cambiar-estatus.dto';
import { EtapasController } from './etapas.controller';
import { EtapasService } from './etapas.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const ETAPA = '33333333-3333-4333-8333-333333333333';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

const ESTATUS = [
  [1, 'No aplica'], [2, 'Por iniciar'], [3, 'En proceso cliente'], [4, 'En proceso asesor'], [5, 'En proceso Instituto'],
  [6, 'Finalizado'], [7, 'Bloqueado'], [8, 'Cancelado'], [9, 'Detenido'],
] as const;
const ID_ESTATUS = Object.fromEntries(ESTATUS.map(([id, nombre]) => [nombre, id])) as Record<string, number>;

const fila = (extra: Record<string, unknown> = {}) => ({
  id: ETAPA,
  cliente_id: CLIENTE,
  etapa_id: 5,
  estatus_id: 4,
  avance_porcentaje: 40,
  accion_a_realizar: null,
  fecha_compromiso: null,
  fecha_completada: null,
  reactivado_en: null,
  creado_el: new Date('2026-11-01T00:00:00Z'),
  actualizado_el: new Date('2026-11-01T00:00:00Z'),
  motivo_rechazo: null,
  ...extra,
});

function montar(opciones: { cliente?: { id: string; pausado: boolean } | null } = {}) {
  const cliente = opciones.cliente === undefined ? { id: CLIENTE, pausado: false } : opciones.cliente;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: ETAPA }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    etapas_tramite: { findUniqueOrThrow: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    etapas_tramite_historial: { create: jest.fn().mockResolvedValue({}) },
    // Para la regla D2 (copiar las correcciones F2 al cliente al finalizar la etapa 2). Por omisión la etapa es la del paso 5.
    etapas_proceso: { findUnique: jest.fn().mockResolvedValue({ numero_paso: 5 }) },
    correcciones_cliente: { findMany: jest.fn().mockResolvedValue([]) },
    clientes: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ curp: null, rfc: null, fecha_nacimiento: null, sexo: null, nombre: 'Rosa' }),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(cliente) },
    etapas_tramite: { count: jest.fn().mockResolvedValue(16), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), createMany: jest.fn() },
    etapas_proceso: { findMany: jest.fn().mockResolvedValue([]) },
    estatus_tramite: {
      findMany: jest.fn().mockResolvedValue(ESTATUS.map(([id, nombre]) => ({ id, nombre }))),
      findFirst: jest.fn().mockResolvedValue({ id: 2, nombre: 'Por iniciar', avance_porcentaje_fijo: 10 }),
    },
    etapas_tramite_historial: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ promedio: 10 }]),
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const reloj = new Reloj();
  jest.spyOn(reloj, 'ahora').mockReturnValue(new Date('2026-11-11T04:30:00Z')); // 23:30 del 10 en Cancún
  return { prisma, tx, reloj, service: new EtapasService(prisma as never, reloj) };
}

// Prepara el cambio de estatus: la etapa que existe en la transacción y su resultado.
function conEtapa(extra: Record<string, unknown> = {}, opciones = {}) {
  const m = montar(opciones);
  m.tx.etapas_tramite.findUniqueOrThrow.mockResolvedValueOnce(fila(extra)).mockResolvedValue(fila({ ...extra, resultado: true }));
  return m;
}
const datos = (m: ReturnType<typeof montar>) => m.tx.etapas_tramite.update.mock.calls[0][0].data;

describe('EtapasService', () => {
  describe('roles y acceso al cliente', () => {
    it.each(['administrador financiero', 'supervisor', 'cualquier otro'])('el rol "%s" recibe 403 y no toca la base', async (rol) => {
      const { service, prisma } = montar();
      await expect(service.listarEtapas(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.listarHistorial(usuario(rol), CLIENTE, ETAPA)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.cambiarEstatus(usuario(rol), CLIENTE, ETAPA, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.crearEtapa(usuario(rol), CLIENTE, { etapa_id: 1, estatus_id: 2 })).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('un usuario sin rol recibe 403', async () => {
      await expect(montar().service.listarEtapas(usuario(), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('el acceso al cliente depende del rol: asesor sus clientes, auxiliar autorización activa, administrador todos', async () => {
      const casos: Array<[string, unknown]> = [
        ['asesor', { id: CLIENTE, asesor_id: ID }],
        ['auxiliar administrativo', { id: CLIENTE, cliente_auxiliares: { some: { auxiliar_id: ID, activo: true } } }],
        ['administrador', { id: CLIENTE }],
      ];
      for (const [rol, where] of casos) {
        const { service, prisma } = montar();
        await service.listarEtapas(usuario(rol), CLIENTE);
        expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual(where);
      }
    });

    it('un cliente inexistente, ajeno o con un id que no es UUID da 404 con el mismo mensaje', async () => {
      const ajeno = montar({ cliente: null });
      await expect(ajeno.service.listarEtapas(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
      const mal = montar();
      await expect(mal.service.listarEtapas(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('solo el asesor escribe: auxiliar administrativo y administrador reciben 403 en PATCH y POST', async () => {
      for (const rol of ['auxiliar administrativo', 'administrador']) {
        const { service, prisma } = montar();
        await expect(service.cambiarEstatus(usuario(rol), CLIENTE, ETAPA, { estatus_id: 3 })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.crearEtapa(usuario(rol), CLIENTE, { etapa_id: 1, estatus_id: 2 })).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
      }
    });
  });

  describe('clientes pausados', () => {
    const pausado = { cliente: { id: CLIENTE, pausado: true } };

    it('la lectura de etapas, de historial y del catálogo sigue permitida', async () => {
      const { service, prisma } = montar(pausado);
      prisma.etapas_tramite.findFirst.mockResolvedValue({ id: ETAPA });
      for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) {
        await expect(service.listarEtapas(usuario(rol), CLIENTE)).resolves.toBeDefined();
        await expect(service.listarHistorial(usuario(rol), CLIENTE, ETAPA)).resolves.toEqual([]);
      }
    });

    it('al consultar un cliente pausado sin etapas no se le crean', async () => {
      const { service, prisma } = montar(pausado);
      prisma.etapas_tramite.count.mockResolvedValue(0);
      await service.listarEtapas(usuario('asesor'), CLIENTE);
      expect(prisma.etapas_proceso.findMany).not.toHaveBeenCalled();
      expect(prisma.etapas_tramite.createMany).not.toHaveBeenCalled();
    });

    it('el PATCH responde 409 y no abre transacción ni toca avisos', async () => {
      const { service, prisma, tx } = montar(pausado);
      await expect(service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { fecha_compromiso: '2026-11-12' })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('asegurarEtapasDeCliente (idempotente)', () => {
    it('crea una etapa por cada fila del catálogo que falte, con etapa_id del catálogo y Por iniciar con avance 10', async () => {
      const { service, prisma } = montar();
      // ids del catálogo que NO coinciden con numero_paso (10 a 25), como puede pasar con otro orden de carga.
      prisma.etapas_proceso.findMany.mockResolvedValue(Array.from({ length: 16 }, (_, i) => ({ id: 10 + i })));
      prisma.etapas_tramite.findMany.mockResolvedValue([]);
      prisma.etapas_tramite.createMany.mockResolvedValue({ count: 16 });
      expect(await service.asegurarEtapasDeCliente(CLIENTE)).toBe(16);
      const args = prisma.etapas_tramite.createMany.mock.calls[0][0];
      expect(args.skipDuplicates).toBe(true);
      expect(args.data).toHaveLength(16);
      expect(args.data.map((d: { etapa_id: number }) => d.etapa_id)).toEqual(Array.from({ length: 16 }, (_, i) => 10 + i));
      expect(args.data.every((d: Record<string, unknown>) => d.cliente_id === CLIENTE && d.estatus_id === 2 && d.avance_porcentaje === 10)).toBe(true);
    });

    it('solo crea las que faltan y no hace nada si ya están todas', async () => {
      const { service, prisma } = montar();
      prisma.etapas_proceso.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
      prisma.etapas_tramite.findMany.mockResolvedValue([{ etapa_id: 2 }]);
      prisma.etapas_tramite.createMany.mockResolvedValue({ count: 2 });
      expect(await service.asegurarEtapasDeCliente(CLIENTE)).toBe(2);
      expect(prisma.etapas_tramite.createMany.mock.calls[0][0].data.map((d: { etapa_id: number }) => d.etapa_id)).toEqual([1, 3]);

      prisma.etapas_tramite.createMany.mockClear();
      prisma.etapas_tramite.findMany.mockResolvedValue([{ etapa_id: 1 }, { etapa_id: 2 }, { etapa_id: 3 }]);
      expect(await service.asegurarEtapasDeCliente(CLIENTE)).toBe(0);
      expect(prisma.etapas_tramite.createMany).not.toHaveBeenCalled();
    });

    it('con el catálogo vacío no crea nada y no falla', async () => {
      const { service, prisma } = montar();
      expect(await service.asegurarEtapasDeCliente(CLIENTE)).toBe(0);
      expect(prisma.etapas_tramite.createMany).not.toHaveBeenCalled();
    });

    it('si falta el estatus Por iniciar lanza 409 en lugar de crear etapas incompletas', async () => {
      const { service, prisma } = montar();
      prisma.etapas_proceso.findMany.mockResolvedValue([{ id: 1 }]);
      prisma.etapas_tramite.findMany.mockResolvedValue([]);
      prisma.estatus_tramite.findFirst.mockResolvedValue(null);
      await expect(service.asegurarEtapasDeCliente(CLIENTE)).rejects.toBeInstanceOf(ConflictException);
    });

    it('GET etapas la llama solo si el cliente no tiene ninguna etapa (y no es pausado)', async () => {
      const con = montar();
      await con.service.listarEtapas(usuario('asesor'), CLIENTE);
      expect(con.prisma.etapas_proceso.findMany).not.toHaveBeenCalled();

      const sin = montar();
      sin.prisma.etapas_tramite.count.mockResolvedValue(0);
      sin.prisma.etapas_proceso.findMany.mockResolvedValue([{ id: 1 }]);
      sin.prisma.etapas_tramite.createMany.mockResolvedValue({ count: 1 });
      await sin.service.listarEtapas(usuario('administrador'), CLIENTE);
      expect(sin.prisma.etapas_tramite.createMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('listar etapas', () => {
    it('devuelve las etapas con numero_paso y nombre del catálogo, fechas como texto y el avance global', async () => {
      const { service, prisma } = montar();
      prisma.etapas_tramite.findMany.mockResolvedValue([
        { ...fila({ fecha_compromiso: new Date('2026-11-12T00:00:00Z') }), etapas_proceso: { numero_paso: 5, nombre: 'Estrategia Modalidad 10' } },
      ]);
      prisma.$queryRaw.mockResolvedValue([{ promedio: 15.5 }]);
      const r = await service.listarEtapas(usuario('asesor'), CLIENTE);
      expect(prisma.etapas_tramite.findMany.mock.calls[0][0].orderBy).toEqual({ etapas_proceso: { numero_paso: 'asc' } });
      expect(r.avance_global).toBe(16);
      expect(r.etapas[0]).toMatchObject({ id: ETAPA, numero_paso: 5, nombre: 'Estrategia Modalidad 10', fecha_compromiso: '2026-11-12', fecha_completada: null });
      expect(r.etapas[0]).not.toHaveProperty('etapas_proceso');
    });

    it('CP-27 el avance global excluye las etapas No aplica (categoría no_aplica) y sin etapas es 0', async () => {
      const { service, prisma } = montar();
      expect(await service.avanceGlobal(CLIENTE)).toBe(10);
      expect(prisma.$queryRaw.mock.calls[0][0].sql).toContain("es.categoria <> 'no_aplica'");
      prisma.$queryRaw.mockResolvedValue([{ promedio: null }]);
      expect(await service.avanceGlobal(CLIENTE)).toBe(0);
      prisma.$queryRaw.mockResolvedValue([]);
      expect(await service.avanceGlobal(CLIENTE)).toBe(0);
    });
  });

  describe('cambiar estatus', () => {
    it('CP-24 un cambio de estatus inserta una fila de historial con estatus anterior y nuevo, usuario y fecha', async () => {
      const m = conEtapa();
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: ID_ESTATUS['En proceso cliente'], avance_porcentaje: 55 });
      expect(datos(m)).toMatchObject({ estatus_id: 3, avance_porcentaje: 55 });
      const h = m.tx.etapas_tramite_historial.create.mock.calls[0][0].data;
      expect(h).toMatchObject({ etapa_tramite_id: ETAPA, estatus_anterior_id: 4, estatus_nuevo_id: 3, cambiado_por: ID, motivo_rechazo: null });
      expect(h.fecha_cambio).toBeInstanceOf(Date);
    });

    it('un cambio que no modifica el estatus (solo el avance) no inserta historial', async () => {
      const m = conEtapa();
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { avance_porcentaje: 60 });
      expect(datos(m)).toMatchObject({ avance_porcentaje: 60 });
      expect(m.tx.etapas_tramite_historial.create).not.toHaveBeenCalled();
    });

    it('CP-25 si falla el insert del historial la excepción se propaga y no se hace más (rollback de la transacción)', async () => {
      const m = conEtapa();
      m.tx.etapas_tramite_historial.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
      await expect(m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 3, avance_porcentaje: 50 })).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect(m.prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('bloquea la fila con FOR UPDATE dentro de la transacción y da 404 si la etapa no es del cliente', async () => {
      const m = conEtapa();
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { motivo_rechazo: 'x' });
      expect(m.tx.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
      expect(m.tx.$queryRaw.mock.calls[0][0].values).toEqual([ETAPA, CLIENTE]);

      const sin = montar();
      sin.tx.$queryRaw.mockResolvedValue([]);
      await expect(sin.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 3 })).rejects.toThrow('Etapa no encontrada.');
      expect(sin.tx.etapas_tramite.update).not.toHaveBeenCalled();
    });

    it.each([
      ['Bloqueado sin motivo_rechazo', { estatus_id: 7 }, 'Bloqueado requiere motivo_rechazo.'],
      ['Bloqueado con motivo en blanco', { estatus_id: 7, motivo_rechazo: '   ' }, 'Bloqueado requiere motivo_rechazo.'],
      ['avance 95 en En proceso', { estatus_id: 3, avance_porcentaje: 95 }, 'entre 20 y 90'],
      ['avance 10 en En proceso', { estatus_id: 3, avance_porcentaje: 10 }, 'entre 20 y 90'],
      ['estatus inexistente', { estatus_id: 999 }, 'El estatus indicado no existe.'],
    ])('400 con %s y no escribe nada', async (_caso, dto, mensaje) => {
      const m = conEtapa({ estatus_id: 2, avance_porcentaje: 10 });
      await expect(m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, dto as CambiarEstatusDto)).rejects.toThrow(mensaje);
      await expect(m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, dto as CambiarEstatusDto)).rejects.toBeInstanceOf(BadRequestException);
      expect(m.tx.etapas_tramite.update).not.toHaveBeenCalled();
      expect(m.tx.etapas_tramite_historial.create).not.toHaveBeenCalled();
      expect(m.tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('Bloqueado con motivo lo guarda recortado en la etapa y en el historial y congela el avance', async () => {
      const m = conEtapa();
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 7, motivo_rechazo: '  Error en el acta  ' });
      expect(datos(m)).toMatchObject({ estatus_id: 7, avance_porcentaje: 40, motivo_rechazo: 'Error en el acta' });
      expect(m.tx.etapas_tramite_historial.create.mock.calls[0][0].data.motivo_rechazo).toBe('Error en el acta');
    });

    it('Finalizado pone avance 100 y fecha_completada con la fecha de Cancún (el 10, aunque en UTC ya sea el 11)', async () => {
      const m = conEtapa();
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 });
      expect(datos(m)).toMatchObject({ avance_porcentaje: 100 });
      expect(datos(m).fecha_completada).toEqual(new Date('2026-11-10T00:00:00.000Z'));
    });

    it('salir de Bloqueado a un estatus activo llena reactivado_en y conserva el avance congelado', async () => {
      const m = conEtapa({ estatus_id: 7, avance_porcentaje: 65 });
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 5 });
      expect(datos(m)).toMatchObject({ estatus_id: 5, avance_porcentaje: 65 });
      expect(datos(m).reactivado_en).toBeInstanceOf(Date);
    });

    it('CP-196 cambiar fecha_compromiso reabre el aviso atendido de la fecha nueva, en la misma transacción', async () => {
      const m = conEtapa({ fecha_compromiso: new Date('2026-11-12T00:00:00Z') });
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { fecha_compromiso: '2026-11-13' });
      expect(datos(m).fecha_compromiso).toEqual(new Date('2026-11-13T00:00:00.000Z'));
      expect(m.tx.$executeRaw).toHaveBeenCalledTimes(1);
      const sql: Prisma.Sql = m.tx.$executeRaw.mock.calls[0][0];
      expect(sql.sql).toContain('WHERE etapa_tramite_id = ?::uuid');
      expect(sql.values).toEqual([ETAPA, '2026-11-13']);
    });

    it('asignar una fecha a una etapa que no tenía también reabre', async () => {
      const m = conEtapa({ fecha_compromiso: null });
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { fecha_compromiso: '2026-11-13' });
      expect(m.tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['la misma fecha', { fecha_compromiso: '2026-11-12' }],
      ['solo la acción', { accion_a_realizar: 'x' }],
      ['la misma fecha y la acción', { fecha_compromiso: '2026-11-12', accion_a_realizar: 'x' }],
      ['se borra la fecha (null)', { fecha_compromiso: null }],
    ])('CP-196 no reabre avisos si cambia %s', async (_caso, dto) => {
      const m = conEtapa({ fecha_compromiso: new Date('2026-11-12T00:00:00Z') });
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, dto as CambiarEstatusDto);
      expect(m.tx.etapas_tramite.update).toHaveBeenCalled();
      expect(m.tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('null borra la fecha y la acción', async () => {
      const m = conEtapa({ fecha_compromiso: new Date('2026-11-12T00:00:00Z') });
      await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { fecha_compromiso: null, accion_a_realizar: null });
      expect(datos(m)).toMatchObject({ fecha_compromiso: null, accion_a_realizar: null });
    });

    it('devuelve la etapa con fecha_compromiso y fecha_completada como texto', async () => {
      const m = conEtapa();
      m.tx.etapas_tramite.findUniqueOrThrow.mockReset();
      m.tx.etapas_tramite.findUniqueOrThrow
        .mockResolvedValueOnce(fila())
        .mockResolvedValueOnce(fila({ fecha_compromiso: new Date('2026-11-12T00:00:00Z'), fecha_completada: new Date('2026-11-10T00:00:00Z') }));
      const r = await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 });
      expect(r).toMatchObject({ fecha_compromiso: '2026-11-12', fecha_completada: '2026-11-10' });
    });

    describe('regla D2: finalizar la etapa 2 copia las correcciones F2 al cliente, en la misma transacción', () => {
      const SEXO = 'Corrección de Sexo / Género';
      const conPaso2 = (extra: Record<string, unknown> = {}) => {
        const m = conEtapa({ estatus_id: 4, ...extra });
        m.tx.etapas_proceso.findUnique.mockResolvedValue({ numero_paso: 2 });
        m.tx.correcciones_cliente.findMany.mockResolvedValue([{ dato_correcto: 'mujer', tipo_correccion: { nombre: SEXO } }]);
        return m;
      };

      it('al pasar la etapa 2 a Finalizado copia el dato corregido, con el cliente bloqueado, antes de devolver', async () => {
        const m = conPaso2();
        await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 });
        expect(m.tx.etapas_proceso.findUnique.mock.calls[0][0].where).toEqual({ id: 5 });
        expect(m.tx.clientes.update).toHaveBeenCalledWith({ where: { id: CLIENTE }, data: { sexo: 'mujer' } });
        expect(m.prisma.$transaction).toHaveBeenCalledTimes(1);
      });

      it.each([3, 7])('al finalizar la etapa del paso %i no toca al cliente', async (paso) => {
        const m = conPaso2();
        m.tx.etapas_proceso.findUnique.mockResolvedValue({ numero_paso: paso });
        await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 });
        expect(m.tx.clientes.update).not.toHaveBeenCalled();
        expect(m.tx.correcciones_cliente.findMany).not.toHaveBeenCalled();
      });

      it.each([3, 4, 7, 8, 9])('la etapa 2 que pasa a un estatus distinto de Finalizado (%i) no copia nada', async (estatus) => {
        const m = conPaso2({ avance_porcentaje: 40 });
        await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: estatus, avance_porcentaje: 40, motivo_rechazo: 'x' });
        expect(m.tx.clientes.update).not.toHaveBeenCalled();
        expect(m.tx.etapas_proceso.findUnique).not.toHaveBeenCalled();
      });

      it('si la etapa 2 ya estaba Finalizada y no cambia el estatus, no vuelve a copiar', async () => {
        const m = conPaso2({ estatus_id: 6, avance_porcentaje: 100 });
        await m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { accion_a_realizar: 'nota' });
        expect(m.tx.clientes.update).not.toHaveBeenCalled();
      });

      it('si la copia falla, el error sale y no se registra el historial (la transacción se revierte)', async () => {
        const m = conPaso2();
        m.tx.clientes.update.mockRejectedValue(new Error('falla en clientes'));
        await expect(m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 })).rejects.toThrow('falla en clientes');
        expect(m.tx.etapas_tramite_historial.create).not.toHaveBeenCalled();
      });

      it('un dato corregido inválido no impide finalizar la etapa: se omite el campo y el estatus cambia', async () => {
        const m = conPaso2();
        m.tx.correcciones_cliente.findMany.mockResolvedValue([{ dato_correcto: 'otro', tipo_correccion: { nombre: SEXO } }]);
        await expect(m.service.cambiarEstatus(usuario('asesor'), CLIENTE, ETAPA, { estatus_id: 6 })).resolves.toBeDefined();
        expect(m.tx.clientes.update).not.toHaveBeenCalled();
        expect(m.tx.etapas_tramite_historial.create).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('historial y catálogos', () => {
    it('lista el historial ordenado por fecha_cambio e id, y da 404 si la etapa no es del cliente', async () => {
      const { service, prisma } = montar();
      prisma.etapas_tramite.findFirst.mockResolvedValue({ id: ETAPA });
      await service.listarHistorial(usuario('auxiliar administrativo'), CLIENTE, ETAPA);
      expect(prisma.etapas_tramite_historial.findMany.mock.calls[0][0]).toEqual({
        where: { etapa_tramite_id: ETAPA },
        orderBy: [{ fecha_cambio: 'asc' }, { id: 'asc' }],
      });
      prisma.etapas_tramite.findFirst.mockResolvedValue(null);
      await expect(service.listarHistorial(usuario('asesor'), CLIENTE, ETAPA)).rejects.toThrow('Etapa no encontrada.');
    });

    it('POST de etapas y GET /catalogos/etapas responden 501; el catálogo de estatus se ordena por id', async () => {
      const { service, prisma } = montar();
      await expect(service.crearEtapa(usuario('asesor'), CLIENTE, { etapa_id: 1, estatus_id: 2 })).rejects.toBeInstanceOf(NotImplementedException);
      await expect(service.listarCatalogoEtapas()).rejects.toBeInstanceOf(NotImplementedException);
      prisma.estatus_tramite.findMany.mockResolvedValue([]);
      await service.listarEstatus();
      expect(prisma.estatus_tramite.findMany.mock.calls.at(-1)?.[0].orderBy).toEqual({ id: 'asc' });
    });

    it('POST de etapas a un cliente ajeno da 404 antes del 501', async () => {
      const { service } = montar({ cliente: null });
      await expect(service.crearEtapa(usuario('asesor'), CLIENTE, { etapa_id: 1, estatus_id: 2 })).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('CambiarEstatusDto', () => {
  const errores = async (plano: object) =>
    (await validate(plainToInstance(CambiarEstatusDto, plano), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

  it('acepta cualquier subconjunto de campos y null para borrar fecha y acción', async () => {
    expect(await errores({})).toEqual([]);
    expect(await errores({ estatus_id: 3, avance_porcentaje: 50, accion_a_realizar: 'x', fecha_compromiso: '2026-11-12', motivo_rechazo: 'm' })).toEqual([]);
    expect(await errores({ fecha_compromiso: null, accion_a_realizar: null })).toEqual([]);
  });

  it.each([
    ['avance no entero', { avance_porcentaje: 50.5 }, 'avance_porcentaje'],
    ['estatus no entero', { estatus_id: '3' }, 'estatus_id'],
    ['fecha imposible', { fecha_compromiso: '2026-02-30' }, 'fecha_compromiso'],
    ['fecha con hora', { fecha_compromiso: '2026-11-12T10:00:00Z' }, 'fecha_compromiso'],
    ['campo desconocido (etapa_id no se cambia)', { etapa_id: 3 }, 'etapa_id'],
  ])('rechaza %s', async (_caso, dto, campo) => {
    expect(await errores(dto)).toContain(campo);
  });
});

describe('EtapasController (roles y rutas)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string, handler: (...a: never[]) => unknown): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => EtapasController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: { nombre: rol } } }) }),
    }) as unknown as ExecutionContext;
  const proto = EtapasController.prototype;
  const lecturas = [proto.listarEtapas, proto.listarHistorialEtapa, proto.listarCatalogoEtapas, proto.listarEstatus];
  const escrituras = [proto.crearEtapa, proto.actualizarEtapa];

  it('la lectura declara los tres roles y la escritura solo asesor', () => {
    expect(Reflect.getMetadata(ROLES_KEY, EtapasController)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    for (const m of escrituras) expect(Reflect.getMetadata(ROLES_KEY, m)).toEqual(['asesor']);
    for (const m of lecturas) expect(Reflect.getMetadata(ROLES_KEY, m)).toBeUndefined();
  });

  it('lecturas: pasan los tres roles; escrituras: solo el asesor; administrador financiero 403 en todo', () => {
    for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) {
      for (const m of lecturas) expect(guard.canActivate(contexto(rol, m as never))).toBe(true);
    }
    for (const m of escrituras) {
      expect(guard.canActivate(contexto('asesor', m as never))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador']) expect(() => guard.canActivate(contexto(rol, m as never))).toThrow(ForbiddenException);
    }
    for (const m of [...lecturas, ...escrituras]) expect(() => guard.canActivate(contexto('administrador financiero', m as never))).toThrow(ForbiddenException);
  });

  it('CP-26 ninguna ruta modifica o elimina el historial: la ruta de historial solo existe como GET', () => {
    const rutas = Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor')
      .map((n) => ({ nombre: n, ruta: Reflect.getMetadata(PATH_METADATA, (proto as never as Record<string, never>)[n]) as string, metodo: Reflect.getMetadata(METHOD_METADATA, (proto as never as Record<string, never>)[n]) as number }));
    const deHistorial = rutas.filter((r) => r.ruta.includes('historial'));
    expect(deHistorial).toHaveLength(1);
    expect(deHistorial[0].metodo).toBe(0); // RequestMethod.GET
    // No hay ninguna ruta PUT (2) ni DELETE (3) en todo el controlador; solo POST (1, que responde 501) y PATCH (4, de la etapa).
    expect(rutas.filter((r) => [2, 3].includes(r.metodo))).toEqual([]);
  });
});
