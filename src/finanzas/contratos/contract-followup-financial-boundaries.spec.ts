import { ClasificacionTopeApd, Prisma } from '../../generated/prisma/client';
import { PagosProgramadosService } from '../pagos-programados/pagos-programados.service';

// Regression of the existing financial operations reused by followup.
// All persistence below is a mock; this suite never connects to PostgreSQL.
describe('Followup preserves existing APD collection boundaries', () => {
  let tx: any, service: PagosProgramadosService;
  const actor = {
    id: '20000000-0000-4000-8000-000000000001',
    activo: true,
    roles: { nombre: 'administrador financiero' },
  };
  const base = {
    contrato_id: '10000000-0000-4000-8000-000000000001',
    numero_pago: 1,
    tipo_cobro_id: 20,
    monto_esperado: '100.00',
    fecha_esperada: new Date('2027-01-15'),
    fecha_vencimiento: new Date('2027-01-20'),
  };
  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn(async () => []),
      contratos: {
        findUnique: jest.fn(async () => ({
          id: base.contrato_id,
          asesor_id: actor.id,
          estados_contratos: { nombre: 'Activo' },
          servicios: { codigo_folio: 'APD' },
        })),
      },
      tipos_cobro: {
        findUnique: jest.fn(async () => ({
          id: 20,
          activo: true,
          nombre: 'Principal APD',
        })),
      },
      pagos_programados: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }: any) => ({
          id: 'obligation',
          ...data,
          pagos: [],
          estados_pago_programado: null,
        })),
      },
      seguimiento_apd: {
        update: jest.fn(() => {
          throw Error('No synchronization');
        }),
      },
      estados_pago_programado: {
        findMany: jest.fn(async () => [
          { id: 1, nombre: 'Pendiente' },
          { id: 2, nombre: 'Cubierto' },
          { id: 3, nombre: 'Vencido' },
          { id: 4, nombre: 'Cancelado' },
        ]),
      },
    };
    service = new PagosProgramadosService({
      $transaction: async (fn: any) => fn(tx),
    } as any);
  });
  it.each([ClasificacionTopeApd.TOPADO, ClasificacionTopeApd.NO_TOPADO])(
    'preserves %s and beneficiary amount on its own obligation',
    async (classification) => {
      const result = await service.create(
        {
          ...base,
          clasificacion_tope_apd: classification,
          monto_recibido_beneficiario_apd: '2500.00',
        },
        actor,
      );
      expect(result.clasificacion_tope_apd).toBe(classification);
      expect(result.monto_recibido_beneficiario_apd?.toFixed(2)).toBe(
        '2500.00',
      );
      expect(result.monto_esperado?.toFixed(2)).toBe('100.00');
      expect(result.monto_abonado_validado).toBe('0.00');
      expect(result.saldo_pendiente_confirmado).toBe('100.00');
      expect(tx.seguimiento_apd.update).not.toHaveBeenCalled();
    },
  );
  it('keeps penalty reason mandatory without generating one from followup estimates', async () => {
    tx.tipos_cobro.findUnique.mockResolvedValue({
      id: 20,
      activo: true,
      nombre: 'Penalización',
    });
    await expect(service.create(base, actor)).rejects.toMatchObject({
      status: 400,
    });
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
    await service.create(
      { ...base, motivo_penalizacion: 'Motivo explícito de prueba' },
      actor,
    );
    expect(
      tx.pagos_programados.create.mock.calls[0][0].data.motivo_penalizacion,
    ).toBe('Motivo explícito de prueba');
    expect(tx.seguimiento_apd.update).not.toHaveBeenCalled();
  });
});
