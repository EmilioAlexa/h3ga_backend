import { ContractApdModalities } from './contract-apd-modalities';
import { UpdateSeguimientoContratoDto } from './dto/update-seguimiento-contrato.dto';
import { Prisma } from '../../generated/prisma/client';
import { ContractFollowup, followupTables } from './contract-followup';
import { ContractProviders } from './contract-providers';
import { canonicalHash } from './contract-correction-plan';
const id = '10000000-0000-4000-8000-000000000001',
  actor = '20000000-0000-4000-8000-000000000001',
  requestId = '30000000-0000-4000-8000-000000000001';
const user = (role = 'administrador') => ({
  id: actor,
  activo: true,
  roles: { nombre: role },
});
const clone = (v: any): any =>
  v instanceof Date
    ? new Date(v)
    : Prisma.Decimal.isDecimal(v)
      ? new Prisma.Decimal(v)
      : Array.isArray(v)
        ? v.map(clone)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]))
          : v;

describe('Modality followup with in-memory transactions, not PostgreSQL writes', () => {
  let row: any,
    conditions: any,
    db: any,
    tx: any,
    service: ContractFollowup,
    providers: any[],
    modalities: any[],
    obligations: any[],
    history: any[],
    ready: boolean,
    failAudit: boolean;
  beforeEach(() => {
    ready = true;
    failAudit = false;
    providers = [];
    modalities = [];
    obligations = [];
    history = [];
    conditions = {
      id,
      monto_total_pactado: null,
      fecha_termino_estimada: new Date('2028-01-14'),
      plazo_indefinido: false,
    };
    row = {
      id,
      folio: 'CONTRATO-PRUEBA',
      asesor_id: actor,
      fecha_contrato: new Date('2027-01-15'),
      estado_contrato_id: 108,
      servicios: { codigo_folio: 'APD' },
      seguimiento_apd: {
        id: 'followup',
        contrato_id: id,
        tipo_venta_id: 12,
        tipos_venta: { id: 12, nombre: 'Marketing' },
        proveedor_id: null,
      },
      seguimiento_m10: null,
      seguimiento_m40: null,
      seguimiento_m40_retroactiva: null,
    };
    const query = jest.fn(async (input: any) => {
      const q = Array.isArray(input)
        ? { sql: input.join('?'), values: [] }
        : input;
      if (q.sql.includes('pg_advisory_xact_lock'))
        throw Error('Cannot deserialize a void result through queryRaw');
      if (q.sql.includes('SELECT m.id FROM public.modalidades_apd'))
        return modalities
          .filter(
            (m) =>
              row.seguimiento_apd?.modalidad_apd_id === m.id ||
              history.some((h) => {
                const change = h.cambios['seguimiento_apd.modalidad_apd_id'];
                return (
                  change && (change.anterior === m.id || change.nuevo === m.id)
                );
              }),
          )
          .map((m) => ({ id: m.id }));
      if (q.sql.includes('AS disponible')) return [{ disponible: ready }];
      if (q.sql.includes('AS ready')) return [{ ready: true }];
      if (q.sql.includes('SELECT id,monto_total_pactado')) return [conditions];
      if (q.sql.includes('SELECT huella_solicitud'))
        return history.filter((h) => h.key === q.values[1]);
      return [];
    });
    tx = {
      $queryRaw: query,
      $executeRaw: jest.fn(async (q: any) => {
        if (q.sql.includes('pg_advisory_xact_lock')) return 1;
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
        } else throw Error('Unexpected SQL write');
        return 1;
      }),
      contratos: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (
            where.id !== id ||
            (where.asesor_id && where.asesor_id !== row.asesor_id)
          )
            return null;
          if (row.seguimiento_apd)
            row.seguimiento_apd.proveedores =
              providers.find(
                (p) => p.id === row.seguimiento_apd.proveedor_id,
              ) ?? null;
          if (row.seguimiento_apd)
            row.seguimiento_apd.modalidades_apd =
              modalities.find(
                (m) => m.id === row.seguimiento_apd.modalidad_apd_id,
              ) ?? null;
          return row;
        }),
      },
      modalidades_apd: {
        findMany: jest.fn(async ({ where }: any) =>
          modalities.filter((m) => !where || m.activo === where.activo),
        ),
        findUnique: jest.fn(
          async ({ where }: any) =>
            modalities.find((m) => m.id === where.id) ?? null,
        ),
        findFirst: jest.fn(
          async ({ where }: any) =>
            modalities.find(
              (m) =>
                m.nombre.toLowerCase() === where.nombre.equals.toLowerCase() &&
                m.id !== where.id?.not,
            ) ?? null,
        ),
        create: jest.fn(async ({ data }: any) => {
          const m = { id: modalities.length + 1, ...data };
          modalities.push(m);
          return m;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const m = modalities.find((m) => m.id === where.id);
          Object.assign(m, data);
          return m;
        }),
      },
      proveedores: {
        findMany: jest.fn(async ({ where }: any) =>
          providers.filter((p) => !where || p.activo === where.activo),
        ),
        findUnique: jest.fn(
          async ({ where }: any) =>
            providers.find((p) => p.id === where.id) ?? null,
        ),
        findFirst: jest.fn(
          async ({ where }: any) =>
            providers.find(
              (p) =>
                p.nombre.toLowerCase() === where.nombre.equals.toLowerCase() &&
                p.id !== where.id?.not,
            ) ?? null,
        ),
        create: jest.fn(async ({ data }: any) => {
          const p = { id: providers.length + 1, ...data };
          providers.push(p);
          return p;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const p = providers.find((p) => p.id === where.id);
          Object.assign(p, data);
          return p;
        }),
      },
      pagos: {
        update: jest.fn(() => {
          throw Error('No payment writes');
        }),
      },
      pagos_programados: {
        findMany: jest.fn(async ({ where }: any) =>
          obligations.filter((o) => o.contrato_id === where.contrato_id),
        ),
        create: jest.fn(() => {
          throw Error('No obligations');
        }),
      },
    };
    for (const table of Object.values(followupTables)) {
      tx[table] = {
        update: jest.fn(async ({ data }: any) => {
          Object.assign(row[table], data);
          return row[table];
        }),
        create: jest.fn(async ({ data }: any) => {
          row[table] = { id: 'new-followup', ...data };
          return row[table];
        }),
      };
    }
    let queue = Promise.resolve();
    db = {
      ...tx,
      $transaction: jest.fn(async (fn: any) => {
        const prev = queue;
        let release!: () => void;
        queue = new Promise<void>((r) => (release = r));
        await prev;
        const old = clone(row),
          oldModalities = clone(modalities),
          oldObligations = clone(obligations),
          oldProviders = clone(providers),
          oldHistory = clone(history);
        try {
          return await fn(tx);
        } catch (e) {
          row = old;
          modalities = oldModalities;
          obligations = oldObligations;
          providers = oldProviders;
          history = oldHistory;
          throw e;
        } finally {
          release();
        }
      }),
    };
    service = new ContractFollowup(db);
  });
  const modality = (code: string) => {
    row.servicios.codigo_folio = code;
    for (const table of Object.values(followupTables)) row[table] = null;
    row[followupTables[code]] = { id: 'followup', contrato_id: id };
    if (code === 'M10')
      Object.assign(row.seguimiento_m10, {
        monto_mensual: '100.00',
        periodo_contrato: '12 meses',
      });
    if (code === 'M40')
      Object.assign(row.seguimiento_m40, {
        salario_diario: '250.00',
        monto_mensual: '100.00',
        cantidad_meses: 12,
        fecha_inicio: null,
        fecha_fin: null,
      });
    if (code === 'M40R')
      row.seguimiento_m40_retroactiva.salario_diario = '250.00';
  };
  async function request(fields: any) {
    return {
      version: (await service.get(id, user())).version,
      solicitud_id: requestId,
      motivo: 'Captura de avance',
      ...fields,
    };
  }
  afterEach(() => {
    expect(tx.pagos.update).not.toHaveBeenCalled();
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
  });
  it.each(['administrador', 'administrador financiero'])(
    '%s captures optional APD data without creating a financial movement',
    async (role) => {
      const result = await service.update(
        id,
        await request({
          fecha_alta: '2027-02-01',
          porcentaje_cobro: '0',
          monto_cobro_esperado: '0',
        }),
        user(role),
      );
      expect(result.valores.fecha_alta).toBe('2027-02-01');
      expect(result.valores.porcentaje_cobro).toBe('0.00');
      expect(result.valores.monto_cobro_esperado).toBe('0.00');
      expect(result.valores.proveedor_id).toBeNull();
      expect(row.seguimiento_apd.tipo_venta_id).toBe(12);
      expect(history[0].cambios).toEqual({
        'seguimiento_apd.fecha_alta': { anterior: null, nuevo: '2027-02-01' },
        'seguimiento_apd.porcentaje_cobro': { anterior: null, nuevo: '0.00' },
        'seguimiento_apd.monto_cobro_esperado': {
          anterior: null,
          nuevo: '0.00',
        },
      });
    },
  );
  it('does not create a missing followup on GET and audits its first explicit capture', async () => {
    row.seguimiento_apd = null;
    expect((await service.get(id, user())).registrado).toBe(false);
    expect(tx.seguimiento_apd.create).not.toHaveBeenCalled();
    await service.update(
      id,
      await request({ observaciones: 'Avance operativo' }),
      user(),
    );
    expect(tx.seguimiento_apd.create).toHaveBeenCalledTimes(1);
    expect(history).toHaveLength(1);
  });
  it('keeps null distinct from omitted fields and zero', async () => {
    row.seguimiento_apd.monto_cobro_esperado = '100.00';
    row.seguimiento_apd.porcentaje_cobro = '20.00';
    await service.update(
      id,
      await request({ monto_cobro_esperado: null }),
      user(),
    );
    expect(row.seguimiento_apd.monto_cobro_esperado).toBeNull();
    expect(row.seguimiento_apd.porcentaje_cobro).toBe('20.00');
  });
  it('ignores materialized undefined DTO properties while preserving explicit null and zero', async () => {
    providers = [
      { id: 10, nombre: 'Proveedor activo', descripcion: null, activo: true },
    ];
    row.seguimiento_apd.monto_cobro_esperado = '100.00';
    const body = Object.assign(
      new UpdateSeguimientoContratoDto(),
      await request({
        proveedor_id: 10,
        porcentaje_cobro: '0',
        monto_cobro_esperado: null,
      }),
      {
        fecha_inicio: undefined,
        fecha_fin: undefined,
        meses_retroactivos: undefined,
        monto_confirmado: undefined,
        monto_pago_inscripcion: undefined,
      },
    );
    expect(Object.hasOwn(body, 'meses_retroactivos')).toBe(true);
    const result = await service.update(id, body, user());
    expect(result.valores.proveedor_id).toBe(10);
    expect(result.valores.porcentaje_cobro).toBe('0.00');
    expect(result.valores.monto_cobro_esperado).toBeNull();
    expect(Object.keys(history[0].cambios).sort()).toEqual([
      'seguimiento_apd.monto_cobro_esperado',
      'seguimiento_apd.porcentaje_cobro',
      'seguimiento_apd.proveedor_id',
    ]);
  });

  it('selects active providers and displays a deactivated historical assignment', async () => {
    providers = [
      { id: 10, nombre: 'Proveedor activo', descripcion: null, activo: true },
      {
        id: 20,
        nombre: 'Proveedor anterior',
        descripcion: null,
        activo: false,
      },
    ];
    row.seguimiento_apd.proveedor_id = 20;
    const read = await service.get(id, user());
    expect(read.proveedor_actual?.id).toBe(20);
    expect(read.proveedores.map((p) => p.id)).toEqual([10, 20]);
    await service.update(id, await request({ proveedor_id: 10 }), user());
    expect(row.seguimiento_apd.proveedor_id).toBe(10);
  });
  it('rejects inactive and absent new providers but permits explicit removal', async () => {
    providers = [{ id: 20, nombre: 'Proveedor anterior', activo: false }];
    for (const provider of [20, 99])
      await expect(
        service.update(id, await request({ proveedor_id: provider }), user()),
      ).rejects.toMatchObject({ status: 400 });
    row.seguimiento_apd.proveedor_id = 20;
    await service.update(id, await request({ proveedor_id: null }), user());
    expect(row.seguimiento_apd.proveedor_id).toBeNull();
  });
  it.each([
    'monto_recurso_cliente',
    'servicio_id',
    'tipo_venta_id',
    'salario_diario',
    'contrato_id',
    'estado_contrato_id',
  ])('rejects protected/undefined concept %s', async (key) => {
    await expect(
      service.update(id, await request({ [key]: 2 }), user()),
    ).rejects.toMatchObject({ status: 400 });
    expect(history).toHaveLength(0);
  });
  it.each(['-1.00', '101.00'])('rejects percentage %s', async (value) => {
    await expect(
      service.update(id, await request({ porcentaje_cobro: value }), user()),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('does not fill APD dates or impose old percentage policies', async () => {
    const read = await service.get(id, user());
    expect(read.valores.fecha_reflejo_recursos).toBeNull();
    expect(read.valores.porcentaje_cobro).toBeNull();
    expect(read.campos_editables).toContain('modalidad_apd_id');
    expect(read.valores.modalidad_apd_id).toBeNull();
  });
  it('M10 completes operational dates while contractual monthly values stay intact', async () => {
    modality('M10');
    row.seguimiento_m10.monto_pago_inscripcion = '500.00';
    await service.update(
      id,
      await request({ fecha_inicio_tramite: '2027-02-01' }),
      user(),
    );
    expect(row.seguimiento_m10.monto_mensual).toBe('100.00');
    expect(row.seguimiento_m10.periodo_contrato).toBe('12 meses');
    expect(row.seguimiento_m10.monto_pago_inscripcion).toBe('500.00');
  });
  it('M10 inscription is optional agreed amount and never an automatic payment or obligation', async () => {
    modality('M10');
    expect(
      (await service.get(id, user())).valores.monto_pago_inscripcion,
    ).toBeNull();
    await service.update(
      id,
      await request({ monto_pago_inscripcion: '1250.50' }),
      user(),
    );
    expect(row.seguimiento_m10.monto_pago_inscripcion).toBe('1250.50');
    expect(row.seguimiento_m10.fecha_tramite_pago).toBeUndefined();
    expect(
      history[0].cambios['seguimiento_m10.monto_pago_inscripcion'],
    ).toEqual({ anterior: null, nuevo: '1250.50' });
    expect(tx.pagos_programados.create).not.toHaveBeenCalled();
  });

  it('M40 does not backfill a historical start on consultation or notes update', async () => {
    modality('M40');
    const read = await service.get(id, user());
    expect(read.valores.fecha_inicio).toBeNull();
    expect(read.condiciones.fecha_contrato).toBe('2027-01-15');
    await service.update(
      id,
      await request({ observaciones: 'Sin modificar fechas' }),
      user(),
    );
    expect(row.seguimiento_m40.fecha_inicio).toBeNull();
    expect(conditions.fecha_termino_estimada.toISOString().slice(0, 10)).toBe(
      '2028-01-14',
    );
  });
  it('M40 accepts consistent dates and rejects contradiction with the persisted term', async () => {
    modality('M40');
    await service.update(
      id,
      await request({ fecha_inicio: '2027-01-15', fecha_fin: '2028-01-14' }),
      user(),
    );
    expect(row.seguimiento_m40.fecha_fin).toBeInstanceOf(Date);
    await expect(
      service.update(
        id,
        await request({
          fecha_inicio: '2028-01-15',
          solicitud_id: '30000000-0000-4000-8000-000000000002',
        }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(row.seguimiento_m40.fecha_inicio.toISOString().slice(0, 10)).toBe(
      '2027-01-15',
    );
  });
  it('M40 indefinite term is preserved without inventing an end', async () => {
    modality('M40');
    conditions.plazo_indefinido = true;
    conditions.fecha_termino_estimada = null;
    row.seguimiento_m40.cantidad_meses = null;
    await service.update(
      id,
      await request({ fecha_inicio: '2027-03-01' }),
      user(),
    );
    expect(row.seguimiento_m40.fecha_fin).toBeNull();
    expect(conditions.plazo_indefinido).toBe(true);
  });
  it('M40R separates estimated and confirmed values, without a contractual term', async () => {
    modality('M40R');
    conditions.fecha_termino_estimada = null;
    conditions.plazo_indefinido = null;
    let result = await service.update(
      id,
      await request({
        monto_estimado: '1000.50',
        meses_retroactivos: 12,
        fecha_inicio_retroactivo: '2026-01-01',
        fecha_fin_retroactivo: '2026-12-31',
      }),
      user(),
    );
    expect(result.valores.monto_estimado).toBe('1000.50');
    expect(result.valores.monto_confirmado).toBeNull();
    expect(result.condiciones.fecha_termino_estimada).toBeNull();
    result = await service.update(
      id,
      await request({
        monto_confirmado: '950.25',
        solicitud_id: '30000000-0000-4000-8000-000000000002',
      }),
      user(),
    );
    expect(result.valores.monto_estimado).toBe('1000.50');
    expect(result.valores.monto_confirmado).toBe('950.25');
  });
  it('M40R rejects an inverted retroactive period without automatic month calculation', async () => {
    modality('M40R');
    await expect(
      service.update(
        id,
        await request({
          fecha_inicio_retroactivo: '2027-03-01',
          fecha_fin_retroactivo: '2027-01-01',
        }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(row.seguimiento_m40_retroactiva.meses_retroactivos).toBeUndefined();
  });
  it.each(['asesor', 'auxiliar'])(
    'denies %s writes without widening permissions',
    async (role) => {
      await expect(
        service.update(
          id,
          await request({ observaciones: 'No permitido' }),
          user(role),
        ),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
  it('advisor reads only their own contract and receives no editable fields', async () => {
    expect((await service.get(id, user('asesor'))).campos_editables).toEqual(
      [],
    );
    row.asesor_id = 'other-advisor';
    await expect(service.get(id, user('asesor'))).rejects.toMatchObject({
      status: 404,
    });
  });
  it('absent audit disables capture without concealing real data', async () => {
    row.seguimiento_apd.monto_cobro_esperado = '123.45';
    ready = false;
    const read = await service.get(id, user());
    expect(read.valores.monto_cobro_esperado).toBe('123.45');
    expect(read.campos_editables).toEqual([]);
    await expect(
      service.update(
        id,
        {
          version: read.version,
          solicitud_id: requestId,
          motivo: 'Avance',
          observaciones: 'Nueva',
        },
        user(),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('audits amendments to already populated operational data without initial-condition dependency locks', async () => {
    row.seguimiento_apd.observaciones = 'Dato anterior';
    await service.update(
      id,
      await request({ observaciones: 'Corrección operativa' }),
      user(),
    );
    expect(history[0].cambios['seguimiento_apd.observaciones'].anterior).toBe(
      'Dato anterior',
    );
  });
  it('serializes concurrent administrations and rejects a stale version', async () => {
    const first = await request({ observaciones: 'Primer cambio' });
    const second = {
      ...first,
      observaciones: 'Segundo cambio',
      solicitud_id: '30000000-0000-4000-8000-000000000002',
    };
    const result = await Promise.allSettled([
      service.update(id, first, user()),
      service.update(id, second, user('administrador financiero')),
    ]);
    expect(result.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(history).toHaveLength(1);
  });
  it('retries with the same identity and rolls back if audit fails', async () => {
    const first = await request({ observaciones: 'Primero' });
    await service.update(id, first, user());
    await service.update(id, first, user());
    expect(history).toHaveLength(1);
    failAudit = true;
    await expect(
      service.update(
        id,
        await request({
          observaciones: 'Segundo',
          solicitud_id: '30000000-0000-4000-8000-000000000002',
        }),
        user(),
      ),
    ).rejects.toThrow('audit failed');
    expect(row.seguimiento_apd.observaciones).toBe('Primero');
    expect(history).toHaveLength(1);
  });
  it('does not overwrite contract state, identity or initial conditions', async () => {
    const old = clone(conditions),
      oldContract = {
        folio: row.folio,
        state: row.estado_contrato_id,
        advisor: row.asesor_id,
      };
    await service.update(
      id,
      await request({ fecha_baja: '2027-03-01' }),
      user(),
    );
    expect(conditions).toEqual(old);
    expect({
      folio: row.folio,
      state: row.estado_contrato_id,
      advisor: row.asesor_id,
    }).toEqual(oldContract);
  });
  it.each(['administrador', 'administrador financiero'])(
    '%s maintains provider catalog with soft deactivation and optimistic version',
    async (role) => {
      const catalog = new ContractProviders(db);
      const p = await catalog.create(
        { nombre: ' Proveedor prueba ', descripcion: 'Alta/baja' },
        user(role),
      );
      expect(p!.nombre).toBe('Proveedor prueba');
      const updated = await catalog.update(
        p!.id,
        { version: p!.version, activo: false },
        user(role),
      );
      expect(updated!.activo).toBe(false);
      expect(providers).toHaveLength(1);
      await expect(
        catalog.update(
          p!.id,
          { version: p!.version, nombre: 'Otro' },
          user(role),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect((await catalog.list(user(role))).data).toHaveLength(1);
    },
  );
  it('executes transaction locks without deserializing void on create and rename', async () => {
    const catalog = new ContractProviders(db);
    const created = await catalog.create(
      { nombre: 'Proveedor temporal' },
      user(),
    );
    const renamed = await catalog.update(
      created!.id,
      { version: created!.version, nombre: 'Proveedor renombrado' },
      user('administrador financiero'),
    );
    expect(renamed!.nombre).toBe('Proveedor renombrado');
    const locks = tx.$executeRaw.mock.calls.filter(([query]: any[]) =>
      query.sql.includes('pg_advisory_xact_lock'),
    );
    expect(locks).toHaveLength(2);
    expect(locks.map(([query]: any[]) => query.values[0])).toEqual([
      'contratos:proveedor:proveedor temporal',
      'contratos:proveedor:proveedor renombrado',
    ]);
    expect(
      tx.$queryRaw.mock.calls.some(([query]: any[]) =>
        query.sql?.includes('pg_advisory_xact_lock'),
      ),
    ).toBe(false);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.proveedores.create.mock.invocationCallOrder[0],
    );
    expect(db.$transaction).toHaveBeenCalledTimes(2);
  });

  it('keeps typed row locks for metadata edits, activation and assignment', async () => {
    const catalog = new ContractProviders(db);
    const created = await catalog.create(
      { nombre: 'Proveedor de prueba' },
      user(),
    );
    let updated = await catalog.update(
      created!.id,
      { version: created!.version, descripcion: 'Descripción actualizada' },
      user(),
    );
    updated = await catalog.update(
      updated!.id,
      { version: updated!.version, activo: false },
      user(),
    );
    updated = await catalog.update(
      updated!.id,
      { version: updated!.version, activo: true },
      user(),
    );
    await service.update(
      id,
      await request({ proveedor_id: updated!.id }),
      user(),
    );
    const rowLocks = tx.$queryRaw.mock.calls.map(
      ([query]: any[]) => query.sql ?? '',
    );
    expect(
      rowLocks.filter(
        (sql: string) =>
          sql.includes('public.proveedores') && sql.includes('FOR UPDATE'),
      ),
    ).toHaveLength(3);
    expect(
      rowLocks.some(
        (sql: string) =>
          sql.includes('public.proveedores') && sql.includes('FOR SHARE'),
      ),
    ).toBe(true);
    expect(
      tx.$executeRaw.mock.calls.filter(([query]: any[]) =>
        query.sql.includes('pg_advisory_xact_lock'),
      ),
    ).toHaveLength(1);
  });

  it.each(['administrador', 'administrador financiero'])(
    '%s maintains real APD modality fields with version and soft deactivation',
    async (role) => {
      const catalog = new ContractApdModalities(db);
      let m = await catalog.create(
        {
          nombre: 'Modalidad de prueba',
          descripcion: 'Definición empresarial',
        },
        user(role),
      );
      expect(m!.activo).toBe(true);
      expect(m!.nombre_editable).toBe(true);
      m = await catalog.update(
        m!.id,
        {
          version: m!.version,
          nombre: 'Modalidad vigente',
          descripcion: 'Definición actualizada',
        },
        user(role),
      );
      const oldVersion = m!.version;
      m = await catalog.update(
        m!.id,
        { version: m!.version, activo: false },
        user(role),
      );
      expect(m!.activo).toBe(false);
      await expect(
        catalog.update(
          m!.id,
          { version: oldVersion, activo: true },
          user(role),
        ),
      ).rejects.toMatchObject({ status: 409 });
      m = await catalog.update(
        m!.id,
        { version: m!.version, activo: true },
        user(role),
      );
      expect(m!.activo).toBe(true);
      expect((await catalog.list(user(role))).data).toHaveLength(1);
      expect(
        tx.$executeRaw.mock.calls.some(
          ([q]: any[]) =>
            q.sql.includes('pg_advisory_xact_lock') &&
            q.values[0].startsWith('contratos:modalidad-apd:'),
        ),
      ).toBe(true);
    },
  );
  it('serializes administrative catalog edits and rejects the second stale version', async () => {
    const catalog = new ContractApdModalities(db),
      entry = await catalog.create({ nombre: 'Modalidad vigente' }, user());
    const result = await Promise.allSettled([
      catalog.update(
        entry!.id,
        { version: entry!.version, descripcion: 'Primera edición' },
        user(),
      ),
      catalog.update(
        entry!.id,
        { version: entry!.version, descripcion: 'Segunda edición' },
        user('administrador financiero'),
      ),
    ]);
    expect(result.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(modalities[0].descripcion).toBe('Primera edición');
  });
  it('does not rename when historic usage cannot be verified', async () => {
    const catalog = new ContractApdModalities(db);
    modalities = [
      { id: 10, nombre: 'Modalidad vigente', descripcion: null, activo: true },
    ];
    ready = false;
    const entry = (await catalog.list(user())).data[0];
    expect(entry.nombre_editable).toBe(false);
    await expect(
      catalog.update(
        10,
        { version: entry.version, nombre: 'Otra definición' },
        user(),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(modalities[0].nombre).toBe('Modalidad vigente');
  });

  it('rejects empty, long and duplicate modality names without inventing entries', async () => {
    const catalog = new ContractApdModalities(db);
    expect((await catalog.list(user())).data).toEqual([]);
    await expect(
      catalog.create({ nombre: '  ' }, user()),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      catalog.create({ nombre: 'a'.repeat(51) }, user()),
    ).rejects.toMatchObject({ status: 400 });
    await catalog.create({ nombre: 'Modalidad vigente' }, user());
    await expect(
      catalog.create({ nombre: 'modalidad vigente' }, user()),
    ).rejects.toMatchObject({ status: 409 });
    expect(modalities).toHaveLength(1);
  });
  it('assigns only active modalities and preserves the inactive historical relation', async () => {
    modalities = [
      { id: 10, nombre: 'Vigente', descripcion: null, activo: true },
      { id: 20, nombre: 'Anterior', descripcion: null, activo: false },
    ];
    row.seguimiento_apd.modalidad_apd_id = 20;
    let read = await service.get(id, user());
    expect(read.modalidades_apd.map((m) => m.id)).toEqual([10, 20]);
    read = await service.update(
      id,
      await request({ modalidad_apd_id: 10 }),
      user(),
    );
    expect(read.modalidad_apd_actual.id).toBe(10);
    expect(row.seguimiento_apd.tipo_venta_id).toBe(12);
    expect(history[0].cambios).toEqual({
      'seguimiento_apd.modalidad_apd_id': { anterior: 20, nuevo: 10 },
    });
    await expect(
      service.update(
        id,
        await request({
          modalidad_apd_id: 20,
          solicitud_id: '30000000-0000-4000-8000-000000000002',
        }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.update(
        id,
        await request({
          modalidad_apd_id: 99,
          solicitud_id: '30000000-0000-4000-8000-000000000002',
        }),
        user(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    modalities[0].activo = false;
    read = await service.get(id, user('asesor'));
    expect(read.modalidad_apd_actual.activo).toBe(false);
    expect(read.modalidades_apd.map((m) => m.id)).toEqual([10]);
  });
  it('removes an optional modality explicitly, audits atomically and retries without duplicate events', async () => {
    modalities = [
      { id: 10, nombre: 'Vigente', descripcion: null, activo: true },
    ];
    row.seguimiento_apd.modalidad_apd_id = 10;
    const req = await request({ modalidad_apd_id: null });
    await service.update(id, req, user());
    await service.update(id, req, user());
    expect(row.seguimiento_apd.modalidad_apd_id).toBeNull();
    expect(history).toHaveLength(1);
    const next = await request({
      modalidad_apd_id: 10,
      solicitud_id: '30000000-0000-4000-8000-000000000002',
    });
    failAudit = true;
    await expect(service.update(id, next, user())).rejects.toThrow(
      'audit failed',
    );
    expect(row.seguimiento_apd.modalidad_apd_id).toBeNull();
    expect(history).toHaveLength(1);
  });
  it('protects modality names after current and past use without changing linked contracts', async () => {
    const catalog = new ContractApdModalities(db);
    modalities = [
      { id: 10, nombre: 'Histórica', descripcion: null, activo: true },
    ];
    row.seguimiento_apd.modalidad_apd_id = 10;
    let entry = (await catalog.list(user())).data[0];
    expect(entry.nombre_editable).toBe(false);
    await expect(
      catalog.update(
        10,
        { version: entry.version, nombre: 'Otra interpretación' },
        user(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await service.update(id, await request({ modalidad_apd_id: null }), user());
    entry = (await catalog.list(user())).data[0];
    expect(entry.nombre_editable).toBe(false);
    await expect(
      catalog.update(
        10,
        { version: entry.version, nombre: 'Otra interpretación' },
        user(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await catalog.update(10, { version: entry.version, activo: false }, user());
    expect(row.seguimiento_apd.modalidad_apd_id).toBeNull();
    expect(modalities[0].nombre).toBe('Histórica');
  });
  it('does not grant advisor catalog writes or modality assignment', async () => {
    const catalog = new ContractApdModalities(db);
    await expect(catalog.list(user('asesor'))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      catalog.create({ nombre: 'No permitido' }, user('asesor')),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.update(
        id,
        await request({ modalidad_apd_id: 10 }),
        user('asesor'),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it.each(['M10', 'M40', 'M40R'])(
    'does not assign an APD catalog entry to %s',
    async (code) => {
      modality(code);
      await expect(
        service.update(id, await request({ modalidad_apd_id: 10 }), user()),
      ).rejects.toMatchObject({ status: 400 });
    },
  );
  it('reads beneficiary amounts per obligation without sum, copy, payment or audit', async () => {
    row.seguimiento_apd.monto_recurso_cliente = new Prisma.Decimal('800.00');
    obligations = [
      {
        id: 'o1',
        contrato_id: id,
        numero_pago: 1,
        monto_recibido_beneficiario_apd: new Prisma.Decimal('500.00'),
      },
      {
        id: 'o2',
        contrato_id: id,
        numero_pago: 2,
        monto_recibido_beneficiario_apd: new Prisma.Decimal('500.00'),
      },
      {
        id: 'o3',
        contrato_id: id,
        numero_pago: 3,
        monto_recibido_beneficiario_apd: null,
      },
      {
        id: 'o4',
        contrato_id: id,
        numero_pago: 4,
        monto_recibido_beneficiario_apd: new Prisma.Decimal(0),
      },
      {
        id: 'foreign',
        contrato_id: 'other',
        numero_pago: 5,
        monto_recibido_beneficiario_apd: new Prisma.Decimal('999.00'),
      },
    ];
    const read = await service.get(id, user('asesor'));
    expect(read.recursos_por_programacion).toEqual([
      {
        programacion_id: 'o1',
        numero_pago: 1,
        monto_recibido_beneficiario_apd: '500.00',
      },
      {
        programacion_id: 'o2',
        numero_pago: 2,
        monto_recibido_beneficiario_apd: '500.00',
      },
      {
        programacion_id: 'o3',
        numero_pago: 3,
        monto_recibido_beneficiario_apd: null,
      },
      {
        programacion_id: 'o4',
        numero_pago: 4,
        monto_recibido_beneficiario_apd: '0.00',
      },
    ]);
    expect(read.valores.monto_recurso_cliente).toBe('800.00');
    expect(read).not.toHaveProperty('total_recursos');
    expect(tx.pagos_programados.findMany.mock.calls[0][0].where).toEqual({
      contrato_id: id,
    });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(history).toEqual([]);
    row.asesor_id = 'other';
    tx.pagos_programados.findMany.mockClear();
    await expect(service.get(id, user('asesor'))).rejects.toMatchObject({
      status: 404,
    });
    expect(tx.pagos_programados.findMany).not.toHaveBeenCalled();
  });
  it('reads missing/unknown resources without replacing them with zero or writing legacy data', async () => {
    expect((await service.get(id, user())).recursos_por_programacion).toEqual(
      [],
    );
    obligations = [
      {
        id: 'o1',
        contrato_id: id,
        numero_pago: 1,
        monto_recibido_beneficiario_apd: null,
      },
    ];
    expect(
      (await service.get(id, user())).recursos_por_programacion[0]
        .monto_recibido_beneficiario_apd,
    ).toBeNull();
    await expect(
      service.update(
        id,
        await request({ monto_recurso_cliente: '100.00' } as any),
        user(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(row.seguimiento_apd.monto_recurso_cliente).toBeUndefined();
  });

  it('advisor cannot list or maintain the administrative provider catalog', async () => {
    const catalog = new ContractProviders(db);
    await expect(catalog.list(user('asesor'))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      catalog.create({ nombre: 'No permitido' }, user('asesor')),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('provider names are nonempty and unique regardless of case', async () => {
    const catalog = new ContractProviders(db);
    await expect(
      catalog.create({ nombre: '  ' }, user()),
    ).rejects.toMatchObject({ status: 400 });
    await catalog.create({ nombre: 'Proveedor' }, user());
    await expect(
      catalog.create({ nombre: 'proveedor' }, user()),
    ).rejects.toMatchObject({ status: 409 });
  });
});
