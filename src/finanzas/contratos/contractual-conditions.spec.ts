import { Prisma } from '../../generated/prisma/client';
import {
  contractualConditions,
  ContractualConditionsStore,
} from './contractual-conditions';
import {
  calcularResumenContratos,
  terminoContractual,
} from './contratos-resumen';
import { readFileSync } from 'node:fs';

const input = {
  fecha_contrato: new Date('2027-01-15'),
  monto_total_pactado: '12345.67',
  periodo_contrato: '12 meses',
  plazo_indefinido: false,
};
const row = (code = 'M10') => ({
  fecha_contrato: new Date('2027-01-15'),
  servicios: { codigo_folio: code },
  seguimiento_m10: code === 'M10' ? { periodo_contrato: '12 meses' } : null,
  seguimiento_m40:
    code === 'M40'
      ? {
          fecha_inicio: null,
          fecha_fin: new Date('2028-03-15'),
          cantidad_meses: 12,
        }
      : null,
});
describe('Persisted contractual conditions', () => {
  it.each(['M10', 'M40'])(
    '%s calculates and validates the explicit civil term',
    (code) => {
      const fields = contractualConditions(input, code);
      expect(fields.monto_total_pactado!.toFixed(2)).toBe('12345.67');
      expect(fields.fecha_termino_estimada).toEqual(new Date('2028-01-14'));
      expect(fields.plazo_indefinido).toBe(false);
      expect(
        contractualConditions(
          { ...input, fecha_termino_estimada: '2028-02-15' },
          code,
        ).fecha_termino_estimada,
      ).toEqual(new Date('2028-02-15'));
      expect(() =>
        contractualConditions(
          { ...input, fecha_termino_estimada: '2028-01-13' },
          code,
        ),
      ).toThrow('minimo');
    },
  );
  it.each(['APD', 'M40R'])(
    '%s rejects term data and preserves the independent price',
    (code) => {
      expect(
        contractualConditions(
          { fecha_contrato: input.fecha_contrato, monto_total_pactado: '0.00' },
          code,
        ),
      ).toMatchObject({ fecha_termino_estimada: null, plazo_indefinido: null });
      expect(() => contractualConditions(input, code)).toThrow('no aplica');
    },
  );
  it.each(['M10', 'M40'])(
    '%s indefinite is explicit, accepts a manual date and is not zero months',
    (code) => {
      const indefinite = {
        ...input,
        periodo_contrato: 'Indefinido',
        plazo_indefinido: true,
      };
      expect(contractualConditions(indefinite, code)).toMatchObject({
        fecha_termino_estimada: null,
        plazo_indefinido: true,
      });
      expect(
        contractualConditions(
          { ...indefinite, fecha_termino_estimada: '2027-06-01' },
          code,
        ).fecha_termino_estimada,
      ).toEqual(new Date('2027-06-01'));
      expect(() =>
        contractualConditions({ ...input, plazo_indefinido: true }, code),
      ).toThrow('contradictorios');
      expect(() =>
        contractualConditions({ ...input, periodo_contrato: '0 meses' }, code),
      ).toThrow('invalido');
    },
  );
  it.each([
    null,
    '',
    '-1',
    '0.001',
    '1e3',
    '10000000000000000.00',
    12.3,
  ])('rejects invalid supplied agreed price %s', (value) => {
    expect(() =>
      contractualConditions(
        { ...input, monto_total_pactado: value } as any,
        'M10',
      ),
    ).toThrow();
  });
  it('accepts the full exact Decimal range without floating point', () => {
    expect(
      contractualConditions(
        { ...input, monto_total_pactado: '9999999999999999.99' },
        'M10',
      ).monto_total_pactado!.toFixed(2),
    ).toBe('9999999999999999.99');
  });
  it('does not infer indefinite from omitted conditions and rejects invalid calendar dates', () => {
    expect(
      contractualConditions(
        { fecha_contrato: input.fecha_contrato, monto_total_pactado: '100.00' },
        'M40',
      ).plazo_indefinido,
    ).toBeNull();
    expect(() =>
      contractualConditions(
        { ...input, fecha_termino_estimada: '2028-02-30' },
        'M10',
      ),
    ).toThrow();
  });
  it('explicit term has priority, old dates require a verifiable period, and null is unknown', () => {
    expect(
      terminoContractual({
        ...row('M40'),
        fecha_termino_estimada: new Date('2028-02-01'),
        plazo_indefinido: false,
      }),
    ).toMatchObject({ tipo: 'definido', fecha: '2028-02-01' });
    expect(
      terminoContractual({
        ...row('M40'),
        seguimiento_m40: {
          fecha_inicio: null,
          fecha_fin: new Date('2028-02-01'),
          cantidad_meses: null,
        },
      }),
    ).toMatchObject({ tipo: 'incompleto' });
    expect(
      terminoContractual({
        ...row('M40'),
        plazo_indefinido: true,
        fecha_termino_estimada: new Date('2027-07-01'),
        seguimiento_m40: null,
      }),
    ).toMatchObject({ tipo: 'definido', fecha: '2027-07-01' });
  });
  it('sums only agreed prices exactly and reconciles partial and complete coverage', () => {
    const rows = [
      { ...row('APD'), monto_total_pactado: new Prisma.Decimal('100.10') },
      { ...row('M40R'), monto_total_pactado: new Prisma.Decimal('200.20') },
    ];
    expect(calcularResumenContratos(rows).valor_contratado).toMatchObject({
      total_calculado: '300.30',
      contratos_evaluables: 2,
      contratos_sin_importe_pactado: 0,
      completo: true,
    });
    expect(
      calcularResumenContratos([...rows, row()]).valor_contratado,
    ).toMatchObject({
      total_calculado: '300.30',
      contratos_evaluables: 2,
      contratos_sin_importe_pactado: 1,
      completo: false,
    });
    expect(
      calcularResumenContratos([{ ...row(), monto_total_pactado: '-1.00' }])
        .valor_contratado.completo,
    ).toBe(false);
  });
  it('prepared migration contains exactly three additive nullable columns and no backfill', () => {
    const sql = readFileSync(
      'prisma/migrations/20261207170000_condiciones_contractuales/migration.sql',
      'utf8',
    ).replace(/--.*$/gm, '');
    expect(sql.match(/ADD COLUMN/g)).toHaveLength(3);
    expect(sql).not.toMatch(
      /\b(DROP|INSERT|DELETE|UPDATE|DEFAULT|NOT NULL)\b/i,
    );
    expect(sql).toContain('NUMERIC(18,2)');
    expect(sql).toContain('>= 0');
  });
  it('missing schema keeps historical reads usable and prevents writes', async () => {
    const db = {
      $queryRaw: jest.fn(async () => [{ ready: false }]),
      $executeRaw: jest.fn(),
    };
    const store = new ContractualConditionsStore(db as any);
    await expect(
      store.attach([{ id: 'legacy', folio: 'OLD' }]),
    ).resolves.toEqual([
      {
        id: 'legacy',
        folio: 'OLD',
        monto_total_pactado: null,
        fecha_termino_estimada: null,
        plazo_indefinido: null,
      },
    ]);
    await expect(store.requireReady()).rejects.toMatchObject({ status: 503 });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
  it('installed schema reads conditions in a batch and checks persistence success', async () => {
    const fields = contractualConditions(input, 'M10');
    const db = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ ready: true }])
        .mockResolvedValueOnce([{ id: 'one', ...fields }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const store = new ContractualConditionsStore(db as any);
    const result = await store.attach([{ id: 'one' }, { id: 'two' }]);
    expect(result[0].monto_total_pactado!.toFixed(2)).toBe('12345.67');
    expect(result[1].monto_total_pactado).toBeNull();
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
    await store.persist(db as any, 'one', fields);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    db.$executeRaw.mockResolvedValueOnce(0);
    await expect(store.persist(db as any, 'one', fields)).rejects.toMatchObject(
      { status: 503 },
    );
  });
});
