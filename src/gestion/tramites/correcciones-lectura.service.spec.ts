import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CorreccionesLecturaController } from './correcciones-lectura.controller';
import {
  CORRECCION_NO_ENCONTRADA,
  CorreccionesLecturaService,
  DOCUMENTO_UNIFICACION_NSS,
  LIMITE_LISTADO_CORRECCIONES,
  TIPO_UNIFICACION_NSS,
} from './correcciones-lectura.service';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const CORRECCION = '55555555-5555-4555-8555-555555555555';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

function montar(opciones: { acceso?: { id: string; pausado: boolean } | null; correccion?: object | null; clientes?: object[] } = {}) {
  const acceso = opciones.acceso === undefined ? { id: CLIENTE, pausado: false } : opciones.acceso;
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(acceso), findMany: jest.fn().mockResolvedValue(opciones.clientes ?? []) },
    correcciones_cliente: { findFirst: jest.fn().mockResolvedValue(opciones.correccion === undefined ? { id: CORRECCION } : opciones.correccion), findMany: jest.fn().mockResolvedValue([{ id: CORRECCION }]) },
    tipo_correccion: { findMany: jest.fn().mockResolvedValue([{ id: 1, nombre: 'Corrección de CURP' }]) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: CORRECCION }]),
  };
  return { prisma, service: new CorreccionesLecturaService(prisma as never) };
}

// Cliente tal como lo devuelve la consulta del listado.
const cliente = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  nombre: 'Rosa',
  apellido_paterno: `Ap-${id}`,
  apellido_materno: null,
  fecha_ingreso: null,
  correcciones_cliente: [],
  diagnostico_especializado: null,
  etapas_tramite: [],
  documentos_clientes: [],
  ...extra,
});
const corr = (nombre: string) => ({ tipo_correccion: { nombre } });
const doc = (nombre: string) => ({ tipo_documento: { nombre } });
const etapa = (paso: number, actualizado: string, extra: Record<string, unknown> = {}) => ({
  id: `e${paso}`,
  estatus_id: 4,
  avance_porcentaje: 40,
  fecha_compromiso: new Date('2026-12-01T00:00:00Z'),
  accion_a_realizar: 'Pedir acta',
  actualizado_el: new Date(actualizado),
  estatus_tramite: { nombre: 'En proceso asesor' },
  etapas_proceso: { numero_paso: paso },
  ...extra,
});

describe('CorreccionesLecturaService', () => {
  describe('acceso (solo el asesor)', () => {
    it.each(['auxiliar administrativo', 'administrador', 'administrador financiero', 'supervisor', 'cualquier otro'])(
      'el rol "%s" recibe 403 en todas las lecturas por cliente y en el listado, sin tocar la base',
      async (rol) => {
        const { service, prisma } = montar();
        await expect(service.listar(usuario(rol), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.obtener(usuario(rol), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.listarTramites(usuario(rol))).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
        expect(prisma.clientes.findMany).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
        expect(prisma.correcciones_cliente.findFirst).not.toHaveBeenCalled();
      },
    );

    it('un usuario sin rol recibe 403', async () => {
      const { service } = montar();
      await expect(service.listar(usuario(), CLIENTE)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('el asesor solo ve a sus clientes: el acceso filtra por asesor_id', async () => {
      const { service, prisma } = montar();
      await service.listar(usuario('asesor'), CLIENTE);
      expect(prisma.clientes.findFirst.mock.calls[0][0].where).toEqual({ id: CLIENTE, asesor_id: ID });
    });

    it('un cliente ajeno, inexistente o con id que no es UUID da 404 sin leer correcciones', async () => {
      const ajeno = montar({ acceso: null });
      await expect(ajeno.service.listar(usuario('asesor'), CLIENTE)).rejects.toThrow('Cliente no encontrado.');
      await expect(ajeno.service.obtener(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toBeInstanceOf(NotFoundException);
      expect(ajeno.prisma.$queryRaw).not.toHaveBeenCalled();
      expect(ajeno.prisma.correcciones_cliente.findFirst).not.toHaveBeenCalled();
      const mal = montar();
      await expect(mal.service.listar(usuario('asesor'), 'no-es-uuid')).rejects.toBeInstanceOf(NotFoundException);
      expect(mal.prisma.clientes.findFirst).not.toHaveBeenCalled();
    });

    it('un cliente pausado se lee', async () => {
      const { service } = montar({ acceso: { id: CLIENTE, pausado: true } });
      await expect(service.listar(usuario('asesor'), CLIENTE)).resolves.toHaveLength(1);
      await expect(service.obtener(usuario('asesor'), CLIENTE, CORRECCION)).resolves.toBeDefined();
    });
  });

  describe('listar y obtener', () => {
    it('la lista va ordenada por orden_captura (inserción), filtra por cliente y no pide orden_captura', async () => {
      const { service, prisma } = montar();
      await service.listar(usuario('asesor'), CLIENTE);
      const args = prisma.correcciones_cliente.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ cliente_id: CLIENTE });
      expect(args.orderBy).toEqual({ orden_captura: 'asc' });
      expect(Object.keys(args.select).sort()).toEqual(['cliente_id', 'dato_actual', 'dato_correcto', 'id', 'observaciones', 'tiempo_promedio', 'tipo_correccion_id']);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('obtener busca la corrección por id Y por cliente; si no existe o es de otro, 404', async () => {
      const { service, prisma } = montar();
      await service.obtener(usuario('asesor'), CLIENTE, CORRECCION);
      expect(prisma.correcciones_cliente.findFirst.mock.calls[0][0].where).toEqual({ id: CORRECCION, cliente_id: CLIENTE });
      const sin = montar({ correccion: null });
      await expect(sin.service.obtener(usuario('asesor'), CLIENTE, CORRECCION)).rejects.toThrow(CORRECCION_NO_ENCONTRADA);
    });

    it('el catálogo devuelve id y nombre ordenados por id', async () => {
      const { service, prisma } = montar();
      expect(await service.listarTipos()).toEqual([{ id: 1, nombre: 'Corrección de CURP' }]);
      expect(prisma.tipo_correccion.findMany).toHaveBeenCalledWith({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } });
    });
  });

  describe('listarTramites', () => {
    it('limita a los clientes del asesor y a los que requieren F2/F3 (alguna corrección) o F4 (análisis si o requiere_mas_evidencia)', async () => {
      const { service, prisma } = montar();
      await service.listarTramites(usuario('asesor'));
      const where = prisma.clientes.findMany.mock.calls[0][0].where;
      expect(where.asesor_id).toBe(ID);
      expect(where.OR).toEqual([
        { correcciones_cliente: { some: {} } },
        { diagnostico_especializado: { is: { analisis_recuperacion_semanas: { is: { aplica: { in: ['si', 'requiere_mas_evidencia'] } } } } } },
      ]);
    });

    it('hace una sola consulta de clientes (con sus relaciones), sin consultas por cliente', async () => {
      const { service, prisma } = montar({ clientes: [cliente('a'), cliente('b'), cliente('c')] });
      await service.listarTramites(usuario('asesor'));
      expect(prisma.clientes.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.clientes.findFirst).not.toHaveBeenCalled();
      expect(prisma.correcciones_cliente.findFirst).not.toHaveBeenCalled();
    });

    it('sin clientes responde el resumen en cero y la lista vacía', async () => {
      const { service } = montar();
      expect(await service.listarTramites(usuario('asesor'))).toEqual({ resumen: { clientes_con_correcciones: 0, documentos_por_subir: 0 }, clientes: [] });
    });

    it('requiere: F2 con correcciones que no son de NSS, F3 con una de NSS, F4 con análisis si o requiere_mas_evidencia; correcciones solo en F2', async () => {
      const analisis = (aplica: string | null) => ({ analisis_recuperacion_semanas: aplica ? { aplica } : null });
      const { service } = montar({
        clientes: [
          cliente('f2', { correcciones_cliente: [corr('Corrección de CURP'), corr('Otro')] }),
          cliente('f3', { correcciones_cliente: [corr(TIPO_UNIFICACION_NSS)] }),
          cliente('f4si', { diagnostico_especializado: analisis('si') }),
          cliente('f4ev', { diagnostico_especializado: analisis('requiere_mas_evidencia') }),
          cliente('f4no', { diagnostico_especializado: analisis('no') }),
          cliente('todas', { correcciones_cliente: [corr(TIPO_UNIFICACION_NSS), corr('Otro')], diagnostico_especializado: analisis('si') }),
        ],
      });
      const r = await service.listarTramites(usuario('asesor'));
      const fases = (nombre: string) => r.clientes.find((c) => c.cliente_nombre.endsWith(`Ap-${nombre}`))!.fases;
      expect(fases('f2').map((f) => f.requiere)).toEqual([true, false, false]);
      expect(fases('f2').map((f) => f.correcciones)).toEqual([2, null, null]);
      expect(fases('f3').map((f) => f.requiere)).toEqual([false, true, false]);
      expect(fases('f3').map((f) => f.correcciones)).toEqual([0, null, null]);
      expect(fases('f4si').map((f) => f.requiere)).toEqual([false, false, true]);
      expect(fases('f4ev').map((f) => f.requiere)).toEqual([false, false, true]);
      expect(fases('f4no').map((f) => f.requiere)).toEqual([false, false, false]);
      expect(fases('todas').map((f) => f.requiere)).toEqual([true, true, true]);
      expect(fases('todas').map((f) => f.correcciones)).toEqual([1, null, null]);
    });

    it('documentos_cargados: F3 cuenta la certificación, F4 la constancia y el reintegro, F2 es null; el resumen cuenta F3/F4 requeridas sin documentos', async () => {
      const { service } = montar({
        clientes: [
          cliente('a', { correcciones_cliente: [corr(TIPO_UNIFICACION_NSS)], diagnostico_especializado: { analisis_recuperacion_semanas: { aplica: 'si' } } }),
          cliente('b', {
            correcciones_cliente: [corr(TIPO_UNIFICACION_NSS)],
            documentos_clientes: [doc(DOCUMENTO_UNIFICACION_NSS), doc(DOCUMENTO_UNIFICACION_NSS)],
          }),
          cliente('c', {
            diagnostico_especializado: { analisis_recuperacion_semanas: { aplica: 'si' } },
            documentos_clientes: [doc('Constancia de Aclaración de Semanas Cotizadas (IMSS)'), doc('Solicitud de Reintegro de Recursos (AFORE)'), doc('CURP')],
          }),
          cliente('d', { correcciones_cliente: [corr('Otro')] }),
        ],
      });
      const r = await service.listarTramites(usuario('asesor'));
      const fases = (n: string) => r.clientes.find((c) => c.cliente_nombre.endsWith(`Ap-${n}`))!.fases;
      expect(fases('a').map((f) => f.documentos_cargados)).toEqual([null, 0, 0]);
      expect(fases('b').map((f) => f.documentos_cargados)).toEqual([null, 2, 0]);
      expect(fases('c').map((f) => f.documentos_cargados)).toEqual([null, 0, 2]);
      expect(r.resumen).toEqual({ clientes_con_correcciones: 4, documentos_por_subir: 2 + 0 + 0 + 0 });
    });

    it('las 3 fases salen en orden con los campos de la etapa; sin la etapa: estatus null y avance 0; fecha_compromiso como AAAA-MM-DD', async () => {
      const { service } = montar({ clientes: [cliente('a', { correcciones_cliente: [corr('Otro')], etapas_tramite: [etapa(4, '2026-11-10T15:00:00Z', { id: 'x4' }), etapa(2, '2026-11-01T15:00:00Z', { id: 'x2' })] })] });
      const [c] = (await service.listarTramites(usuario('asesor'))).clientes;
      expect(c.fases.map((f) => f.numero_paso)).toEqual([2, 3, 4]);
      expect(c.fases[0]).toEqual({ numero_paso: 2, etapa_tramite_id: 'x2', estatus_id: 4, estatus: 'En proceso asesor', avance_porcentaje: 40, fecha_compromiso: '2026-12-01', accion_a_realizar: 'Pedir acta', requiere: true, correcciones: 1, documentos_cargados: null });
      expect(c.fases[1]).toEqual({ numero_paso: 3, etapa_tramite_id: null, estatus_id: null, estatus: null, avance_porcentaje: 0, fecha_compromiso: null, accion_a_realizar: null, requiere: false, correcciones: null, documentos_cargados: 0 });
      expect(c.actualizado_el?.toISOString()).toBe('2026-11-10T15:00:00.000Z');
    });

    it('sin etapas, actualizado_el es la fecha de ingreso a las 00:00 de Cancún; sin fecha de ingreso es null', async () => {
      const { service } = montar({
        clientes: [
          cliente('con', { correcciones_cliente: [corr('Otro')], fecha_ingreso: new Date('2026-03-10T00:00:00Z') }),
          cliente('sin', { correcciones_cliente: [corr('Otro')] }),
        ],
      });
      const r = await service.listarTramites(usuario('asesor'));
      expect(r.clientes.find((c) => c.cliente_nombre.endsWith('Ap-con'))!.actualizado_el?.toISOString()).toBe('2026-03-10T05:00:00.000Z');
      expect(r.clientes.find((c) => c.cliente_nombre.endsWith('Ap-sin'))!.actualizado_el).toBeNull();
    });

    it('ordena por actualizado_el descendente (sin fecha primero, como PostgreSQL), luego nombre e id', async () => {
      const t = (n: number) => etapa(2, `2026-11-0${n}T10:00:00Z`);
      const { service } = montar({
        clientes: [
          cliente('viejo', { correcciones_cliente: [corr('Otro')], etapas_tramite: [t(1)] }),
          cliente('nuevo', { correcciones_cliente: [corr('Otro')], etapas_tramite: [t(5)] }),
          cliente('b-empate', { correcciones_cliente: [corr('Otro')], etapas_tramite: [t(3)] }),
          cliente('a-empate', { correcciones_cliente: [corr('Otro')], etapas_tramite: [t(3)] }),
          cliente('sinfecha', { correcciones_cliente: [corr('Otro')] }),
        ],
      });
      const r = await service.listarTramites(usuario('asesor'));
      expect(r.clientes.map((c) => c.cliente_nombre.replace('Rosa Ap-', ''))).toEqual(['sinfecha', 'nuevo', 'a-empate', 'b-empate', 'viejo']);
    });

    it('entrega máximo 500 clientes, los más recientes, pero el resumen cuenta todos', async () => {
      const muchos = Array.from({ length: 503 }, (_, i) => cliente(`c${String(i).padStart(3, '0')}`, { correcciones_cliente: [corr(TIPO_UNIFICACION_NSS)], etapas_tramite: [etapa(3, new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString())] }));
      const { service } = montar({ clientes: muchos });
      const r = await service.listarTramites(usuario('asesor'));
      expect(LIMITE_LISTADO_CORRECCIONES).toBe(500);
      expect(r.clientes).toHaveLength(500);
      expect(r.resumen).toEqual({ clientes_con_correcciones: 503, documentos_por_subir: 503 });
      expect(r.clientes[0].cliente_nombre).toBe('Rosa Ap-c502');
      expect(r.clientes.some((c) => c.cliente_nombre === 'Rosa Ap-c000')).toBe(false);
    });

    it('el nombre une nombre y apellidos sin los nulos y la respuesta no incluye campos internos', async () => {
      const { service } = montar({ clientes: [cliente('a', { apellido_materno: 'Soto', correcciones_cliente: [corr('Otro')] })] });
      const [c] = (await service.listarTramites(usuario('asesor'))).clientes;
      expect(c.cliente_nombre).toBe('Rosa Ap-a Soto');
      expect(Object.keys(c).sort()).toEqual(['actualizado_el', 'cliente_id', 'cliente_nombre', 'fases']);
    });
  });
});

describe('CorreccionesLecturaController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const proto = CorreccionesLecturaController.prototype;
  const contexto = (handler: unknown, rol: string): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => CorreccionesLecturaController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('los trámites (listado, lista y detalle) son solo del asesor; auxiliar, administrador y financiero reciben 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CorreccionesLecturaController)).toEqual(['asesor']);
    for (const m of [proto.listarTramites, proto.listar, proto.obtener]) {
      expect(guard.canActivate(contexto(m, 'asesor'))).toBe(true);
      for (const rol of ['auxiliar administrativo', 'administrador', 'administrador financiero']) {
        expect(() => guard.canActivate(contexto(m, rol))).toThrow(ForbiddenException);
      }
    }
  });

  it('el catálogo de tipos lo leen asesor, auxiliar administrativo y administrador; el financiero recibe 403', () => {
    expect(Reflect.getMetadata(ROLES_KEY, proto.listarTipos)).toEqual(['asesor', 'auxiliar administrativo', 'administrador']);
    for (const rol of ['asesor', 'auxiliar administrativo', 'administrador']) expect(guard.canActivate(contexto(proto.listarTipos, rol))).toBe(true);
    expect(() => guard.canActivate(contexto(proto.listarTipos, 'administrador financiero'))).toThrow(ForbiddenException);
  });

  it('solo lectura: el controlador no tiene rutas de escritura', () => {
    expect(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort()).toEqual(['listar', 'listarTipos', 'listarTramites', 'obtener']);
  });
});
