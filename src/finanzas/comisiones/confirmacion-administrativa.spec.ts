import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { ComisionesService } from './comisiones.service';

describe('Administrative confirmation without bank evidence', () => {
  const admin = { id: 'actor', activo: true, roles: { nombre: 'administrador' } };
  let tx: any;
  let service: ComisionesService;
  beforeEach(() => {
    const rows = [1, 2].map(id => ({ id: `commission-${id}`, estado_id: 1,
      monto_comision: { toFixed: () => '25.00' }, valor_aplicado: { toString: () => '25' },
      conceptos_dispersion: { nombre: id === 1 ? 'Asesor' : 'Empresa' },
      estados_comisiones: { nombre: 'Pendiente de dispersión' },
      receptor_nombre_snapshot: null, receptores_dispersion: { activo: true, usuario_id: "advisor", usuarios_receptor: { activo: true } }, dispersiones_comision: null, detalle_prenomina_id: null }));
    tx = { $queryRaw: jest.fn(), pagos: { findUnique: jest.fn(async () => ({ estados_pago: { nombre: 'Validado' }, contratos: { asesor_id: 'advisor' } })) },
      comisiones: { findMany: jest.fn(async () => rows), updateMany: jest.fn(async () => ({ count: 1 })) },
      cortes_pagos_reservados: { count: jest.fn(async () => 0) },
      estados_comisiones: { findUnique: jest.fn(async () => ({ id: 2 })) },
      historial_estados_comisiones: { create: jest.fn() } };
    service = new ComisionesService({ $transaction: (fn: any) => fn(tx) } as any,
      {} as any, { getOrThrow: () => 10 } as any);
  });
  it('previews without writes', async () => {
    const result = await service.administrativeDistribution('pay', admin);
    expect(result).toMatchObject({ conceptos: [{ id: 'commission-1', importe: '25.00', bloqueo: null }, { id: 'commission-2', bloqueo: null }] });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.comisiones.updateMany).not.toHaveBeenCalled();
  });
  it('confirms every pending concept with amount and actor audited, no storage', async () => {
    await service.administrativeDistribution('pay', admin, ['commission-1', 'commission-2'], true);
    expect(tx.comisiones.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.historial_estados_comisiones.create.mock.calls[0][0].data).toMatchObject({ cambiado_por: 'actor' });
    expect(JSON.parse(tx.historial_estados_comisiones.create.mock.calls[0][0].data.comentario))
      .toMatchObject({ operacion: 'confirmacion_administrativa', importe: '25.00' });
  });
  it('rejects all before any update when reserved', async () => {
    tx.pagos.findUnique.mockResolvedValue({
      estados_pago: { nombre: 'Validado' },
      cortes_pagos_reservados: { cortes_financieros: { estados_corte: { nombre: 'Cerrado' } } },
    });
    await expect(service.administrativeDistribution('pay', admin, ['commission-1', 'commission-2'], true)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.comisiones.updateMany).not.toHaveBeenCalled();
  });
  it('rejects stale general selection even if only one pending was requested', async () => {
    await expect(service.administrativeDistribution('pay', admin, ['commission-1'], true)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.comisiones.updateMany).not.toHaveBeenCalled();
  });
  it('rejects repeated confirmation and consolidated payroll', async () => {
    const rows = await tx.comisiones.findMany();
    rows[0].estados_comisiones.nombre = 'Dispersada';
    await expect(service.administrativeDistribution('pay', admin, ['commission-1'])).rejects.toBeInstanceOf(ConflictException);
    rows[0].estados_comisiones.nombre = 'Pendiente de dispersión';
    rows[0].detalle_prenomina_id = 'payroll';
    await expect(service.administrativeDistribution('pay', admin, ['commission-1'])).rejects.toBeInstanceOf(ConflictException);
    expect(tx.comisiones.updateMany).not.toHaveBeenCalled();
  });
  it('returns no lines for an existing payment without commissions and 404 for a missing one', async () => {
    tx.comisiones.findMany.mockResolvedValue([]);
    await expect(service.administrativeDistribution('pay', admin)).resolves.toMatchObject({ conceptos: [] });
    tx.pagos.findUnique.mockResolvedValue(null);
    await expect(service.administrativeDistribution('missing', admin)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('validates an individual selection and audits the original Decimal and correlation id', async () => {
    const finance = { ...admin, roles: { nombre: 'administrador financiero' } };
    await service.administrativeDistribution('pay', finance, ['commission-1'], false, 'request');
    expect(tx.$queryRaw.mock.calls.every(([query]: any) => query.sql.includes('FOR UPDATE'))).toBe(true);
    expect(tx.comisiones.updateMany).toHaveBeenCalledTimes(1);
    expect(JSON.parse(tx.historial_estados_comisiones.create.mock.calls[0][0].data.comentario))
      .toMatchObject({ alcance: 'individual', importe: '25.00', solicitud_id: 'request' });
    await expect(service.administrativeDistribution('pay', finance, ['commission-1', 'commission-1'], true)).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([['P2034', {}], ['P2010', { code: '40001' }], ['P2010', { code: '40P01' }]])(
    'maps a concurrency rejection (%s) to a conflict without automatic retry', async (code, meta) => {
      tx.$queryRaw.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('conflict', { code, meta, clientVersion: 'test' }));
      await expect(service.administrativeDistribution('pay', admin, ['commission-1'])).rejects.toBeInstanceOf(ConflictException);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.comisiones.updateMany).not.toHaveBeenCalled();
    },
  );
  it('resolves a repeated request without writing another audit event', async () => {
    await service.administrativeDistribution('pay', admin, ['commission-1'], false, 'request');
    const [line] = await tx.comisiones.findMany();
    line.estados_comisiones.nombre = 'Dispersada';
    line.historial_estados_comisiones = [tx.historial_estados_comisiones.create.mock.calls[0][0].data];
    await expect(service.administrativeDistribution('pay', admin, ['commission-1'], false, 'request'))
      .resolves.toMatchObject({ confirmadas: ['commission-1'] });
    await expect(service.administrativeDistribution('pay', admin, ['commission-2'], false, 'request'))
      .rejects.toBeInstanceOf(ConflictException);
    expect(tx.historial_estados_comisiones.create).toHaveBeenCalledTimes(1);
  });
  it('rejects advisor without accessing the transaction', async () => {
    await expect(service.administrativeDistribution('pay', { ...admin, roles: { nombre: 'asesor' } }, ['commission-1'])).rejects.toBeInstanceOf(ForbiddenException);
  });
});
