import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const auxiliar = { id: '22222222-2222-4222-8222-222222222222', roles: { nombre: 'auxiliar administrativo' } };
const versionPendiente = { id: 'v1', numero_version: 1, archivo_path: 'clave.pdf', nombre_archivo_original: 'doc.pdf', mime_type: 'application/pdf', subido_por: auxiliar.id, fecha_carga: new Date('2026-01-01T00:00:00Z'), resultado: null };
const envioBase = { id: 'e1', cliente_id: 'c1', tarea_id: 't1', tipo_documento_id: 5, estatus_id: 1, documento_cliente_id: null, versiones_documento: [versionPendiente], documentos_clientes: null };

const revisionPrisma = (envio: any, estatusId = 3) => {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: envio.id }]),
    envios_documento: {
      findFirst: jest.fn().mockResolvedValue(envio),
      update: jest.fn().mockResolvedValue({ id: envio.id }),
      findMany: jest.fn().mockResolvedValue([{ versiones_documento: [{ resultado: 'validado' }] }]),
      findUnique: jest.fn().mockResolvedValue({ id: envio.id, documento_cliente_id: 'doc1' }),
    },
    versiones_documento: { update: jest.fn().mockResolvedValue({}) },
    tareas_auxiliar: {
      update: jest.fn().mockResolvedValue({ id: 't1', estatus: 'validada' }),
      findUnique: jest.fn().mockResolvedValue({ id: 't1', estatus: 'validada' }),
    },
  };
  const prisma = {
    envios_documento: { findFirst: jest.fn().mockResolvedValue({ id: envio.id }) },
    estatus_envio_documento: { findUnique: jest.fn().mockResolvedValue({ id: estatusId }) },
    $transaction: jest.fn().mockImplementation(async (cb: any) => cb(tx)),
  };
  return { prisma, tx };
};

describe('GestionAuxiliaresService', () => {
  it.each([asesor, auxiliar])('aplica filtros al cliente preservando alcance de $roles.nombre', async (user) => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any, {} as any);
    expect(await service.findAsignaciones({ afore_id: 7, fecha_desde: '2026-01-01', fecha_hasta: '2026-01-31', auxiliar_id: 'otro' }, user)).toEqual([]);
    const where = findMany.mock.calls[0][0].where;
    expect(where.clientes).toMatchObject({ afore_id: 7, fecha_ingreso: { gte: new Date('2026-01-01T00:00:00Z'), lte: new Date('2026-01-31T00:00:00Z') } });
    if (user === asesor) expect(where.clientes.asesor_id).toBe(asesor.id);
    else expect(where).toMatchObject({ auxiliar_id: auxiliar.id, activo: true });
  });
  it('limita al asesor a sus clientes y selecciona usuario_auxiliar', async () => {
    const findMany = jest.fn().mockResolvedValue([{ clientes: { usuarios: null }, usuario_auxiliar: { id: auxiliar.id } }]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any, {} as any);
    expect(await service.findAsignaciones({}, asesor)).toEqual([{ clientes: { asesor: null }, usuario_auxiliar: { id: auxiliar.id } }]);
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { clientes: { asesor_id: asesor.id } }, include: { usuario_auxiliar: { select: { id: true } } } });
  });
  it('obtiene asesor actual, AFORE y fecha en una consulta sin depender de tareas', async () => {
    const actual = { id: 'asesor-actual', nombre: 'Ana', apellido_paterno: 'López', apellido_materno: null };
    const cliente = { id: 'cliente', nombre: 'Cliente', apellido_paterno: 'Ejemplo', apellido_materno: null, asesor_id: actual.id, fecha_ingreso: null, afore_id: null, afore: null, usuarios: actual };
    const findMany = jest.fn().mockResolvedValue([{ id: 'asignacion', autorizado_por: 'asesor-anterior', clientes: cliente, usuario_auxiliar: { id: auxiliar.id } }]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any, {} as any);
    const result = await service.findAsignaciones({}, auxiliar);
    expect(result).toEqual([{ id: 'asignacion', autorizado_por: 'asesor-anterior', clientes: { id: 'cliente', nombre: 'Cliente', apellido_paterno: 'Ejemplo', apellido_materno: null, asesor_id: actual.id, fecha_ingreso: null, afore_id: null, afore: null, asesor: actual }, usuario_auxiliar: { id: auxiliar.id } }]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].include.clientes.select).toMatchObject({ usuarios: { select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true } }, afore: { select: { id: true, nombre: true } }, fecha_ingreso: true });
  });
  it.each([undefined, false, true])('limita al auxiliar a asignaciones activas aun con activo=%s', async (activo) => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new GestionAuxiliaresService({ cliente_auxiliares: { findMany } } as any, {} as any);
    await service.findAsignaciones({ activo }, auxiliar);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ auxiliar_id: auxiliar.id, activo: true });
  });
  it('deniega asignaciones al administrador', async () => {
    const service = new GestionAuxiliaresService({} as any, {} as any);
    await expect(service.findAsignaciones({}, { ...asesor, roles: { nombre: 'administrador' } })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('deniega al auxiliar la consulta de auxiliares disponibles', async () => {
    const service = new GestionAuxiliaresService({} as any, {} as any);
    await expect(service.listAuxiliares(auxiliar)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('no permite crear una tarea sin asignación activa', async () => {
    const prisma = {
      clientes: { findFirst: jest.fn().mockResolvedValue({ id: 'cliente' }) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new GestionAuxiliaresService(prisma as any, {} as any);
    await expect(service.createTarea({ cliente_id: 'cliente', auxiliar_id: auxiliar.id, titulo: 'Documento', instrucciones: 'Preparar' }, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('valida un envío con tarea e incorpora la versión aprobada al expediente conservando el archivo', async () => {
    const { prisma, tx } = revisionPrisma(envioBase);
    const documental = { incorporarVersionAprobada: jest.fn().mockResolvedValue({ documento: { id: 'doc1' }, archivosReemplazados: [] }) };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'validado', '  Correcto  ', asesor)).resolves.toMatchObject({ id: 't1', estatus: 'validada' });
    expect(prisma.envios_documento.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'e1', OR: expect.arrayContaining([expect.objectContaining({ tarea_id: null, clientes: { asesor_id: asesor.id } })]) });
    expect(documental.incorporarVersionAprobada).toHaveBeenCalledWith(tx, envioBase, versionPendiente, '  Correcto  ');
    expect(tx.versiones_documento.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { resultado: 'validado', comentario: 'Correcto', revisor_id: asesor.id, fecha_revision: expect.any(Date) } });
    expect(tx.envios_documento.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { estatus_id: 3, actualizado_en: expect.any(Date), cerrado_en: expect.any(Date), documento_cliente_id: 'doc1' } });
    expect(tx.tareas_auxiliar.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { estatus: 'validada', validado_por: asesor.id, validado_en: expect.any(Date), completado_en: expect.any(Date) } });
  });

  it('valida un envío sin tarea sin consultar ni actualizar tareas', async () => {
    const { prisma, tx } = revisionPrisma({ ...envioBase, tarea_id: null });
    const documental = { incorporarVersionAprobada: jest.fn().mockResolvedValue({ documento: { id: 'doc1' }, archivosReemplazados: [] }) };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).resolves.toEqual({ id: 'e1', documento_cliente_id: 'doc1' });
    expect(documental.incorporarVersionAprobada).toHaveBeenCalledTimes(1);
    expect(tx.envios_documento.findMany).not.toHaveBeenCalled();
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
  });

  it('borra los archivos reemplazados solo después de confirmar la transacción', async () => {
    const { prisma } = revisionPrisma({ ...envioBase, tarea_id: null });
    const documental = {
      incorporarVersionAprobada: jest.fn().mockResolvedValue({ documento: { id: 'doc1' }, archivosReemplazados: ['viejo.pdf'] }),
      limpiarArchivosReemplazados: jest.fn().mockResolvedValue(undefined),
    };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await service.revisarEnvio('e1', 'validado', undefined, asesor);
    expect(documental.limpiarArchivosReemplazados).toHaveBeenCalledWith(['viejo.pdf']);
  });

  it('no limpia archivos si la incorporación falla y la transacción no se confirma', async () => {
    const { prisma } = revisionPrisma({ ...envioBase, tarea_id: null });
    const documental = {
      incorporarVersionAprobada: jest.fn().mockRejectedValue(new ConflictException('ocupado')),
      limpiarArchivosReemplazados: jest.fn().mockResolvedValue(undefined),
    };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(documental.limpiarArchivosReemplazados).not.toHaveBeenCalled();
  });

  it('marca como no validado sin incorporar el documento y conserva la observación', async () => {
    const { prisma, tx } = revisionPrisma({ ...envioBase, tarea_id: null }, 2);
    const documental = { incorporarVersionAprobada: jest.fn() };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'no_validado', 'Falta firma', asesor)).resolves.toEqual({ id: 'e1', documento_cliente_id: 'doc1' });
    expect(documental.incorporarVersionAprobada).not.toHaveBeenCalled();
    expect(tx.versiones_documento.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { resultado: 'no_validado', comentario: 'Falta firma', revisor_id: asesor.id, fecha_revision: expect.any(Date) } });
    expect(tx.envios_documento.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { estatus_id: 2, actualizado_en: expect.any(Date), cerrado_en: null } });
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
  });

  it('repite la validación sin crear otro documento ni actualizar la revisión', async () => {
    const { prisma, tx } = revisionPrisma({ ...envioBase, tarea_id: null, documento_cliente_id: 'doc1', documentos_clientes: { id: 'doc1', cliente_id: 'c1' }, versiones_documento: [{ ...versionPendiente, resultado: 'validado' }] });
    const documental = { incorporarVersionAprobada: jest.fn() };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).resolves.toEqual({ id: 'e1', documento_cliente_id: 'doc1' });
    expect(documental.incorporarVersionAprobada).not.toHaveBeenCalled();
    expect(tx.versiones_documento.update).not.toHaveBeenCalled();
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it('impide que un envío quede vinculado a un documento de otro cliente', async () => {
    const { prisma } = revisionPrisma({ ...envioBase, tarea_id: null, documento_cliente_id: 'doc1', documentos_clientes: { id: 'doc1', cliente_id: 'otro' } });
    const service = new GestionAuxiliaresService(prisma as any, { incorporarVersionAprobada: jest.fn() } as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('no permite validar sin una versión pendiente', async () => {
    const { prisma } = revisionPrisma({ ...envioBase, tarea_id: null, versiones_documento: [{ ...versionPendiente, resultado: 'no_validado' }] });
    const documental = { incorporarVersionAprobada: jest.fn() };
    const service = new GestionAuxiliaresService(prisma as any, documental as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).rejects.toBeInstanceOf(BadRequestException);
    expect(documental.incorporarVersionAprobada).not.toHaveBeenCalled();
  });

  it('oculta un envío sin tarea de un asesor que no es el propietario del cliente', async () => {
    const prisma = { envios_documento: { findFirst: jest.fn().mockResolvedValue(null) }, $transaction: jest.fn() };
    const service = new GestionAuxiliaresService(prisma as any, {} as any);
    await expect(service.revisarEnvio('e1', 'validado', undefined, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('oculta al asesor los envíos ya validados en la tabla de revisión y conserva el historial del auxiliar', async () => {
    const prisma = { tareas_auxiliar: { findFirst: jest.fn().mockResolvedValue({ id: 't1' }) }, envios_documento: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new GestionAuxiliaresService(prisma as any, {} as any);
    await service.findEnviosTarea('t1', asesor);
    expect(prisma.envios_documento.findMany.mock.calls[0][0].where).toEqual({ tarea_id: 't1', documento_cliente_id: null, estatus_envio_documento: { es_final: false } });
    await service.findEnviosTarea('t1', auxiliar);
    expect(prisma.envios_documento.findMany.mock.calls[1][0].where).toEqual({ tarea_id: 't1' });
  });
});
