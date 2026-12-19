import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ModalidadesService } from './modalidades.service';
import { estadoGeneral } from './modalidades.rules';

const clienteId = '11111111-1111-4111-8111-111111111111';
const user = {
  id: '22222222-2222-4222-8222-222222222222',
  roles: { nombre: 'asesor' },
};
const estatusRows = [
  { id: 1, nombre: 'No aplica', categoria: 'no_aplica', avance_min: null },
  { id: 2, nombre: 'Por iniciar', categoria: 'pendiente', avance_min: null },
  {
    id: 3,
    nombre: 'En proceso cliente',
    categoria: 'en_proceso',
    avance_min: 20,
  },
  {
    id: 4,
    nombre: 'En proceso asesor',
    categoria: 'en_proceso',
    avance_min: 20,
  },
  {
    id: 5,
    nombre: 'En proceso Instituto',
    categoria: 'en_proceso',
    avance_min: 20,
  },
  { id: 6, nombre: 'Finalizado', categoria: 'finalizado', avance_min: null },
  { id: 7, nombre: 'Bloqueado', categoria: 'bloqueado', avance_min: null },
  { id: 8, nombre: 'Cancelado', categoria: 'cancelado', avance_min: null },
  { id: 9, nombre: 'Detenido', categoria: 'detenido', avance_min: null },
];
const etapaProceso = {
  5: { id: 50, numero_paso: 5, nombre: 'Estrategia Modalidad 10' },
  6: { id: 60, numero_paso: 6, nombre: 'Estrategia Modalidad 40' },
  7: { id: 70, numero_paso: 7, nombre: 'Modalidad 40 retroactiva' },
} as const;

function etapaRow(
  modalidad: 'modalidad_10' | 'modalidad_40' | 'modalidad_40_retroactiva',
  estatus_id = 2,
) {
  const cfg =
    modalidad === 'modalidad_10'
      ? { paso: 5, etapa: 'Estrategia Modalidad 10', id: 'e10' }
      : modalidad === 'modalidad_40'
        ? { paso: 6, etapa: 'Estrategia Modalidad 40', id: 'e40' }
        : { paso: 7, etapa: 'Modalidad 40 retroactiva', id: 'e40r' };
  const est = estatusRows.find((e) => e.id === estatus_id)!;
  return {
    id: cfg.id,
    cliente_id: clienteId,
    estatus_id,
    avance_porcentaje: estatus_id === 2 ? 10 : 20,
    accion_a_realizar: null,
    fecha_compromiso: null,
    fecha_completada: null,
    motivo_rechazo: null,
    estatus_tramite: {
      id: est.id,
      nombre: est.nombre,
      categoria: est.categoria,
    },
  };
}

function fixture(
  modes: Array<
    'modalidad_10' | 'modalidad_40' | 'modalidad_40_retroactiva'
  > = [],
) {
  let row: any = null;
  const etapas: Record<string, any> = {};
  const historico = {
    fecha_cita_imss: new Date('2025-01-02'),
    ultimo_salario_diario_registrado: '700.00',
    motivo_cierre: 'hist',
  };
  const empty = () => ({
    id: 'app',
    cliente_id: clienteId,
    diagnostico_id: 'diag',
    diagnostico_especializado: { cliente_id: clienteId },
    ...historico,
    tipo_modalidad: modes.length === 2 ? 'mixto' : (modes[0] ?? 'modalidad_10'),
    creado_el: new Date('2020-01-01'),
    actualizado_el: new Date('2020-01-01'),
    seguimientos: [],
    aplica_m10: false,
    aplica_m40: false,
    aplica_m40r: false,
    fase_m10_id: null,
    fase_m40_id: null,
    fase_m40r_id: null,
    estatus_m10_id: null,
    estatus_m40_id: null,
    estatus_m40r_id: null,
  });
  if (modes.length) {
    row = empty();
    for (const m of modes) {
      row[
        m === 'modalidad_10'
          ? 'aplica_m10'
          : m === 'modalidad_40'
            ? 'aplica_m40'
            : 'aplica_m40r'
      ] = true;
      row.seguimientos.push({
        modalidad: m,
        fecha_cita_imss: null,
        ultimo_salario_diario_registrado: null,
        motivo_cierre: null,
        creado_el: new Date('2020-01-01'),
        actualizado_el: new Date('2020-01-01'),
        creado_por: null,
        actualizado_por: null,
      });
      etapas[m] = etapaRow(m, 2);
    }
  }
  const db: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: clienteId }]),
    clientes: {
      findFirst: jest.fn().mockResolvedValue({ id: clienteId, pausado: false }),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    modalidades_aplicacion: {
      findMany: jest.fn(async () => (row ? [structuredClone(row)] : [])),
      create: jest.fn(async ({ data, select }) => {
        row = { ...empty(), ...data };
        return select ? { id: row.id } : structuredClone(row);
      }),
      update: jest.fn(async ({ data }) => {
        Object.assign(row, data);
        return structuredClone(row);
      }),
    },
    modalidades_seguimiento: {
      createMany: jest.fn(async ({ data, skipDuplicates }) => {
        let count = 0;
        for (const item of data) {
          if (
            row.seguimientos.some((x: any) => x.modalidad === item.modalidad)
          ) {
            if (skipDuplicates) continue;
            throw new Error('Seguimiento duplicado');
          }
          row.seguimientos.push({
            fecha_cita_imss: null,
            ultimo_salario_diario_registrado: null,
            motivo_cierre: null,
            ...item,
          });
          count++;
        }
        return { count };
      }),
      update: jest.fn(async ({ where, data }) => {
        const s = row.seguimientos.find(
          (x: any) =>
            x.modalidad === where.modalidad_aplicacion_id_modalidad.modalidad,
        );
        Object.assign(s, data);
        return s;
      }),
    },
    diagnostico_especializado: {
      findUnique: jest.fn().mockResolvedValue({ id: 'diag' }),
    },
    estatus_tramite: {
      findMany: jest.fn().mockResolvedValue(estatusRows),
      findFirst: jest.fn(
        async ({ where }: any) =>
          estatusRows.find((e) => e.nombre === where.nombre) ?? null,
      ),
    },
    etapas_proceso: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          Object.values(etapaProceso).find(
            (p: any) =>
              p.numero_paso === where.numero_paso && p.nombre === where.nombre,
          ) ?? null,
      ),
    },
    etapas_tramite: {
      findMany: jest.fn(async ({ where }: any) => {
        const paso = where?.etapas_proceso?.numero_paso;
        const nombre = where?.etapas_proceso?.nombre;
        const m =
          paso === 5 && nombre === 'Estrategia Modalidad 10'
            ? 'modalidad_10'
            : paso === 6 && nombre === 'Estrategia Modalidad 40'
              ? 'modalidad_40'
              : paso === 7 && nombre === 'Modalidad 40 retroactiva'
                ? 'modalidad_40_retroactiva'
                : null;
        return m && etapas[m] ? [structuredClone(etapas[m])] : [];
      }),
      findUnique: jest.fn(async ({ where }: any) =>
        Object.values(etapas).find((e: any) => e.id === where.id)
          ? structuredClone(
              Object.values(etapas).find((e: any) => e.id === where.id),
            )
          : null,
      ),
      createMany: jest.fn(async ({ data }: any) => {
        for (const d of data) {
          const p = Object.values(etapaProceso).find(
            (x: any) => x.id === d.etapa_id,
          );
          const m =
            p?.numero_paso === 5
              ? 'modalidad_10'
              : p?.numero_paso === 6
                ? 'modalidad_40'
                : 'modalidad_40_retroactiva';
          etapas[m] = etapaRow(m as any, d.estatus_id);
        }
        return { count: data.length };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const e = Object.values(etapas).find(
          (x: any) => x.id === where.id,
        ) as any;
        Object.assign(e, data);
        if (data.estatus_id) {
          const est = estatusRows.find((r) => r.id === data.estatus_id)!;
          e.estatus_tramite = {
            id: est.id,
            nombre: est.nombre,
            categoria: est.categoria,
          };
        }
        return e;
      }),
    },
    etapas_tramite_historial: {
      create: jest.fn(async ({ data }: any) => data),
    },
    avisos: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    eventos_agenda: { findMany: jest.fn().mockResolvedValue([]) },
  };
  db.$transaction = jest.fn((fn: any) => fn(db));
  const storage = { save: jest.fn(), get: jest.fn(), remove: jest.fn() };
  const reloj = { ahora: () => new Date('2026-05-15T12:00:00Z') };
  return {
    service: new ModalidadesService(db, storage as any, reloj as any),
    db,
    getRow: () => row,
    etapas,
    historico,
  };
}

describe('Modalidades 4.0.5 - estatus_tramite / etapas_tramite', () => {
  it('conserva las combinaciones mixtas en el filtro del listado', async () => {
    const { service, db } = fixture();

    await service.findClientes(
      {
        combinacion: 'mixto',
        page: 1,
        limit: 10,
        orden: 'nombre',
      },
      user,
    );
    const filtroEsperado = expect.objectContaining({
      asesor_id: user.id,
      modalidades_aplicacion: {
        some: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              OR: [
                {
                  aplica_m10: true,
                  aplica_m40: false,
                  aplica_m40r: true,
                },
                {
                  aplica_m10: false,
                  aplica_m40: true,
                  aplica_m40r: true,
                },
              ],
            },
          ]),
          OR: expect.arrayContaining([
            { aplica_m10: true },
            { aplica_m40: true },
            { aplica_m40r: true },
          ]),
        }),
      },
    });

    expect(db.clientes.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: filtroEsperado,
      }),
    );

    expect(db.clientes.count).toHaveBeenCalledWith({
      where: filtroEsperado,
    });
  });

  it('catalogo devuelve 8 estados seleccionables en orden y sin No aplica', async () => {
    const { service } = fixture();
    const cats = await service.catalogos(user);
    expect(cats.estatus.map((e: any) => e.nombre)).toEqual([
      'Por iniciar',
      'En proceso cliente',
      'En proceso asesor',
      'En proceso Instituto',
      'Finalizado',
      'Bloqueado',
      'Cancelado',
      'Detenido',
    ]);
    expect(
      cats.estatus.find((e: any) => e.nombre === 'No aplica'),
    ).toBeUndefined();
    expect(cats).not.toHaveProperty('fases');
  });

  it('guardar crea modalidad y asegura etapa Por iniciar sin escribir fase/estatus legacy', async () => {
    const { service, db, etapas } = fixture();
    const result = await service.guardar(
      clienteId,
      { modalidades: ['modalidad_10'] } as any,
      user,
    );
    expect(result.modalidades[0].estatus.nombre).toBe('Por iniciar');
    expect(etapas['modalidad_10'].estatus_id).toBe(2);
    const createData = db.modalidades_aplicacion.create.mock.calls[0][0].data;
    expect(createData).not.toHaveProperty('fase_m10_id');
    expect(createData).not.toHaveProperty('estatus_m10_id');
  });

  it('no reinicia modalidad ya asignada al guardar misma selección', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas['modalidad_10'].estatus_id = 4;
    etapas['modalidad_10'].estatus_tramite = {
      id: 4,
      nombre: 'En proceso asesor',
      categoria: 'en_proceso',
    };
    await service.guardar(
      clienteId,
      { modalidades: ['modalidad_10'] } as any,
      user,
    );
    expect(db.modalidades_aplicacion.create).not.toHaveBeenCalled();
    expect(db.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(etapas['modalidad_10'].estatus_id).toBe(4);
  });

  it('rechaza retirar una modalidad con 409 sin modificar seguimiento ni etapas', async () => {
    const { service, db, getRow, etapas } = fixture([
      'modalidad_10',
      'modalidad_40_retroactiva',
    ]);
    const anterior = structuredClone(getRow());
    const etapasAnteriores = structuredClone(etapas);
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user),
    ).rejects.toMatchObject({
      message: 'Retirar o sustituir modalidades requiere una política aprobada',
      status: 409,
    });
    expect(getRow()).toEqual(anterior);
    expect(etapas).toEqual(etapasAnteriores);
    expect(db.modalidades_aplicacion.create).not.toHaveBeenCalled();
    expect(db.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(db.modalidades_seguimiento.createMany).not.toHaveBeenCalled();
    expect(db.modalidades_seguimiento.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite.createMany).not.toHaveBeenCalled();
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });

  it('rechaza sustituir M10 por M40 con 409 sin crear seguimientos', async () => {
    const { service, db, getRow, etapas } = fixture(['modalidad_10']);
    const anterior = structuredClone(getRow());
    const etapasAnteriores = structuredClone(etapas);
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_40'] }, user),
    ).rejects.toMatchObject({
      message: 'Retirar o sustituir modalidades requiere una política aprobada',
      status: 409,
    });
    expect(getRow()).toEqual(anterior);
    expect(etapas).toEqual(etapasAnteriores);
    expect(db.modalidades_aplicacion.create).not.toHaveBeenCalled();
    expect(db.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(db.modalidades_seguimiento.createMany).not.toHaveBeenCalled();
    expect(db.modalidades_seguimiento.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite.createMany).not.toHaveBeenCalled();
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });

  it('conserva cita, salario, estatus y avance tras rechazar un retiro', async () => {
    const { service, getRow, etapas } = fixture([
      'modalidad_10',
      'modalidad_40_retroactiva',
    ]);
    etapas.modalidad_40_retroactiva = etapaRow('modalidad_40_retroactiva', 3);
    await service.actualizar(
      clienteId,
      'modalidad_40_retroactiva',
      {
        fecha_cita_imss: '2027-01-02',
        ultimo_salario_diario_registrado: '900.21',
        estatus_id: 4,
      },
      user,
    );
    const anterior = structuredClone(getRow());
    const etapasAnteriores = structuredClone(etapas);
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(getRow()).toEqual(anterior);
    expect(etapas).toEqual(etapasAnteriores);
    const res = await service.findModalidades(clienteId, user);
    expect(res?.modalidades).toHaveLength(2);
    expect(
      res?.modalidades.find((m) => m.modalidad === 'modalidad_40_retroactiva'),
    ).toMatchObject({
      fecha_cita_imss: new Date('2027-01-02T00:00:00Z'),
      ultimo_salario_diario_registrado: '900.21',
      estatus: { id: 4 },
      avance_porcentaje:
        etapasAnteriores.modalidad_40_retroactiva.avance_porcentaje,
    });
  });

  it('admite M40 retroactiva individual y la combinación M40 + M40R', async () => {
    const { service, getRow } = fixture();
    await service.guardar(
      clienteId,
      { modalidades: ['modalidad_40_retroactiva'] },
      user,
    );
    expect(getRow().tipo_modalidad).toBe('modalidad_40_retroactiva');
    await service.guardar(
      clienteId,
      { modalidades: ['modalidad_40', 'modalidad_40_retroactiva'] },
      user,
    );
    expect(getRow()).toMatchObject({
      tipo_modalidad: 'mixto',
      aplica_m10: false,
      aplica_m40: true,
      aplica_m40r: true,
    });
  });

  it.each([
    ['modalidad_10', 'modalidad_40_retroactiva'],
    ['modalidad_40', 'modalidad_40_retroactiva'],
    ['modalidad_40_retroactiva', 'modalidad_10'],
    ['modalidad_40_retroactiva', 'modalidad_40'],
  ] as const)(
    'conserva %s al agregar segunda modalidad compatible %s',
    async (inicial, nueva) => {
      const { service, db, getRow, etapas } = fixture([inicial]);
      etapas[inicial] = etapaRow(inicial, 3);
      await service.actualizar(
        clienteId,
        inicial,
        {
          estatus_id: 4,
          avance_porcentaje: 45,
          fecha_cita_imss: '2027-01-02',
          ultimo_salario_diario_registrado: '900.21',
        },
        user,
      );
      const seguimientoAnterior = structuredClone(getRow().seguimientos[0]);
      const etapaAnterior = structuredClone(etapas[inicial]);
      db.etapas_tramite_historial.create.mockClear();
      db.etapas_tramite.update.mockClear();
      db.modalidades_seguimiento.update.mockClear();

      const resultado = await service.guardar(
        clienteId,
        { modalidades: [inicial, nueva] },
        user,
      );

      expect(getRow()).toMatchObject({
        tipo_modalidad: 'mixto',
        aplica_m10: inicial === 'modalidad_10' || nueva === 'modalidad_10',
        aplica_m40: inicial === 'modalidad_40' || nueva === 'modalidad_40',
        aplica_m40r: true,
      });
      expect(getRow().seguimientos).toHaveLength(2);
      expect(
        getRow().seguimientos.find((s: any) => s.modalidad === inicial),
      ).toEqual(seguimientoAnterior);
      expect(etapas[inicial]).toEqual(etapaAnterior);
      expect(etapas[nueva]).toMatchObject({
        estatus_id: 2,
        avance_porcentaje: 10,
      });
      expect(resultado.modalidades.map((m) => m.modalidad).sort()).toEqual(
        [inicial, nueva].sort(),
      );
      expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
      expect(db.etapas_tramite.update).not.toHaveBeenCalled();
      expect(db.modalidades_seguimiento.update).not.toHaveBeenCalled();
    },
  );

  it('rechaza selecciones incompatibles, duplicadas o vacías sin escribir', async () => {
    const { service, db } = fixture(['modalidad_10']);
    for (const modalidades of [
      [],
      ['modalidad_10', 'modalidad_40'],
      ['modalidad_10', 'modalidad_10'],
      ['modalidad_10', 'modalidad_40', 'modalidad_40_retroactiva'],
    ]) {
      await expect(
        service.guardar(clienteId, { modalidades } as any, user),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(db.modalidades_aplicacion.update).not.toHaveBeenCalled();
    expect(db.modalidades_seguimiento.createMany).not.toHaveBeenCalled();
  });

  it('actualiza estatus en etapas_tramite y crea historial', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = etapaRow('modalidad_10', 3);
    const res = await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 4 } as any,
      user,
    );
    expect(res.estatus.nombre).toBe('En proceso asesor');
    expect(etapas['modalidad_10'].estatus_id).toBe(4);
    expect(db.etapas_tramite_historial.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estatus_anterior_id: 3,
          estatus_nuevo_id: 4,
          cambiado_por: user.id,
        }),
      }),
    );
  });

  it('rechaza No aplica como estatus seleccionable', async () => {
    const { service } = fixture(['modalidad_10']);
    await expect(
      service.actualizar(
        clienteId,
        'modalidad_10',
        { estatus_id: 1 } as any,
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exige motivo_rechazo para Bloqueado y lo guarda', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    await expect(
      service.actualizar(
        clienteId,
        'modalidad_10',
        { estatus_id: 7 } as any,
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 7, motivo_rechazo: 'Falta documento' } as any,
      user,
    );
    expect(etapas['modalidad_10'].estatus_id).toBe(7);
    expect(db.etapas_tramite_historial.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ motivo_rechazo: 'Falta documento' }),
      }),
    );
  });

  it('rechaza avance previo fuera de rango al pasar a En proceso', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = {
      ...etapaRow('modalidad_10', 7),
      avance_porcentaje: 10,
    };
    await expect(
      service.actualizar(clienteId, 'modalidad_10', { estatus_id: 3 }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });

  it('conserva cita IMSS y salario al cambiar estatus', async () => {
    const { service, getRow } = fixture(['modalidad_10']);
    await service.actualizar(
      clienteId,
      'modalidad_10',
      {
        fecha_cita_imss: '2027-01-02',
        ultimo_salario_diario_registrado: '900.21',
      } as any,
      user,
    );
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 } as any,
      user,
    );
    const seg = getRow().seguimientos[0];
    expect(seg.fecha_cita_imss).toEqual(new Date('2027-01-02T00:00:00Z'));
    expect(seg.ultimo_salario_diario_registrado).toBe('900.21');
  });

  it('calcula estado general según reglas 4.0.5', () => {
    expect(estadoGeneral(['Cancelado', 'Cancelado'])).toBe('CANCELADO');
    expect(estadoGeneral(['Finalizado', 'Cancelado'])).toBe('FINALIZADO');
    expect(estadoGeneral(['Por iniciar', 'Por iniciar'])).toBe('PENDIENTE');
    expect(estadoGeneral(['Finalizado', 'En proceso asesor'])).toBe(
      'EN PROCESO',
    );
    expect(estadoGeneral(['Bloqueado', 'Por iniciar'])).toBe('EN PROCESO');
    expect(estadoGeneral([])).toBeNull();
  });

  it('rechaza modalidad no seleccionada', async () => {
    const { service } = fixture(['modalidad_10']);
    await expect(
      service.actualizar(
        clienteId,
        'modalidad_40',
        { estatus_id: 3 } as any,
        user,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('Regresión de fechas y zona horaria de Cancún', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-21T02:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('clasifica una cita IMSS de hoy correctamente en alertas', async () => {
    const { service, db, getRow } = fixture(['modalidad_10']);

    getRow().seguimientos[0].fecha_cita_imss = new Date('2026-11-20');

    db.avisos.findMany = jest.fn().mockResolvedValue([]);

    const resultado = await service.alertas({}, user);

    expect(resultado.zona_horaria).toBe('America/Cancun');
    expect(resultado.citas_imss).toHaveLength(1);

    expect(resultado.citas_imss[0]).toMatchObject({
      cliente_id: clienteId,
      modalidad: 'modalidad_10',
      clasificacion_fecha: 'hoy',
    });
  });

  it('clasifica un evento pendiente sin hora como hoy', async () => {
    const { service, db } = fixture(['modalidad_10']);

    db.eventos_agenda.findMany.mockResolvedValue([
      {
        id: 'evento-1',
        cliente_id: clienteId,
        fecha: new Date('2026-11-20'),
        hora: null,
        motivo: 'Cita de seguimiento',
        estatus: 'pendiente',
      },
    ]);

    const resultado = await service.agenda({}, user);

    expect(resultado.eventos).toHaveLength(1);
    expect(resultado.eventos[0].clasificacion).toBe('hoy');
  });

  it('clasifica un compromiso de modalidad como hoy', async () => {
    const { service, db } = fixture(['modalidad_10']);

    db.etapas_tramite.findMany.mockResolvedValue([
      {
        ...etapaRow('modalidad_10'),
        etapas_proceso: etapaProceso[5],
        fecha_compromiso: new Date('2026-11-20'),
      },
    ]);

    const resultado = await service.agenda({}, user);

    expect(resultado.compromisos).toHaveLength(1);

    expect(resultado.compromisos[0]).toMatchObject({
      modalidad: 'modalidad_10',
      clasificacion: 'hoy',
    });
  });
});

describe('Regresión de modalidades con estatus No aplica', () => {
  it('permite consultar una modalidad con estatus No aplica', async () => {
    const { service, etapas } = fixture(['modalidad_40']);

    etapas.modalidad_40 = etapaRow('modalidad_40', 1);

    const resultado = await service.findModalidades(clienteId, user);

    expect(resultado).not.toBeNull();

    expect(resultado?.modalidades).toEqual([
      expect.objectContaining({
        modalidad: 'modalidad_40',
        estatus: {
          id: 1,
          nombre: 'No aplica',
        },
      }),
    ]);

    expect(resultado?.estado_general).toBeNull();
  });

  it('no devuelve 409 en el listado por una modalidad No aplica', async () => {
    const { service, db, etapas, getRow } = fixture(['modalidad_40']);

    etapas.modalidad_40 = etapaRow('modalidad_40', 1);

    db.clientes.findMany.mockResolvedValue([
      {
        id: clienteId,
        modalidades_aplicacion: [getRow()],
      },
    ]);

    db.clientes.count.mockResolvedValue(1);

    const resultado = await service.findClientes(
      {
        page: 1,
        limit: 10,
        orden: 'nombre',
      },
      user,
    );

    expect(resultado.data).toHaveLength(1);

    expect(resultado.data[0].seguimiento.modalidades[0].estatus).toEqual({
      id: 1,
      nombre: 'No aplica',
    });

    expect(resultado.pagination.total).toBe(1);
  });

  it('conserva el estado general de una estrategia mixta', async () => {
    const { service, etapas } = fixture([
      'modalidad_40',
      'modalidad_40_retroactiva',
    ]);

    etapas.modalidad_40 = etapaRow('modalidad_40', 1);

    etapas.modalidad_40_retroactiva = etapaRow('modalidad_40_retroactiva', 6);

    const resultado = await service.findModalidades(clienteId, user);

    expect(resultado?.modalidades).toHaveLength(2);
    expect(resultado?.estado_general).toBe('FINALIZADO');
  });

  it('reconoce No aplica en los indicadores', async () => {
    const { service, etapas } = fixture(['modalidad_40']);

    etapas.modalidad_40 = etapaRow('modalidad_40', 1);

    const resultado = await service.indicadores(user);

    expect(resultado.total_clientes).toBe(1);
    expect(resultado.por_modalidad.modalidad_40).toBe(1);
    expect(resultado.por_estatus['No aplica']).toBe(1);
    expect(resultado.por_estatus.sin_estatus).toBeUndefined();
    expect(resultado.modalidades_concluidas).toBe(0);
  });
});

describe('Regresión del listado con varios clientes', () => {
  it('lista clientes normales junto con clientes en No aplica', async () => {
    const { service, db, etapas, getRow } = fixture(['modalidad_40']);

    const segundoClienteId = '33333333-3333-4333-8333-333333333333';

    etapas.modalidad_40 = etapaRow('modalidad_40', 1);

    const primeraAplicacion = structuredClone(getRow());

    const segundaAplicacion = {
      ...structuredClone(getRow()),
      id: 'app-2',
      cliente_id: segundoClienteId,
      diagnostico_id: 'diag-2',
      diagnostico_especializado: {
        cliente_id: segundoClienteId,
      },
    };

    db.clientes.findMany.mockResolvedValue([
      {
        id: clienteId,
        modalidades_aplicacion: [primeraAplicacion],
      },
      {
        id: segundoClienteId,
        modalidades_aplicacion: [segundaAplicacion],
      },
    ]);

    db.clientes.count.mockResolvedValue(2);

    db.etapas_tramite.findMany.mockImplementation(async ({ where }: any) => {
      if (where.cliente_id === clienteId) {
        return [structuredClone(etapas.modalidad_40)];
      }

      if (where.cliente_id === segundoClienteId) {
        return [
          {
            ...etapaRow('modalidad_40', 2),
            id: 'e40-2',
            cliente_id: segundoClienteId,
          },
        ];
      }

      return [];
    });

    const resultado = await service.findClientes(
      {
        page: 1,
        limit: 10,
        orden: 'nombre',
      },
      user,
    );

    expect(resultado.data).toHaveLength(2);
    expect(resultado.pagination.total).toBe(2);

    expect(resultado.data[0].seguimiento.modalidades[0].estatus.nombre).toBe(
      'No aplica',
    );

    expect(resultado.data[1].seguimiento.modalidades[0].estatus.nombre).toBe(
      'Por iniciar',
    );

    expect(resultado.data[0].seguimiento.estado_general).toBeNull();

    expect(resultado.data[1].seguimiento.estado_general).toBe('PENDIENTE');
  });
});

describe('Regresiones de autorización y persistencia', () => {
  it.each(['guardar', 'actualizar'] as const)(
    'rechaza cliente pausado en %s sin escribir',
    async (operacion) => {
      const { service, db } = fixture(['modalidad_10']);
      db.clientes.findFirst.mockResolvedValue({ id: clienteId, pausado: true });
      const resultado =
        operacion === 'guardar'
          ? service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user)
          : service.actualizar(
              clienteId,
              'modalidad_10',
              { estatus_id: 6 },
              user,
            );
      await expect(resultado).rejects.toBeInstanceOf(ConflictException);
      expect(db.modalidades_aplicacion.update).not.toHaveBeenCalled();
      expect(db.modalidades_aplicacion.create).not.toHaveBeenCalled();
      expect(db.modalidades_seguimiento.createMany).not.toHaveBeenCalled();
      expect(db.modalidades_seguimiento.update).not.toHaveBeenCalled();
      expect(db.etapas_tramite.update).not.toHaveBeenCalled();
      expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
    },
  );

  it('permite consultar un cliente pausado propio', async () => {
    const { service, db } = fixture(['modalidad_10']);
    db.clientes.findFirst.mockResolvedValue({ id: clienteId, pausado: true });
    expect(await service.findModalidades(clienteId, user)).not.toBeNull();
  });

  it('rechaza lectura y agenda de cliente ajeno antes de consultar datos', async () => {
    const { service, db } = fixture(['modalidad_10']);
    db.clientes.findFirst.mockResolvedValue(null);
    await expect(
      service.findModalidades(clienteId, user),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.agenda({ cliente_id: clienteId }, user),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientes.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: clienteId, asesor_id: user.id } }),
    );
    expect(db.modalidades_aplicacion.findMany).not.toHaveBeenCalled();
    expect(db.eventos_agenda.findMany).not.toHaveBeenCalled();
  });

  it('rechaza PUT y PATCH de cliente ajeno al fallar el bloqueo autorizado', async () => {
    const { service, db } = fixture(['modalidad_10']);
    db.$queryRaw.mockResolvedValue([]);
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.actualizar(clienteId, 'modalidad_10', { estatus_id: 6 }, user),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.modalidades_aplicacion.findMany).not.toHaveBeenCalled();
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
  });

  it('permite consultar ausencia de aplicación pero exige diagnóstico para crear', async () => {
    const { service, db } = fixture();
    db.diagnostico_especializado.findUnique.mockResolvedValue(null);
    expect(await service.findModalidades(clienteId, user)).toBeNull();
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.modalidades_aplicacion.create).not.toHaveBeenCalled();
  });

  it('detecta diagnóstico asociado a otro cliente', async () => {
    const { service, getRow } = fixture(['modalidad_10']);
    getRow().diagnostico_especializado.cliente_id = 'otro';
    await expect(
      service.findModalidades(clienteId, user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('detecta aplicaciones duplicadas', async () => {
    const { service, db, getRow } = fixture(['modalidad_10']);
    db.modalidades_aplicacion.findMany.mockResolvedValue([getRow(), getRow()]);
    await expect(
      service.findModalidades(clienteId, user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('repetir selección conserva los datos y marcas temporales', async () => {
    const { service, getRow, etapas } = fixture(['modalidad_10']);
    const antes = structuredClone(getRow());
    const etapaAntes = structuredClone(etapas);
    await service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user);
    expect(getRow()).toEqual(antes);
    expect(etapas).toEqual(etapaAntes);
  });

  it('propaga el error de persistencia sin continuar creando seguimientos', async () => {
    const { service, db } = fixture();
    const error = new Error('Fallo de persistencia');
    db.modalidades_aplicacion.create.mockRejectedValue(error);
    await expect(
      service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user),
    ).rejects.toBe(error);
    expect(db.modalidades_seguimiento.createMany).not.toHaveBeenCalled();
    expect(db.etapas_tramite.createMany).not.toHaveBeenCalled();
  });
});

describe('Regresiones de transiciones de etapas', () => {
  it('rechaza pasar directamente de Por iniciar a En proceso sin avance válido', async () => {
    const { service, db } = fixture(['modalidad_10']);
    await expect(
      service.actualizar(clienteId, 'modalidad_10', { estatus_id: 4 }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
  });

  it('registra la fecha local y avance 100 al finalizar', async () => {
    const { service, etapas } = fixture(['modalidad_10']);

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );

    expect(etapas.modalidad_10.fecha_completada).toEqual(
      new Date('2026-05-15T00:00:00.000Z'),
    );
    expect(etapas.modalidad_10.avance_porcentaje).toBe(100);
  });

  it('conserva la fecha al repetir el estatus Finalizado', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);

    const fechaAnterior = new Date('2026-05-10T00:00:00.000Z');

    etapas.modalidad_10 = {
      ...etapaRow('modalidad_10', 6),
      avance_porcentaje: 100,
      fecha_completada: fechaAnterior,
    };

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );

    expect(etapas.modalidad_10.fecha_completada).toEqual(fechaAnterior);
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });

  it('actualiza la fecha cuando una etapa vuelve a finalizar', async () => {
    const { service, etapas } = fixture(['modalidad_10']);

    etapas.modalidad_10 = {
      ...etapaRow('modalidad_10', 2),
      fecha_completada: new Date('2026-05-10T00:00:00.000Z'),
    };

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );

    expect(etapas.modalidad_10.fecha_completada).toEqual(
      new Date('2026-05-15T00:00:00.000Z'),
    );
    expect(etapas.modalidad_10.avance_porcentaje).toBe(100);
  });

  it('registra la fecha de Cancún al finalizar cerca de medianoche UTC', async () => {
    const { db, etapas } = fixture(['modalidad_10']);

    const reloj = {
      ahora: () => new Date('2026-05-16T02:00:00.000Z'),
    };

    const storage = {
      save: jest.fn(),
      get: jest.fn(),
      remove: jest.fn(),
    };

    const service = new ModalidadesService(db, storage as any, reloj as any);

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );

    expect(etapas.modalidad_10.fecha_completada).toEqual(
      new Date('2026-05-15T00:00:00.000Z'),
    );
  });

  it('conserva fecha de finalización al regresar a Por iniciar', async () => {
    const { service, etapas } = fixture(['modalidad_10']);
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );
    const fecha = etapas.modalidad_10.fecha_completada;
    expect(fecha).toBeInstanceOf(Date);
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 2 },
      user,
    );
    expect(etapas.modalidad_10.fecha_completada).toEqual(fecha);
    expect(etapas.modalidad_10.avance_porcentaje).toBe(10);
  });

  it('reactiva una etapa sin reabrir indiscriminadamente avisos', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = etapaRow('modalidad_10', 7);
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 4 },
      user,
    );
    expect(etapas.modalidad_10.reactivado_en).toBeInstanceOf(Date);
    expect(db.avisos.updateMany).not.toHaveBeenCalled();
  });

    it('no reabre avisos al modificar la fecha de cita IMSS', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);

    const compromiso = new Date('2026-05-20T00:00:00Z');
    etapas.modalidad_10.fecha_compromiso = compromiso;

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { fecha_cita_imss: '2026-05-25' },
      user,
    );

    expect(etapas.modalidad_10.fecha_compromiso).toEqual(compromiso);
    expect(db.avisos.updateMany).not.toHaveBeenCalled();
  });

  it('no reabre avisos al cambiar únicamente el estatus', async () => {
    const { service, db } = fixture(['modalidad_10']);

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 6 },
      user,
    );

    expect(db.avisos.updateMany).not.toHaveBeenCalled();
  });

  it('no reabre avisos al cambiar únicamente el avance', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = etapaRow('modalidad_10', 3);

    await service.actualizar(
      clienteId,
      'modalidad_10',
      { avance_porcentaje: 50 },
      user,
    );

    expect(etapas.modalidad_10.avance_porcentaje).toBe(50);
    expect(db.avisos.updateMany).not.toHaveBeenCalled();
  });

  it('no exige un nuevo motivo ni crea historial al repetir Bloqueado', async () => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = {
      ...etapaRow('modalidad_10', 7),
      motivo_rechazo: 'Motivo previo',
    };
    await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 7 },
      user,
    );
    expect(etapas.modalidad_10.motivo_rechazo).toBe('Motivo previo');
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });
});

it.each([-1, 101, 20.5])(
  'rechaza avance inválido %s sin modificar la etapa',
  async (avance) => {
    const { service, db, etapas } = fixture(['modalidad_10']);
    etapas.modalidad_10 = etapaRow('modalidad_10', 3);

    const anterior = structuredClone(etapas.modalidad_10);

    await expect(
      service.actualizar(
        clienteId,
        'modalidad_10',
        { avance_porcentaje: avance },
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(etapas.modalidad_10).toEqual(anterior);
    expect(db.etapas_tramite.update).not.toHaveBeenCalled();
    expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
  },
);

describe.each([3, 4, 5])('Reglas de avance para estatus %s', (estatusId) => {
  it.each([19, 91])(
    'rechaza avance fuera del rango permitido: %s',
    async (avance) => {
      const { service, db, etapas } = fixture(['modalidad_10']);
      etapas.modalidad_10 = etapaRow('modalidad_10', estatusId);

      const anterior = structuredClone(etapas.modalidad_10);

      await expect(
        service.actualizar(
          clienteId,
          'modalidad_10',
          { avance_porcentaje: avance },
          user,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(etapas.modalidad_10).toEqual(anterior);
      expect(db.etapas_tramite.update).not.toHaveBeenCalled();
      expect(db.etapas_tramite_historial.create).not.toHaveBeenCalled();
    },
  );

  it.each([20, 90])(
    'acepta avance en el límite permitido: %s',
    async (avance) => {
      const { service, etapas } = fixture(['modalidad_10']);
      etapas.modalidad_10 = etapaRow('modalidad_10', estatusId);

      const resultado = await service.actualizar(
        clienteId,
        'modalidad_10',
        { avance_porcentaje: avance },
        user,
      );

      expect(resultado.avance_porcentaje).toBe(avance);
      expect(etapas.modalidad_10.avance_porcentaje).toBe(avance);
      expect(etapas.modalidad_10.estatus_id).toBe(estatusId);
    },
  );
});

describe('Cobertura de agenda, alertas, indicadores y filtros', () => {
  it('limita agenda al asesor y cliente y no atribuye eventos a modalidades', async () => {
    const { service, db } = fixture(['modalidad_10']);
    db.eventos_agenda.findMany.mockResolvedValue([
      {
        id: 'evento',
        cliente_id: clienteId,
        fecha: new Date('2026-05-15'),
        hora: null,
        estatus: 'pendiente',
      },
    ]);
    const resultado = await service.agenda({ cliente_id: clienteId }, user);
    expect(resultado.eventos[0].modalidad).toBeNull();
    expect(db.eventos_agenda.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          asesor_id: user.id,
          clientes: expect.objectContaining({
            id: clienteId,
            asesor_id: user.id,
          }),
        }),
      }),
    );
  });

  it('solo incluye compromisos de etapas seleccionadas con nombre correcto', async () => {
    const { service, db } = fixture(['modalidad_10']);
    const base = {
      ...etapaRow('modalidad_10'),
      fecha_compromiso: new Date('2026-05-15'),
    };
    db.etapas_tramite.findMany.mockResolvedValue([
      { ...base, etapas_proceso: etapaProceso[5] },
      {
        ...base,
        id: 'incorrecta',
        etapas_proceso: { ...etapaProceso[5], nombre: 'Otra etapa' },
      },
      { ...base, id: 'no-seleccionada', etapas_proceso: etapaProceso[6] },
    ]);
    const resultado = await service.agenda({}, user);
    expect(resultado.compromisos.map((e) => e.id)).toEqual([base.id]);
  });

  it.each(['cumplido', 'reagendado', 'cancelado'])(
    'no clasifica evento %s como vencido',
    async (estatus) => {
      const { service, db } = fixture(['modalidad_10']);
      db.eventos_agenda.findMany.mockResolvedValue([
        {
          id: 'evento',
          cliente_id: clienteId,
          fecha: new Date('2020-01-01'),
          hora: null,
          estatus,
        },
      ]);
      const resultado = await service.agenda({}, user);
      expect(resultado.eventos[0].clasificacion).toBeNull();
    },
  );

  it('consulta avisos no atendidos de referencias autorizadas y sin asociación ambigua', async () => {
    const { service, db } = fixture(['modalidad_10']);
    db.eventos_agenda.findMany.mockResolvedValue([
      {
        id: 'evento',
        cliente_id: clienteId,
        fecha: new Date('2020-01-01'),
        hora: null,
        estatus: 'pendiente',
      },
    ]);
    db.etapas_tramite.findMany.mockResolvedValue([
      {
        ...etapaRow('modalidad_10'),
        etapas_proceso: etapaProceso[5],
        fecha_compromiso: new Date('2020-01-01'),
      },
    ]);
    db.avisos.findMany.mockResolvedValue([
      {
        id: 'aviso',
        fecha_alerta: new Date('2020-01-01'),
        evento_id: 'evento',
        etapa_tramite_id: null,
        atendido: false,
      },
    ]);
    const resultado = await service.alertas({}, user);
    expect(db.avisos.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          atendido: false,
          OR: [
            { evento_id: { in: ['evento'] }, etapa_tramite_id: null },
            { etapa_tramite_id: { in: ['e10'] }, evento_id: null },
          ],
        },
      }),
    );
    expect(resultado.avisos[0].vigente).toBe(true);
  });

  it('cuenta una estrategia mixta como un cliente y dos modalidades', async () => {
    const { service, etapas } = fixture([
      'modalidad_10',
      'modalidad_40_retroactiva',
    ]);
    etapas.modalidad_10 = etapaRow('modalidad_10', 6);
    const resultado = await service.indicadores(user);
    expect(resultado).toMatchObject({
      total_clientes: 1,
      estrategias_mixtas: 1,
      modalidades_concluidas: 1,
      por_modalidad: {
        modalidad_10: 1,
        modalidad_40: 0,
        modalidad_40_retroactiva: 1,
      },
    });
  });

  it('aplica estatus y fecha a la misma modalidad en cada rama del filtro', async () => {
    const { service, db } = fixture();
    await service.findClientes(
      {
        page: 1,
        limit: 10,
        orden: 'nombre',
        estatus_id: 4,
        fecha_desde: '2026-05-01',
        fecha_hasta: '2026-05-31',
      },
      user,
    );
    const ramas =
      db.clientes.findMany.mock.calls[0][0].where.modalidades_aplicacion.some
        .OR;
    expect(ramas).toHaveLength(3);
    for (const [flag, modalidad, paso] of [
      ['aplica_m10', 'modalidad_10', 5],
      ['aplica_m40', 'modalidad_40', 6],
      ['aplica_m40r', 'modalidad_40_retroactiva', 7],
    ] as const) {
      expect(ramas).toContainEqual(
        expect.objectContaining({
          [flag]: true,
          clientes: {
            etapas_tramite: {
              some: {
                estatus_id: 4,
                etapas_proceso: {
                  numero_paso: paso,
                  nombre: etapaProceso[paso].nombre,
                },
              },
            },
          },
          seguimientos: {
            some: {
              modalidad,
              fecha_cita_imss: {
                gte: new Date('2026-05-01'),
                lte: new Date('2026-05-31'),
              },
            },
          },
        }),
      );
    }
  });

  it('rechaza intervalos invertidos en listado y agenda', async () => {
    const { service, db } = fixture();
    const rango = { fecha_desde: '2026-05-31', fecha_hasta: '2026-05-01' };
    await expect(
      service.findClientes(
        { ...rango, page: 1, limit: 10, orden: 'nombre' },
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.agenda(rango, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.clientes.findMany).not.toHaveBeenCalled();
    expect(db.eventos_agenda.findMany).not.toHaveBeenCalled();
  });
});
