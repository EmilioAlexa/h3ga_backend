import { PagosProgramadosService } from './pagos-programados.service';

const advisor = { id: 'asesor', activo: true, roles: { nombre: 'asesor' } };
const admin = { id: 'admin', activo: true, roles: { nombre: 'administrador' } };
const due = new Date('2026-12-15T00:00:00Z');
const basic = { contrato_id: 'contrato', numero_pago: 2, fecha_vencimiento: due };
const known = { ...basic, fecha_esperada: due, monto_esperado: '20.00' };

describe('create scheduled obligations without payment side effects', () => {
  let tx: any;
  let service: PagosProgramadosService;
  beforeEach(() => {
    tx = {
      contratos: { findUnique: jest.fn().mockResolvedValue({
        id: 'contrato', asesor_id: advisor.id, servicios: { codigo_folio: 'APD' }, estados_contratos: { nombre: 'Activo' },
      }) },
      tipos_cobro: { findUnique: jest.fn().mockResolvedValue({
        id: 2, activo: true, nombre: 'Penalización',
      }) },
      pagos_programados: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(async ({ data }) => ({ ...data, pagos: [] })),
      },
      estados_pago_programado: { findMany: jest.fn().mockResolvedValue([]) },
      pagos: { create: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([{ locked: 1 }]),
    };
    service = new PagosProgramadosService({
      $transaction: jest.fn(async callback => callback(tx)),
    } as any);
  });
  afterEach(() => expect(tx.pagos.create).not.toHaveBeenCalled());

  it('keeps an unspecified expected amount NULL and preserves civil dates and sequence', async () => {
    await service.create({ ...basic, periodo: due }, advisor);
    expect(tx.pagos_programados.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        numero_pago: 2, monto_esperado: null, fecha_vencimiento: due, periodo: due,
      }),
    }));
    expect(tx.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
  });

  it.each(['Finalizado', 'Cancelado', 'Borrador'])('rechaza una obligación nueva con contrato %s', async (nombre) => {
    tx.contratos.findUnique.mockResolvedValue({ id: 'contrato', asesor_id: advisor.id,
      servicios: { codigo_folio: 'APD' }, estados_contratos: { nombre } });
    await expect(service.create(basic, admin)).rejects.toMatchObject({ status: 409 });
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
  });

  it('rejects explicit zero as an expected amount but accepts an omitted amount', async () => {
    await expect(service.create({ ...basic, monto_esperado: '0.00' }, admin))
      .rejects.toMatchObject({ status: 400, message: 'monto_esperado debe ser mayor que cero' });
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
  });

  it('locks before looking for duplicates and requires a reason for the same concept', async () => {
    tx.pagos_programados.findMany.mockResolvedValue([{ tipo_cobro_id: null }]);
    await expect(service.create(known, admin)).rejects.toMatchObject({ status: 409 });
    expect(tx.$queryRaw.mock.invocationCallOrder[0])
      .toBeLessThan(tx.pagos_programados.findMany.mock.invocationCallOrder[0]);
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
    await service.create({ ...known, justificacion_duplicado: ' Segundo cobro ' }, admin);
    const data = tx.pagos_programados.create.mock.calls[0][0].data;
    expect(data.justificacion_duplicado).toBe('Segundo cobro');
    expect(data.monto_esperado.toString()).toBe('20');
  });

  it.each(['TOPADO', 'NO_TOPADO'] as const)('stores APD %s and penalty motive separately', async (classification) => {
    await service.create({
      ...known, tipo_cobro_id: 2, motivo_penalizacion: 'Motivo de prueba',
      clasificacion_tope_apd: classification, monto_recibido_beneficiario_apd: '0.00',
    }, admin);
    const data = tx.pagos_programados.create.mock.calls[0][0].data;
    expect(data.clasificacion_tope_apd).toBe(classification);
    expect(data.motivo_penalizacion).toBe('Motivo de prueba');
    expect(data.monto_recibido_beneficiario_apd.toString()).toBe('0');
    expect(data.monto_esperado.toString()).toBe('20');
  });

  it('rejects missing motive, a non-APD penalty and an advisor outside their contract scope', async () => {
    await expect(service.create({ ...known, tipo_cobro_id: 2 }, admin)).rejects.toMatchObject({ status: 400 });
    tx.contratos.findUnique.mockResolvedValue({ id: 'contrato', asesor_id: 'otro', servicios: { codigo_folio: 'M10' }, estados_contratos: { nombre: 'Activo' } });
    await expect(service.create({ ...known, tipo_cobro_id: 2, motivo_penalizacion: 'Motivo' }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(service.create(basic, advisor)).rejects.toMatchObject({ status: 404 });
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
  });
});

describe('locked audited cancellation', () => {
  const obligation = { id: 'row', estado_id: 1, estados_pago_programado: { nombre: 'Pendiente' },
    monto_esperado: '10', fecha_vencimiento: due, pagos: [] };
  function setup(initial: any) {
    let row = initial;
    const tx = { $queryRaw: jest.fn(), estados_pago_programado: {
      findUnique: async () => ({ id: 2 }), findMany: async () => [] },
      pagos_programados: { findUnique: async () => row, findUniqueOrThrow: async () => row,
        updateMany: jest.fn(async () => { row = { ...row, estados_pago_programado: { nombre: 'Cancelado' } }; return { count: 1 }; }) } };
    return { tx, service: new PagosProgramadosService({ $transaction: async (cb: any) => cb(tx) } as any) };
  }
  it.each(['2000-01-01', '2099-12-31'])('allows eligible due %s once', async date => {
    const { service, tx } = setup({ ...obligation, fecha_vencimiento: new Date(date) });
    await service.cancel('row', { motivo: 'Solicitud administrativa' }, admin);
    await expect(service.cancel('row', { motivo: 'Repetida' }, admin)).rejects.toMatchObject({ status: 409 });
    expect(tx.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
    expect(tx.pagos_programados.updateMany).toHaveBeenCalledTimes(1);
  });
  it.each([{ monto_esperado: '0' }, { fecha_vencimiento: null }, { monto_esperado: null },
    { pagos: [{ monto: '2', estados_pago: { nombre: 'Validado' } }] },
    { pagos: [{ monto: '10', estados_pago: { nombre: 'En revisión' } }] }])('blocks unresolved or ineligible rows %o', async fields => {
    const { service, tx } = setup({ ...obligation, ...fields });
    await expect(service.cancel('row', { motivo: 'Solicitud' }, admin)).rejects.toMatchObject({ status: 409 });
    expect(tx.pagos_programados.updateMany).not.toHaveBeenCalled();
  });
  it('rejects the second simultaneous cancellation after the row lock (simulated)', async () => {
    const { service, tx } = setup(obligation);
    let unlock!: () => void;
    const released = new Promise<void>(resolve => { unlock = resolve; });
    tx.$queryRaw.mockResolvedValueOnce([]).mockImplementationOnce(() => released);
    const first = service.cancel('row', { motivo: 'Primera' }, admin).finally(() => unlock());
    const second = service.cancel('row', { motivo: 'Segunda' }, admin);
    const results = await Promise.allSettled([first, second]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(tx.pagos_programados.updateMany).toHaveBeenCalledTimes(1);
  });
  it('requires a motive and an active administrator', async () => {
    const { service, tx } = setup(obligation);
    await expect(service.cancel('row', { motivo: ' ' }, admin)).rejects.toMatchObject({ status: 400 });
    await expect(service.cancel('row', { motivo: 'Solicitud' }, advisor)).rejects.toMatchObject({ status: 403 });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
