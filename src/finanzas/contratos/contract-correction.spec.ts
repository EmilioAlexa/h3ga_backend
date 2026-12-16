import { Prisma } from '../../generated/prisma/client';
import { ContractCorrection } from './contract-correction';
import { planCorrection } from './contract-correction-plan';
const id = '10000000-0000-4000-8000-000000000001',
  actor = '20000000-0000-4000-8000-000000000001',
  key = '30000000-0000-4000-8000-000000000001';
const user = (role = 'administrador') => ({
  id: actor,
  activo: true,
  roles: { nombre: role },
});
const base = {
  fecha_contrato: '2027-01-15',
  fecha_termino_estimada: '2028-01-14',
  plazo_indefinido: false,
  periodo_contrato: '12 meses',
  monto_mensual: '100.00',
  salario_diario: null,
  tipo_venta_id: null,
};
const dto = (fields: any) => ({
  version: 'a'.repeat(64),
  solicitud_id: key,
  motivo: 'Corrección de captura',
  ...fields,
});
describe('Correction calendar and whitelist', () => {
  it.each([
    ['2028-01-31', '1 mes', '2028-02-28'],
    ['2027-01-31', '1 mes', '2027-02-27'],
    ['2028-02-29', '12 meses', '2029-02-27'],
  ])('keeps calendar arithmetic %s %s', (start, period, end) => {
    const result = planCorrection(
      base,
      dto({ fecha_contrato: start, periodo_contrato: period }),
      'M10',
    );
    expect(result.next.fecha_termino_estimada).toBe(end);
  });
  it('retains a valid manual extension and recalculates an automatic date', () => {
    expect(
      planCorrection(
        { ...base, fecha_termino_estimada: '2028-03-01' },
        dto({ fecha_contrato: '2027-01-20' }),
        'M10',
      ).next.fecha_termino_estimada,
    ).toBe('2028-03-01');
    expect(
      planCorrection(base, dto({ fecha_contrato: '2027-01-20' }), 'M10').next
        .fecha_termino_estimada,
    ).toBe('2028-01-19');
  });
  it('rejects manual dates below the minimum', () => {
    expect(() =>
      planCorrection(
        base,
        dto({ fecha_termino_estimada: '2028-01-13' }),
        'M10',
      ),
    ).toThrow('Fecha estimada');
  });
  it('supports indefinite and preserves untouched historical fields', () => {
    const indefinite = planCorrection(
      base,
      dto({ periodo_contrato: 'Indefinido' }),
      'M40',
    );
    expect(indefinite.next.plazo_indefinido).toBe(true);
    expect(indefinite.next.fecha_termino_estimada).toBeNull();
    const money = planCorrection(
      { ...base, fecha_termino_estimada: null, plazo_indefinido: null },
      dto({ monto_mensual: '200.00' }),
      'M10',
    );
    expect(money.changes).toEqual({
      monto_mensual: { anterior: '100.00', nuevo: '200.00' },
    });
  });
  it.each(['APD', 'M40R'])(
    'does not add term or monthly fields to %s',
    (code) => {
      expect(() =>
        planCorrection(base, dto({ monto_mensual: '2.00' }), code),
      ).toThrow('incompatible');
      expect(() =>
        planCorrection(
          base,
          dto({ fecha_termino_estimada: '2028-01-20' }),
          code,
        ),
      ).toThrow('incompatible');
    },
  );
  it('rejects null, salary in M10 and no-op writes', () => {
    expect(() =>
      planCorrection(base, dto({ monto_mensual: null }), 'M10'),
    ).toThrow('nulo');
    expect(() =>
      planCorrection(base, dto({ salario_diario: '200.00' }), 'M10'),
    ).toThrow('incompatible');
    expect(() =>
      planCorrection(base, dto({ monto_mensual: '100.0' }), 'M10'),
    ).toThrow('No hay');
  });
});

describe('Indefinite manual end preservation', () => {
  it('keeps an approved manual end or rejects a start beyond it', () => {
    const current = {
      ...base,
      periodo_contrato: 'Indefinido',
      plazo_indefinido: true,
      fecha_termino_estimada: '2028-04-01',
    };
    expect(
      planCorrection(current, dto({ fecha_contrato: '2027-02-01' }), 'M10').next
        .fecha_termino_estimada,
    ).toBe('2028-04-01');
    expect(() =>
      planCorrection(current, dto({ fecha_contrato: '2029-01-01' }), 'M10'),
    ).toThrow('Fecha estimada');
  });
});

describe('Contract correction with in-memory transactions', () => {
  let contract: any,
    fields: any,
    db: any,
    tx: any,
    service: ContractCorrection,
    history: any[],
    ready: boolean,
    counts: Record<string, number>,
    refs: any[],
    failAudit: boolean;
  const tables = [
    'pagos',
    'pagos_programados',
    'documentos_contrato',
    'contrato_dispersion_detalle',
    'historial_configuracion_dispersion',
    'servicios_complementarios_tramite',
  ];
  beforeEach(() => {
    contract = {
      id,
      fecha_contrato: new Date('2027-01-15'),
      estado_contrato_id: 701,
      estados_contratos: { nombre: 'Activo' },
      servicios: { codigo_folio: 'M10' },
      seguimiento_m10: {
        id: 'followup',
        contrato_id: id,
        monto_mensual: new Prisma.Decimal('100.00'),
        periodo_contrato: '12 meses',
      },
      seguimiento_apd: null,
      seguimiento_m40: null,
      seguimiento_m40_retroactiva: null,
    };
    fields = {
      id,
      monto_total_pactado: null,
      fecha_termino_estimada: new Date('2028-01-14'),
      plazo_indefinido: false,
    };
    history = [];
    ready = true;
    counts = {};
    failAudit = false;
    refs = tables.map((table_name) => ({
      table_name,
      schema_name: 'public',
      column_name: 'contrato_id',
      columns: 1,
      target: 'id',
    }));
    const query = jest.fn(async (input: any) => {
      const q = Array.isArray(input)
        ? { sql: input.join('?'), values: [] }
        : input;
      if (q.sql.includes('AS disponible')) return [{ disponible: ready }];
      if (q.sql.includes('AS ready')) return [{ ready: true }];
      if (q.sql.includes('pg_constraint c JOIN pg_class')) return refs;
      if (q.sql.trimStart().startsWith('SELECT COUNT(*)')) {
        const table = tables.find((t) => q.sql.includes('"' + t + '"'));
        return [{ total: counts[table!] ?? 0 }];
      }
      if (q.sql.includes('SELECT huella_solicitud'))
        return history.filter((h) => h.key === q.values[1]);
      if (q.sql.includes('SELECT id,monto_total_pactado')) return [fields];
      return [];
    });
    tx = {
      $queryRaw: query,
      $executeRaw: jest.fn(async (q: any) => {
        if (
          q.sql.includes('INSERT INTO public.historial_correcciones_contrato')
        ) {
          if (failAudit) throw Error('audit failed');
          history.push({
            key: q.values[2],
            cambiado_por: q.values[1],
            huella_solicitud: q.values[4],
            cambios: JSON.parse(q.values[6]),
          });
        } else if (q.sql.includes('UPDATE public.contratos')) {
          const names = [
            ...q.sql.matchAll(
              /(fecha_contrato|fecha_termino_estimada|plazo_indefinido)=/g,
            ),
          ].map((m) => m[1]);
          names.forEach((name, i) => {
            if (name === 'fecha_contrato') contract[name] = q.values[i];
            else fields[name] = q.values[i];
          });
        }
        return 1;
      }),
      contratos: { findUnique: jest.fn(async () => contract) },
      tipos_venta: {
        findMany: jest.fn(async () => [{ id: 50, nombre: 'Marketing' }]),
        findUnique: jest.fn(async () => ({
          id: 50,
          nombre: 'Marketing',
          activo: true,
        })),
      },
    };
    for (const table of [
      'seguimiento_m10',
      'seguimiento_m40',
      'seguimiento_m40_retroactiva',
      'seguimiento_apd',
    ]) {
      tx[table] = {
        update: jest.fn(async ({ data }: any) => {
          for (const [k, v] of Object.entries(data))
            contract[table][k] = ['monto_mensual', 'salario_diario'].includes(k)
              ? new Prisma.Decimal(v as string)
              : v;
        }),
        create: jest.fn(async ({ data }: any) => {
          contract[table] = { id: 'new-followup', ...data };
        }),
      };
    }
    let queue = Promise.resolve();
    db = {
      ...tx,
      $transaction: jest.fn(async (fn: any) => {
        const prev = queue;
        let release!: () => void;
        queue = new Promise<void>((r) => {
          release = r;
        });
        await prev;
        const old = { ...contract };
        for (const k of [
          'seguimiento_m10',
          'seguimiento_m40',
          'seguimiento_m40_retroactiva',
          'seguimiento_apd',
        ])
          old[k] = contract[k] ? { ...contract[k] } : null;
        const oldFields = { ...fields },
          oldHistory = [...history];
        try {
          return await fn(tx);
        } catch (e) {
          contract = old;
          fields = oldFields;
          history = oldHistory;
          throw e;
        } finally {
          release();
        }
      }),
    };
    service = new ContractCorrection(db);
  });
  async function request(values: any) {
    const options = await service.options(id, user());
    return dto({ version: options.version, ...values });
  }
  it.each(['administrador', 'administrador financiero'])(
    '%s corrects initial M10 with its existing followup in place',
    async (role) => {
      const req = await request({ monto_mensual: '200.00' });
      await service.correct(id, req, user(role));
      expect(contract.seguimiento_m10.id).toBe('followup');
      expect(contract.seguimiento_m10.monto_mensual.toFixed(2)).toBe('200.00');
      expect(tx.seguimiento_m10.create).not.toHaveBeenCalled();
      expect(history[0].cambios).toEqual({
        monto_mensual: { anterior: '100.00', nuevo: '200.00' },
      });
    },
  );
  it.each(['M40', 'M40R', 'APD'])(
    'corrects only the approved initial fields of %s',
    async (code) => {
      contract.seguimiento_m10 = null;
      contract.servicios.codigo_folio = code;
      const table =
        code === 'APD'
          ? 'seguimiento_apd'
          : code === 'M40'
            ? 'seguimiento_m40'
            : 'seguimiento_m40_retroactiva';
      contract[table] = {
        id: 'followup',
        contrato_id: id,
        ...(code === 'APD'
          ? { tipo_venta_id: 40 }
          : { salario_diario: new Prisma.Decimal('100.00') }),
      };
      await service.correct(
        id,
        await request(
          code === 'APD' ? { tipo_venta_id: 50 } : { salario_diario: '200.00' },
        ),
        user(),
      );
      expect(history).toHaveLength(1);
      expect(contract[table].id).toBe('followup');
      expect(tx[table].create).not.toHaveBeenCalled();
    },
  );
  it('corrects M40 months and dates without touching independent followup dates', async () => {
    contract.servicios.codigo_folio = 'M40';
    contract.seguimiento_m10 = null;
    contract.seguimiento_m40 = {
      id: 'followup',
      contrato_id: id,
      cantidad_meses: 12,
      fecha_inicio: null,
      fecha_fin: null,
    };
    await service.correct(
      id,
      await request({
        periodo_contrato: '24 meses',
        fecha_contrato: '2027-02-01',
      }),
      user(),
    );
    expect(contract.seguimiento_m40.cantidad_meses).toBe(24);
    expect(fields.fecha_termino_estimada.toISOString().slice(0, 10)).toBe(
      '2029-01-31',
    );
    expect(contract.seguimiento_m40.fecha_inicio).toBeNull();
    expect(contract.seguimiento_m40.fecha_fin).toBeNull();
  });
  it.each(tables)('blocks the real reference %s', async (table) => {
    counts[table] = 1;
    const options = await service.options(id, user());
    expect(options.disponible).toBe(false);
    await expect(
      service.correct(
        id,
        dto({ version: options.version, monto_mensual: '200.00' }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(history).toHaveLength(0);
  });
  it.each(['Pendiente de revisión financiera', 'Validado', 'Rechazado'])(
    'any registered payment blocks correction: %s',
    async (_state) => {
      counts.pagos = 1;
      await expect(
        service.correct(id, await request({ monto_mensual: '200.00' }), user()),
      ).rejects.toMatchObject({ status: 409 });
    },
  );
  it('blocks later followup activity and unknown references', async () => {
    contract.seguimiento_m10.fecha_tramite_pago = new Date();
    expect((await service.options(id, user())).disponible).toBe(false);
    contract.seguimiento_m10.fecha_tramite_pago = null;
    refs = [{ ...refs[0], columns: 2 }];
    expect((await service.options(id, user())).disponible).toBe(false);
  });
  it('does not hide persisted values when migration is missing', async () => {
    ready = false;
    const options = await service.options(id, user());
    expect(options.valores.monto_mensual).toBe('100.00');
    expect(options.campos_editables).toEqual([]);
    await expect(
      service.correct(
        id,
        dto({ version: options.version, monto_mensual: '200.00' }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('denies advisor and injected protected fields', async () => {
    await expect(
      service.correct(id, dto({ monto_mensual: '200.00' }), user('asesor')),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.correct(id, dto({ folio: 'OTHER' }) as any, user()),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('serializes two admins and rejects a stale version', async () => {
    const first = await request({ monto_mensual: '200.00' });
    const second = {
      ...first,
      monto_mensual: '300.00',
      solicitud_id: '30000000-0000-4000-8000-000000000002',
    };
    const results = await Promise.allSettled([
      service.correct(id, first, user()),
      service.correct(id, second, user('administrador financiero')),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(history).toHaveLength(1);
  });
  it('retries idempotently and rolls back when audit fails', async () => {
    const req = await request({ monto_mensual: '200.00' });
    await service.correct(id, req, user());
    await service.correct(id, req, user());
    expect(history).toHaveLength(1);
    failAudit = true;
    await expect(
      service.correct(
        id,
        await request({
          monto_mensual: '300.00',
          solicitud_id: '30000000-0000-4000-8000-000000000002',
        }),
        user(),
      ),
    ).rejects.toThrow('audit failed');
    expect(contract.seguimiento_m10.monto_mensual.toFixed(2)).toBe('200.00');
    expect(history).toHaveLength(1);
  });
});
