import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GestionDocumentalService } from './gestion-documental.service';

describe('GestionDocumentalService.updateEnvio', () => {
  const auxiliar = { id: 'aux-1', roles: { nombre: 'auxiliar administrativo' } };
  const baseEnvio = { id: 'env-1', cliente_id: 'cli-1', documento_cliente_id: null, estatus_envio_documento: { es_final: false } };
  const tarea = { id: 'tarea-1' };
  const respuesta = { id: 'env-1', cliente_id: 'cli-1', tarea_id: null, titulo: 'Nuevo título', tipo_documento_id: 5, actualizado_en: new Date(), tipo_documento: { id: 5, nombre: 'Identificación' } };

  function fixture(options: { envio?: unknown; lock?: unknown[]; assignment?: unknown; tipo?: unknown; tarea?: unknown } = {}) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue(options.lock ?? [{ id: 'env-1' }]),
      envios_documento: {
        findFirst: jest.fn().mockResolvedValue(options.envio === undefined ? baseEnvio : options.envio),
        update: jest.fn().mockResolvedValue(respuesta),
      },
      tipo_documento: { findUnique: jest.fn().mockResolvedValue(options.tipo === undefined ? { id: 5 } : options.tipo) },
      tareas_auxiliar: { findFirst: jest.fn().mockResolvedValue(options.tarea === undefined ? tarea : options.tarea) },
      cliente_auxiliares: { findFirst: jest.fn().mockResolvedValue(options.assignment === undefined ? { id: 'asig-1' } : options.assignment) },
    };
    const prisma = { $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)) };
    return { tx, prisma, service: new GestionDocumentalService(prisma as any, {} as any) };
  }

  it('actualiza solo los campos enviados, incluye el tipo y conserva una respuesta pública', async () => {
    const { tx, service } = fixture();
    await expect(service.updateEnvio('env-1', { tipo_documento_id: 5 }, auxiliar as any)).resolves.toEqual(respuesta);
    expect(tx.envios_documento.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'env-1' },
      data: { tipo_documento_id: 5, actualizado_en: expect.any(Date) },
      select: expect.objectContaining({ tipo_documento: { select: { id: true, nombre: true } } }),
    }));
    expect(tx.envios_documento.update.mock.calls[0][0].data).not.toHaveProperty('cliente_id');
    expect(tx.envios_documento.update.mock.calls[0][0].data).not.toHaveProperty('estatus_id');
  });

  it('permite quitar la tarea con null sin cambiar el estado de la tarea', async () => {
    const { tx, service } = fixture();
    await service.updateEnvio('env-1', { tarea_id: null }, auxiliar as any);
    expect(tx.tareas_auxiliar.findFirst).not.toHaveBeenCalled();
    expect(tx.envios_documento.update).toHaveBeenCalledWith(expect.objectContaining({ data: { tarea_id: null, actualizado_en: expect.any(Date) } }));
    expect(tx.tareas_auxiliar).not.toHaveProperty('update');
  });

  it('actualiza tarea y tipo juntos sin escribir en otras entidades', async () => {
    const { tx, service } = fixture();
    await service.updateEnvio('env-1', { tarea_id: 'tarea-1', tipo_documento_id: 5 }, auxiliar as any);
    expect(tx.envios_documento.update).toHaveBeenCalledTimes(1);
    expect(tx.envios_documento.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'env-1' },
      data: { tarea_id: 'tarea-1', tipo_documento_id: 5, actualizado_en: expect.any(Date) },
    }));
    expect(tx.tareas_auxiliar).not.toHaveProperty('update');
    expect(tx).not.toHaveProperty('versiones_documento');
  });

  it('valida que una nueva tarea pertenezca al cliente, auxiliar y esté abierta', async () => {
    const { tx, service } = fixture();
    await service.updateEnvio('env-1', { tarea_id: 'tarea-1' }, auxiliar as any);
    expect(tx.tareas_auxiliar.findFirst).toHaveBeenCalledWith({ where: { id: 'tarea-1', cliente_id: 'cli-1', auxiliar_id: 'aux-1', estatus: { notIn: ['validada', 'cancelada'] } }, select: { id: true } });
  });

  it.each([
    ['otro cliente', { id: 'tarea-1', cliente_id: 'cli-2', auxiliar_id: 'aux-1' }],
    ['otro auxiliar', { id: 'tarea-1', cliente_id: 'cli-1', auxiliar_id: 'aux-2' }],
    ['inexistente', null],
  ])('rechaza una tarea de %s sin modificar el envío', async (_caso, tareaExistente) => {
    const { tx, service } = fixture();
    tx.tareas_auxiliar.findFirst.mockImplementation(async ({ where }) =>
      tareaExistente && tareaExistente.id === where.id && tareaExistente.cliente_id === where.cliente_id && tareaExistente.auxiliar_id === where.auxiliar_id ? tareaExistente : null,
    );
    await expect(service.updateEnvio('env-1', { tarea_id: 'tarea-1' }, auxiliar as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it.each(['asesor', 'administrador'])('rechaza el rol %s', async (rol) => {
    const { prisma, service } = fixture();
    await expect(service.updateEnvio('env-1', { tipo_documento_id: 5 }, { id: 'otro', roles: { nombre: rol } } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza un cuerpo vacío y roles distintos antes de abrir transacción', async () => {
    const { prisma, service } = fixture();
    await expect(service.updateEnvio('env-1', {}, auxiliar as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateEnvio('env-1', { desconocido: true } as any, auxiliar as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateEnvio('env-1', { titulo: 'X' }, { id: 'asesor', roles: { nombre: 'asesor' } } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('oculta envíos inexistentes o de otro auxiliar', async () => {
    const missing = fixture({ lock: [] });
    await expect(missing.service.updateEnvio('env-1', { titulo: 'X' }, auxiliar as any)).rejects.toBeInstanceOf(NotFoundException);
    const ownedByOther = fixture({ envio: null });
    await expect(ownedByOther.service.updateEnvio('env-1', { titulo: 'X' }, auxiliar as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(ownedByOther.tx.envios_documento.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'env-1', creado_por: 'aux-1' } }));
  });

  it.each([
    [{ ...baseEnvio, documento_cliente_id: 'doc-1' }],
    [{ ...baseEnvio, estatus_envio_documento: { es_final: true } }],
  ])('rechaza un envío cerrado o ya incorporado', async (envio) => {
    const { tx, service } = fixture({ envio });
    await expect(service.updateEnvio('env-1', { titulo: 'X' }, auxiliar as any)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it('exige una asignación activa al cliente', async () => {
    const { tx, service } = fixture({ assignment: null });
    await expect(service.updateEnvio('env-1', { titulo: 'X' }, auxiliar as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
  });

  it('rechaza tipo inexistente y tarea que no esté disponible para ese cliente y auxiliar', async () => {
    const tipoInexistente = fixture({ tipo: null });
    await expect(tipoInexistente.service.updateEnvio('env-1', { tipo_documento_id: 8 }, auxiliar as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(tipoInexistente.tx.envios_documento.update).not.toHaveBeenCalled();
    const tareaInvalida = fixture({ tarea: null });
    await expect(tareaInvalida.service.updateEnvio('env-1', { tarea_id: 'tarea-ajena' }, auxiliar as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(tareaInvalida.tx.envios_documento.update).not.toHaveBeenCalled();
  });
});
