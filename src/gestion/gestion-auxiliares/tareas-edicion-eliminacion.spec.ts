import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { GestionAuxiliaresController } from './gestion-auxiliares.controller';
import { GestionAuxiliaresService } from './gestion-auxiliares.service';
import { UpdateTareaDto } from './dto/update-tarea.dto';
import { Prisma } from '../../generated/prisma/client';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };
const etapaId = '33333333-3333-4333-8333-333333333333';

function fixture(estatus = 'pendiente', envios = 0) {
  const respuesta = { id: 't1', cliente_id: 'c1', auxiliar_id: 'aux1', titulo: 'Nueva tarea', instrucciones: 'Instrucciones', etapa_tramite_id: null, estatus };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 't1' }]),
    tareas_auxiliar: { findFirst: jest.fn().mockResolvedValue({ id: 't1', cliente_id: 'c1', estatus }), update: jest.fn().mockResolvedValue(respuesta), delete: jest.fn().mockResolvedValue({ id: 't1' }) },
    etapas_tramite: { findFirst: jest.fn().mockResolvedValue({ id: etapaId }) },
    envios_documento: { count: jest.fn().mockResolvedValue(envios), update: jest.fn() },
    versiones_documento: { deleteMany: jest.fn(), update: jest.fn() },
    cliente_auxiliares: { deleteMany: jest.fn(), update: jest.fn() },
    documentos_clientes: { deleteMany: jest.fn(), update: jest.fn() },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)) };
  return { service: new GestionAuxiliaresService(prisma as any, {} as any), prisma, tx, respuesta };
}

describe('edición de tareas', () => {
  it.each([
    [{ titulo: 'Nuevo' }, { titulo: 'Nuevo' }],
    [{ instrucciones: 'Nuevas' }, { instrucciones: 'Nuevas' }],
    [{ etapa_tramite_id: null }, { etapa_tramite_id: null }],
    [{ titulo: 'Nuevo', instrucciones: 'Nuevas', etapa_tramite_id: etapaId }, { titulo: 'Nuevo', instrucciones: 'Nuevas', etapa_tramite_id: etapaId }],
  ])('actualiza solo los campos indicados: %j', async (dto, data) => {
    const { service, tx, respuesta } = fixture();
    await expect(service.updateTarea('t1', dto, asesor)).resolves.toEqual(respuesta);
    expect(tx.tareas_auxiliar.update).toHaveBeenCalledWith({ where: { id: 't1' }, data, select: { id: true, cliente_id: true, auxiliar_id: true, titulo: true, instrucciones: true, etapa_tramite_id: true, estatus: true } });
    expect(tx.tareas_auxiliar.findFirst).toHaveBeenCalledWith({ where: { id: 't1', asignado_por: asesor.id, clientes: { asesor_id: asesor.id } }, select: { id: true, cliente_id: true, estatus: true } });
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
    expect(tx.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it.each(['pendiente', 'en_proceso', 'correcciones'])('permite editar en estado %s', async (estatus) => {
    const { service } = fixture(estatus);
    await expect(service.updateTarea('t1', { titulo: 'Nuevo' }, asesor)).resolves.toMatchObject({ id: 't1' });
  });
  it.each(['en_revision', 'validada', 'cancelada'])('rechaza editar en estado %s', async (estatus) => {
    const { service, tx } = fixture(estatus);
    await expect(service.updateTarea('t1', { titulo: 'Nuevo' }, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
  });
  it('rechaza etapa ajena o inexistente', async () => {
    const { service, tx } = fixture();
    tx.etapas_tramite.findFirst.mockResolvedValue(null);
    await expect(service.updateTarea('t1', { etapa_tramite_id: etapaId }, asesor)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.etapas_tramite.findFirst).toHaveBeenCalledWith({ where: { id: etapaId, cliente_id: 'c1' }, select: { id: true } });
    expect(tx.tareas_auxiliar.update).not.toHaveBeenCalled();
  });
  it('rechaza un cuerpo sin campos', async () => {
    const { service, prisma } = fixture();
    await expect(service.updateTarea('t1', {}, asesor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateTarea('t1', undefined as unknown as UpdateTareaDto, asesor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('eliminación de tareas', () => {
  it.each(['pendiente', 'en_proceso', 'correcciones'])('elimina tarea sin envíos en estado %s', async (estatus) => {
    const { service, tx } = fixture(estatus);
    await expect(service.deleteTarea('t1', asesor)).resolves.toEqual({ id: 't1', eliminada: true });
    expect(tx.envios_documento.count).toHaveBeenCalledWith({ where: { tarea_id: 't1' } });
    expect(tx.tareas_auxiliar.delete).toHaveBeenCalledWith({ where: { id: 't1' } });
    expect(tx.envios_documento.update).not.toHaveBeenCalled();
    expect(tx.versiones_documento.deleteMany).not.toHaveBeenCalled();
    expect(tx.documentos_clientes.deleteMany).not.toHaveBeenCalled();
    expect(tx.cliente_auxiliares.deleteMany).not.toHaveBeenCalled();
  });
  it.each(['en_revision', 'validada', 'cancelada'])('conserva tarea en estado %s', async (estatus) => {
    const { service, tx } = fixture(estatus);
    await expect(service.deleteTarea('t1', asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.tareas_auxiliar.delete).not.toHaveBeenCalled();
  });
  it('rechaza cualquier envío relacionado, aun cancelado o eliminado lógicamente', async () => {
    const { service, tx } = fixture('pendiente', 1);
    await expect(service.deleteTarea('t1', asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.envios_documento.count).toHaveBeenCalledWith({ where: { tarea_id: 't1' } });
    expect(tx.tareas_auxiliar.delete).not.toHaveBeenCalled();
  });
  it('convierte una carrera de clave foránea en 409', async () => {
    const { service, tx } = fixture();
    tx.tareas_auxiliar.delete.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('FK', { code: 'P2003', clientVersion: '7.10.1' }));
    await expect(service.deleteTarea('t1', asesor)).rejects.toBeInstanceOf(ConflictException);
  });
  it('oculta tareas ajenas o inexistentes y deniega otros roles', async () => {
    const { service, tx, prisma } = fixture();
    tx.tareas_auxiliar.findFirst.mockResolvedValue(null);
    await expect(service.deleteTarea('t1', asesor)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.updateTarea('t1', { titulo: 'Cambio' }, asesor)).rejects.toBeInstanceOf(NotFoundException);
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.deleteTarea('t1', asesor)).rejects.toBeInstanceOf(NotFoundException);
    for (const nombre of ['auxiliar administrativo', 'administrador']) {
      await expect(service.deleteTarea('t1', { ...asesor, roles: { nombre } })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.updateTarea('t1', { titulo: 'Cambio' }, { ...asesor, roles: { nombre } })).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(prisma.$transaction).toHaveBeenCalled();
  });
});

describe('DTO y cuerpo de tareas', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  it('recorta textos y permite quitar la etapa con null', async () => {
    await expect(pipe.transform({ titulo: '  Nombre  ', instrucciones: '  Hacerlo  ', etapa_tramite_id: null }, { type: 'body', metatype: UpdateTareaDto })).resolves.toEqual({ titulo: 'Nombre', instrucciones: 'Hacerlo', etapa_tramite_id: null });
  });
  it.each([{ titulo: '' }, { titulo: '   ' }, { titulo: null }, { instrucciones: ' ' }, { instrucciones: null }, { titulo: 'x'.repeat(251) }, { etapa_tramite_id: 'inválido' }, { titulo: 'Bien', cliente_id: 'c2' }])('rechaza cuerpo inválido: %j', async (body) => {
    await expect(pipe.transform(body, { type: 'body', metatype: UpdateTareaDto })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('rechaza propiedades en el cuerpo de DELETE', () => {
    const controller = new GestionAuxiliaresController({ deleteTarea: jest.fn() } as any);
    expect(() => controller.deleteTarea('t1', { extra: true }, asesor)).toThrow(BadRequestException);
  });
});
