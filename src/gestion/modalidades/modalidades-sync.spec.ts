import { ConflictException } from '@nestjs/common';
import {
  CAMPOS,
  ESTADOS_ALTERNATIVOS,
  ESTADOS_SEGUIMIENTO,
  seleccionActual,
  tipoSeleccion,
  validarSeleccion,
} from './modalidades.rules';
import {
  debeActivarModalidad,
  modalidadPorPasoNombre,
  sincronizarModalidadDesdeEtapaTx,
} from './modalidades-sync';

describe('modalidades.rules (4.0.5.1 combos)', () => {
  it('acepta individuales M10 y M40', () => {
    expect(tipoSeleccion(['modalidad_10'])).toBe('modalidad_10');
    expect(tipoSeleccion(['modalidad_40'])).toBe('modalidad_40');
  });
  it('acepta mixtos M10+M40R y M40+M40R', () => {
    expect(validarSeleccion(['modalidad_10', 'modalidad_40_retroactiva'])).toBe(
      'mixto',
    );
    expect(validarSeleccion(['modalidad_40', 'modalidad_40_retroactiva'])).toBe(
      'mixto',
    );
  });
  it('acepta M40R sola', () => {
    expect(validarSeleccion(['modalidad_40_retroactiva'])).toBe(
      'modalidad_40_retroactiva',
    );
  });
  it('rechaza M10+M40 y triple', () => {
    expect(() => validarSeleccion(['modalidad_10', 'modalidad_40'])).toThrow(
      'M10 y M40 no pueden coexistir',
    );

    expect(() =>
      validarSeleccion([
        'modalidad_10',
        'modalidad_40',
        'modalidad_40_retroactiva',
      ]),
    ).toThrow();
  });
  it('seleccionActual respeta flags', () => {
    expect(
      seleccionActual({
        aplica_m10: true,
        aplica_m40: false,
        aplica_m40r: true,
      }),
    ).toEqual(['modalidad_10', 'modalidad_40_retroactiva']);
  });
});

describe('modalidades-sync (4.0.5.1)', () => {
  const basePaso = { numeroPaso: 6, nombreEtapa: 'Estrategia Modalidad 40' };
  function makeTx(opts: { app?: any; diag?: any; appsCount?: number }) {
    const calls: any = { creates: [], updates: [], segCreates: [] };
    const app = opts.app ?? null;
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]),
      modalidades_aplicacion: {
        findMany: jest.fn().mockResolvedValue(app ? [app] : []),
        create: jest.fn(async ({ data }: any) => {
          calls.creates.push(data);
          return { id: 'app-new' };
        }),
        update: jest.fn(async ({ data }: any) => {
          calls.updates.push(data);
          return { id: app?.id };
        }),
      },
      modalidades_seguimiento: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: any) => {
          calls.segCreates.push(data);
          return data;
        }),
      },
      diagnostico_especializado: {
        findUnique: jest.fn().mockResolvedValue(opts.diag ?? null),
      },
      __calls: calls,
    };
    if (opts.appsCount && opts.appsCount > 1) {
      tx.modalidades_aplicacion.findMany.mockResolvedValue([
        app,
        { id: 'dup' },
      ]);
    }
    return tx;
  }

  it('mapea F5/F6/F7 por paso+nombre', () => {
    expect(modalidadPorPasoNombre(5, 'Estrategia Modalidad 10')).toBe(
      'modalidad_10',
    );
    expect(modalidadPorPasoNombre(6, 'Estrategia Modalidad 40')).toBe(
      'modalidad_40',
    );
    expect(modalidadPorPasoNombre(7, 'Modalidad 40 retroactiva')).toBe(
      'modalidad_40_retroactiva',
    );
    expect(modalidadPorPasoNombre(4, 'Estrategia Modalidad 40')).toBeNull();
  });

  it('activa solo estados permitidos (no Por iniciar / No aplica)', () => {
    for (const n of [
      'En proceso cliente',
      'En proceso asesor',
      'En proceso Instituto',
      'Finalizado',
      'Bloqueado',
      'Cancelado',
      'Detenido',
    ])
      expect(debeActivarModalidad(n)).toBe(true);
    expect(debeActivarModalidad('Por iniciar')).toBe(false);
    expect(debeActivarModalidad('No aplica')).toBe(false);
  });

  it('no asigna en Por iniciar ni No aplica cuando no existe aplicacion', async () => {
    const tx = makeTx({ diag: { id: 'd1' } });
    const r1 = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'Por iniciar',
    });
    expect(r1.status).toBe('skipped_por_iniciar');
    const r2 = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'No aplica',
    });
    expect(r2.status).toBe('skipped_no_aplica');
    expect(tx.modalidades_aplicacion.create).not.toHaveBeenCalled();
  });

  it('crea aplicacion+seguimiento cuando activa y hay diagnostico (idempotente flags)', async () => {
    const tx = makeTx({ diag: { id: 'd1' } });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'En proceso cliente',
      usuarioId: 'u1',
      now: new Date('2026-01-01'),
    });
    expect(r).toMatchObject({
      status: 'synced',
      modalidad: 'modalidad_40',
      createdAplicacion: true,
      createdSeguimiento: true,
      tipoModalidad: 'modalidad_40',
    });
    expect(tx.modalidades_aplicacion.create).toHaveBeenCalledTimes(1);
    const data = tx.__calls.creates[0];
    expect(data).toMatchObject({
      cliente_id: 'c1',
      diagnostico_id: 'd1',
      tipo_modalidad: 'modalidad_40',
      aplica_m40: true,
    });
    expect(tx.__calls.segCreates[0]).toMatchObject({
      modalidad: 'modalidad_40',
      modalidad_aplicacion_id: 'app-new',
    });
  });

  it('si falta diagnostico no lanza y no crea (no bloquea PATCH)', async () => {
    const tx = makeTx({ diag: null });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'En proceso cliente',
    });
    expect(r.status).toBe('skipped_no_diagnostico');
    expect(tx.modalidades_aplicacion.create).not.toHaveBeenCalled();
  });

  it('no duplica si ya esta asignada (noop) y no toca nada', async () => {
    const tx = makeTx({
      app: {
        id: 'app1',
        aplica_m10: false,
        aplica_m40: true,
        aplica_m40r: false,
        tipo_modalidad: 'modalidad_40',
        seguimientos: [{ modalidad: 'modalidad_40' }],
      },
      diag: { id: 'd1' },
    });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'Detenido',
    });
    expect(r.status).toBe('noop_already_assigned');
    expect(tx.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(tx.modalidades_seguimiento.create).not.toHaveBeenCalled();
  });

  it('conserva asignacion existente aunque estatus sea Por iniciar/No aplica (solo repara seguimiento faltante)', async () => {
    const tx = makeTx({
      app: {
        id: 'app1',
        aplica_m10: false,
        aplica_m40: true,
        aplica_m40r: false,
        tipo_modalidad: 'modalidad_40',
        seguimientos: [],
      },
      diag: { id: 'd1' },
    });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      ...basePaso,
      nombreEstatus: 'Por iniciar',
    });
    expect(r.status).toBe('synced');
    expect(r).toMatchObject({
      createdAplicacion: false,
      createdSeguimiento: true,
    });
    expect(tx.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(tx.modalidades_seguimiento.create).toHaveBeenCalledTimes(1);
  });

  it('agrega M40R a M40 existente => mixto M40+M40R (sin tocar M40)', async () => {
    const tx = makeTx({
      app: {
        id: 'app1',
        aplica_m10: false,
        aplica_m40: true,
        aplica_m40r: false,
        tipo_modalidad: 'modalidad_40',
        seguimientos: [{ modalidad: 'modalidad_40' }],
      },
      diag: { id: 'd1' },
    });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      numeroPaso: 7,
      nombreEtapa: 'Modalidad 40 retroactiva',
      nombreEstatus: 'En proceso asesor',
    });
    expect(r).toMatchObject({
      status: 'synced',
      modalidad: 'modalidad_40_retroactiva',
      createdAplicacion: false,
      createdSeguimiento: true,
      tipoModalidad: 'mixto',
    });
    expect(tx.__calls.updates[0]).toMatchObject({
      tipo_modalidad: 'mixto',
      aplica_m40r: true,
    });
    expect(tx.__calls.updates[0]).not.toHaveProperty('aplica_m40', false);
  });

  it('rechaza M10+M40 (combinacion invalida) sin crear segunda app', async () => {
    const tx = makeTx({
      app: {
        id: 'app1',
        aplica_m10: true,
        aplica_m40: false,
        aplica_m40r: false,
        tipo_modalidad: 'modalidad_10',
        seguimientos: [{ modalidad: 'modalidad_10' }],
      },
      diag: { id: 'd1' },
    });
    await expect(
      sincronizarModalidadDesdeEtapaTx(tx as any, {
        clienteId: 'c1',
        numeroPaso: 6,
        nombreEtapa: 'Estrategia Modalidad 40',
        nombreEstatus: 'En proceso cliente',
      }),
    ).rejects.toThrow('M10 y M40 no pueden coexistir');
    expect(tx.modalidades_aplicacion.create).not.toHaveBeenCalled();
    expect(tx.modalidades_aplicacion.update).not.toHaveBeenCalled();
  });

  it('acepta M40R sola como nueva asignacion', async () => {
    const tx = makeTx({
      diag: { id: 'd1' },
    });

    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      numeroPaso: 7,
      nombreEtapa: 'Modalidad 40 retroactiva',
      nombreEstatus: 'Finalizado',
    });

    expect(r).toMatchObject({
      status: 'synced',
      modalidad: 'modalidad_40_retroactiva',
      createdAplicacion: true,
      createdSeguimiento: true,
      tipoModalidad: 'modalidad_40_retroactiva',
    });

    expect(tx.modalidades_aplicacion.create).toHaveBeenCalledTimes(1);

    expect(tx.__calls.creates[0]).toMatchObject({
      cliente_id: 'c1',
      diagnostico_id: 'd1',
      tipo_modalidad: 'modalidad_40_retroactiva',
      aplica_m40r: true,
    });

    expect(tx.__calls.creates[0].aplica_m10).not.toBe(true);
    expect(tx.__calls.creates[0].aplica_m40).not.toBe(true);

    expect(tx.__calls.segCreates[0]).toMatchObject({
      modalidad: 'modalidad_40_retroactiva',
      modalidad_aplicacion_id: 'app-new',
    });
  });

  it('falla si hay aplicaciones duplicadas (no crea nada)', async () => {
    const tx = makeTx({
      app: {
        id: 'app1',
        aplica_m10: true,
        aplica_m40: false,
        aplica_m40r: false,
        tipo_modalidad: 'modalidad_10',
        seguimientos: [{ modalidad: 'modalidad_10' }],
      },
      diag: { id: 'd1' },
      appsCount: 2,
    });
    await expect(
      sincronizarModalidadDesdeEtapaTx(tx as any, {
        clienteId: 'c1',
        ...basePaso,
        nombreEstatus: 'En proceso cliente',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.modalidades_aplicacion.create).not.toHaveBeenCalled();
  });

  it('ignora etapas que no son F5/F6/F7', async () => {
    const tx = makeTx({ diag: { id: 'd1' } });
    const r = await sincronizarModalidadDesdeEtapaTx(tx as any, {
      clienteId: 'c1',
      numeroPaso: 2,
      nombreEtapa: 'Corrección de datos',
      nombreEstatus: 'En proceso cliente',
    });
    expect(r.status).toBe('ignored_not_modalidad_etapa');
  });
});
