import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const auxiliar = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'auxiliar administrativo' } };

describe('GestionAuxiliaresService', () => {
  it.each([asesor, auxiliar])('aplica filtros al cliente preservando alcance de $roles.nombre', async (user) => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any);
    expect(await service.findAsignaciones({ afore_id: 7, fecha_desde: '2026-01-01', fecha_hasta: '2026-01-31', auxiliar_id: 'otro' }, user)).toEqual([]);
    const where = findMany.mock.calls[0][0].where;
    expect(where.clientes).toMatchObject({ afore_id: 7, fecha_ingreso: { gte: new Date('2026-01-01T00:00:00Z'), lte: new Date('2026-01-31T00:00:00Z') } });
    if (user === asesor) expect(where.clientes.asesor_id).toBe(asesor.id);
    else expect(where).toMatchObject({ auxiliar_id: auxiliar.id, activo: true });
  });
  it('limita al asesor a sus clientes y selecciona usuario_auxiliar', async () => {
    const findMany = jest.fn().mockResolvedValue([{ clientes: { usuarios: null }, usuario_auxiliar: { id: auxiliar.id } }]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any);
    expect(await service.findAsignaciones({}, asesor)).toEqual([{ clientes: { asesor: null }, usuario_auxiliar: { id: auxiliar.id } }]);
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { clientes: { asesor_id: asesor.id } }, include: { usuario_auxiliar: { select: { id: true } } } });
  });
  it('obtiene asesor actual, AFORE y fecha en una consulta sin depender de tareas', async () => {
    const actual = { id: 'asesor-actual', nombre: 'Ana', apellido_paterno: 'López', apellido_materno: null };
    const cliente = { id: 'cliente', nombre: 'Cliente', apellido_paterno: 'Ejemplo', apellido_materno: null, asesor_id: actual.id, fecha_ingreso: null, afore_id: null, afore: null, usuarios: actual };
    const findMany = jest.fn().mockResolvedValue([{ id: 'asignacion', autorizado_por: 'asesor-anterior', clientes: cliente, usuario_auxiliar: { id: auxiliar.id } }]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any);
    const result = await service.findAsignaciones({}, auxiliar);
    expect(result).toEqual([{ id: 'asignacion', autorizado_por: 'asesor-anterior', clientes: { id: 'cliente', nombre: 'Cliente', apellido_paterno: 'Ejemplo', apellido_materno: null, asesor_id: actual.id, fecha_ingreso: null, afore_id: null, afore: null, asesor: actual }, usuario_auxiliar: { id: auxiliar.id } }]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].include.clientes.select).toMatchObject({ usuarios: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } }, afore: { select: { id: true, nombre: true } }, fecha_ingreso: true });
  });
  it.each([undefined, false, true])('limita al auxiliar a asignaciones activas aun con activo=%s', async (activo) => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any);
    await service.findAsignaciones({ activo }, auxiliar);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ auxiliar_id: auxiliar.id, activo: true });
  });
  it('deniega asignaciones al administrador', async () => {
    const service = new GestionAuxiliaresService({} as any);
    await expect(service.findAsignaciones({}, { ...asesor, roles: { nombre: 'administrador' } })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('deniega al auxiliar la consulta de auxiliares disponibles', async () => {
    const service = new GestionAuxiliaresService({} as any);
    await expect(service.listAuxiliares(auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('no permite crear una tarea sin asignación activa', async () => {
    const prisma = {
      clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente' }) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new GestionAuxiliaresService(prisma as any);
    await expect(service.createTarea({ cliente_id: 'cliente', auxiliar_id: auxiliar.id, titulo: 'Documento', instrucciones: 'Preparar' }, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });
});
