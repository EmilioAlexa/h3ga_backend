import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { ComisionesService } from './comisiones.service';
import { ComisionesController } from './comisiones.controller';
import { EditReceptorDispersionDto } from './dto/edit-receptor-dispersion.dto';

const id = '00000000-0000-4000-8000-000000000111';
const actor = (nombre = 'administrador') => ({ id: '00000000-0000-4000-8000-000000000222', activo: true, roles: { nombre } });
const dto = { nombre_externo: 'Nombre corregido' };
const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError('conflict', { code, clientVersion: 'test' });

describe('Receiver lifecycle: financial references remain immutable', () => {
  let service: ComisionesService;
  let db: any;
  let receiver: any;
  let ready: boolean;
  let history: boolean;
  let unknownFk: boolean;
  beforeEach(() => {
    receiver = { id, concepto_id: 33, usuario_id: null, nombre_externo: 'Nombre original', activo: true, creado_por: actor().id, creado_en: new Date(0), actualizado_en: new Date(0) };
    ready = true; history = false; unknownFk = false;
    db = {
      $queryRaw: jest.fn(async (sql: any) => {
        const text = sql.sql;
        if (text.includes('AS ready')) return [{ ready }];
        if (text.includes('AS referenced')) return [{ referenced: history }];
        if (text.includes('AS unknown')) return [{ unknown: unknownFk }];
        return [{ id }];
      }),
      $executeRaw: jest.fn(async () => 1),
      receptores_dispersion: {
        findUnique: jest.fn(async () => receiver),
        update: jest.fn(async ({ data }: any) => ({ ...receiver, ...data })),
        delete: jest.fn(async () => receiver),
      },
      conceptos_dispersion: { findUnique: jest.fn(async () => ({ nombre: 'Director', activo: true, es_remanente: false })) },
      usuarios: { findUnique: jest.fn(async () => ({ activo: true, roles: { nombre: 'asesor' } })) },
      comisiones: { count: jest.fn(async () => 0) },
      contrato_dispersion_detalle: { count: jest.fn(async () => 0) },
      detalle_prenomina: { count: jest.fn(async () => 0) },
    };
    db.$transaction = jest.fn(async (fn: any) => fn(db));
    service = new ComisionesService(db, {} as any, { getOrThrow: () => 10 } as any);
  });

  it.each(['administrador', 'administrador financiero'])('edits only a descriptive name for %s without reason and with actor/UUID audit', async role => {
    const result = await service.editReceptor(id, dto, actor(role));
    expect(result).toMatchObject({ id, concepto_id: 33, usuario_id: null, nombre_externo: dto.nombre_externo });
    expect(db.receptores_dispersion.update.mock.calls[0][0].data).toEqual({ nombre_externo: dto.nombre_externo, actualizado_en: expect.any(Date) });
    const audit = db.$executeRaw.mock.calls[0][0];
    expect(audit.sql).toContain('INSERT INTO public.historial_receptores_dispersion');
    expect(audit.values).toEqual(expect.arrayContaining([id, actor().id, 'editar', null]));
    expect(JSON.parse(audit.values[5])).toMatchObject({ id, nombre_externo: 'Nombre original' });
    expect(JSON.parse(audit.values[6])).toMatchObject({ id, nombre_externo: dto.nombre_externo });
    expect(audit.values[4]).toBeNull();
    expect(db.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
  });

  it.each(['nombre_externo'])('rejects missing/blank edit %s', async key => {
    await expect(service.editReceptor(id, { ...dto, [key]: '  ' }, actor())).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it.each(['concepto_id', 'usuario_id', 'activo', 'motivo'])('rejects an identity/state field %s', async key => {
    await expect(service.editReceptor(id, { ...dto, [key]: 'forbidden' } as any, actor())).rejects.toBeInstanceOf(BadRequestException);
  });
  it('rejects inactive, linked and unchanged receivers', async () => {
    receiver.activo = false;
    await expect(service.editReceptor(id, dto, actor())).rejects.toBeInstanceOf(ConflictException);
    receiver.activo = true; receiver.usuario_id = actor().id;
    await expect(service.editReceptor(id, dto, actor())).rejects.toBeInstanceOf(ConflictException);
    receiver.usuario_id = null;
    await expect(service.editReceptor(id, { ...dto, nombre_externo: receiver.nombre_externo }, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.update).not.toHaveBeenCalled();
  });
  it('maps a duplicate name to 409', async () => {
    db.receptores_dispersion.update.mockRejectedValue(prismaError('P2002'));
    await expect(service.editReceptor(id, dto, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
  it.each(['comisiones', 'contrato_dispersion_detalle', 'detalle_prenomina'])('blocks editing a referenced name: %s', async table => {
    db[table].count.mockResolvedValue(1);
    await expect(service.editReceptor(id, dto, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.update).not.toHaveBeenCalled();
  });
  it('blocks JSON historical configuration references', async () => {
    history = true;
    await expect(service.editReceptor(id, dto, actor())).rejects.toBeInstanceOf(ConflictException);
    receiver.activo = false;
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
  });

  it.each(['administrador', 'administrador financiero'])('reactivates the same UUID for %s without updating assignments', async role => {
    receiver.activo = false;
    expect(await service.reactivateReceptor(id, actor(role))).toMatchObject({ id, activo: true, nombre_externo: 'Nombre original' });
    expect(db.receptores_dispersion.update.mock.calls[0][0].data).toEqual({ activo: true, actualizado_en: expect.any(Date) });
    expect(db.$executeRaw.mock.calls[0][0].values).toContain('reactivar');
  });
  it('reactivates a valid linked Asesor without replacing the account', async () => {
    receiver.activo = false; receiver.usuario_id = actor().id; receiver.nombre_externo = null;
    db.conceptos_dispersion.findUnique.mockResolvedValue({ nombre: 'Asesor', activo: true, es_remanente: false });
    expect(await service.reactivateReceptor(id, actor())).toMatchObject({ id, usuario_id: actor().id, activo: true });
    expect(db.$queryRaw.mock.calls.map(([sql]: any) => sql.sql).join(' ')).toContain('public.usuarios');
  });
  it('rejects reactivating an active receiver', async () => {
    await expect(service.reactivateReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
  });
  it.each([
    { nombre: 'Director', activo: false, es_remanente: false },
    { nombre: 'Empresa', activo: true, es_remanente: true },
    { nombre: 'Referidor', activo: true, es_remanente: false },
    null,
  ])('rejects an invalid/currently unsupported concept %j', async concept => {
    receiver.activo = false; db.conceptos_dispersion.findUnique.mockResolvedValue(concept);
    await expect(service.reactivateReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
  });
  it.each([{ activo: false, roles: { nombre: 'asesor' } }, { activo: true, roles: { nombre: 'administrador' } }, null])('rejects invalid linked account %j', async account => {
    receiver.activo = false; receiver.usuario_id = actor().id; receiver.nombre_externo = null;
    db.conceptos_dispersion.findUnique.mockResolvedValue({ nombre: 'Asesor', activo: true });
    db.usuarios.findUnique.mockResolvedValue(account);
    await expect(service.reactivateReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
  });
  it('blocks reactivation that could enable an active assignment', async () => {
    receiver.activo = false; db.contrato_dispersion_detalle.count.mockResolvedValue(1);
    await expect(service.reactivateReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
  });
  it('blocks pending or unknown commissions without financial writes', async () => {
    receiver.activo = false; db.comisiones.count.mockResolvedValue(1);
    await expect(service.reactivateReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.comisiones.count).toHaveBeenCalledWith({ where: { receptor_dispersion_id: id, NOT: { estados_comisiones: { nombre: { in: ['Dispersada', 'Cancelada'] } } } } });
    expect(db.receptores_dispersion.update).not.toHaveBeenCalled();
  });

  it.each(['administrador', 'administrador financiero'])('deletes an unreferenced inactive receiver for %s and audits independently', async role => {
    receiver.activo = false;
    expect(await service.deleteReceptor(id, actor(role))).toEqual({ id, eliminado: true });
    expect(db.receptores_dispersion.delete).toHaveBeenCalledWith({ where: { id } });
    const values = db.$executeRaw.mock.calls[0][0].values;
    expect(values).toEqual(expect.arrayContaining([id, 'eliminar', actor().id, 'null']));
  });
  it('rejects deleting an active receiver even with no commissions', async () => {
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.delete).not.toHaveBeenCalled();
  });
  it.each(['Pendiente', 'Pendiente de dispersión', 'Dispersada', 'Cancelada', 'Estado futuro'])('blocks deletion for ANY commission, including %s', async _state => {
    receiver.activo = false; db.comisiones.count.mockResolvedValue(1);
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.comisiones.count).toHaveBeenCalledWith({ where: { receptor_dispersion_id: id } });
    expect(db.receptores_dispersion.delete).not.toHaveBeenCalled();
  });
  it.each(['contrato_dispersion_detalle', 'detalle_prenomina'])('blocks deletion with %s', async table => {
    receiver.activo = false; db[table].count.mockResolvedValue(1);
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.delete).not.toHaveBeenCalled();
  });
  it('fails closed if a new FK appears', async () => {
    receiver.activo = false; unknownFk = true;
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.delete).not.toHaveBeenCalled();
  });
  it.each(['P2003', 'P2014', 'P2034'])('maps concurrent/reference conflict %s to 409', async code => {
    receiver.activo = false; db.receptores_dispersion.delete.mockRejectedValue(prismaError(code));
    await expect(service.deleteReceptor(id, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
  it.each(['editReceptor', 'reactivateReceptor', 'deleteReceptor'])('denies advisor/inactive actor for %s before any SQL', async operation => {
    const args = operation === 'editReceptor' ? [id, dto] : [id];
    await expect((service as any)[operation](...args, actor('asesor'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect((service as any)[operation](...args, { ...actor(), activo: false })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it.each(['editReceptor', 'reactivateReceptor', 'deleteReceptor'])('returns 404 for nonexistent receiver in %s', async operation => {
    db.receptores_dispersion.findUnique.mockResolvedValue(null);
    const args = operation === 'editReceptor' ? [id, dto] : [id];
    await expect((service as any)[operation](...args, actor())).rejects.toBeInstanceOf(NotFoundException);
  });
  it.each(['editReceptor', 'reactivateReceptor', 'deleteReceptor'])('disables %s while persistent audit is unavailable', async operation => {
    receiver.activo = operation === 'editReceptor'; ready = false;
    const args = operation === 'editReceptor' ? [id, dto] : [id];
    await expect((service as any)[operation](...args, actor())).rejects.toBeInstanceOf(ConflictException);
    expect(db.receptores_dispersion.update).not.toHaveBeenCalled();
    expect(db.receptores_dispersion.delete).not.toHaveBeenCalled();
  });
  it('propagates audit failure to the transaction, rather than reporting success', async () => {
    receiver.activo = false; db.$executeRaw.mockRejectedValue(new Error('audit unavailable'));
    await expect(service.deleteReceptor(id, actor())).rejects.toThrow();
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('Receiver route and DTO restrictions', () => {
  it.each(['editReceiver', 'reactivateReceiver', 'deleteReceiver'])('%s allows both admins only', method => {
    expect(Reflect.getMetadata('roles', (ComisionesController.prototype as any)[method])).toEqual(['administrador', 'administrador financiero']);
  });
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  it.each([
    { ...dto, concepto_id: 99 }, { ...dto, usuario_id: id }, { ...dto, activo: true },
    { ...dto, nombre_externo: '' }, { ...dto, motivo: '  ' },
    { ...dto, nombre_externo: 'a'.repeat(151) }, { ...dto, motivo: 'a'.repeat(1001) },
    { ...dto, nombre_externo: null }, { ...dto, motivo: null },
  ])('rejects malformed or privileged edit payload %#', async body => {
    await expect(pipe.transform(body, { type: 'body', metatype: EditReceptorDispersionDto })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('trims the only editable field without requiring a reason', async () => {
    expect(await pipe.transform({ nombre_externo: ' Nombre ' }, { type: 'body', metatype: EditReceptorDispersionDto })).toMatchObject({ nombre_externo: 'Nombre' });
  });
});
