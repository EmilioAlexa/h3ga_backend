import { BadRequestException, NotFoundException } from '@nestjs/common';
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
      findFirst: jest.fn().mockResolvedValue({ id: clienteId }),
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
    avisos: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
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

  it('retira una modalidad sin perder su seguimiento ni su etapa', async () => {
    const { service, getRow, etapas } = fixture([
      'modalidad_10',
      'modalidad_40_retroactiva',
    ]);
    const anterior = structuredClone(getRow().seguimientos);
    const etapaAnterior = structuredClone(etapas['modalidad_40_retroactiva']);
    const res = await service.guardar(
      clienteId,
      { modalidades: ['modalidad_10'] },
      user,
    );
    expect(res.modalidades.map((m) => m.modalidad)).toEqual(['modalidad_10']);
    expect(getRow()).toMatchObject({
      aplica_m10: true,
      aplica_m40: false,
      aplica_m40r: false,
      tipo_modalidad: 'modalidad_10',
    });
    expect(getRow().seguimientos).toEqual(anterior);
    expect(etapas['modalidad_40_retroactiva']).toEqual(etapaAnterior);
    await expect(
      service.actualizar(
        clienteId,
        'modalidad_40_retroactiva',
        { estatus_id: 4 },
        user,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sustituye M10 por M40 y crea solamente el seguimiento faltante', async () => {
    const { service, getRow } = fixture(['modalidad_10']);
    const res = await service.guardar(
      clienteId,
      { modalidades: ['modalidad_40'] },
      user,
    );
    expect(res.modalidades.map((m) => m.modalidad)).toEqual(['modalidad_40']);
    expect(getRow()).toMatchObject({
      aplica_m10: false,
      aplica_m40: true,
      aplica_m40r: false,
      tipo_modalidad: 'modalidad_40',
    });
    expect(getRow().seguimientos.map((s: any) => s.modalidad)).toEqual([
      'modalidad_10',
      'modalidad_40',
    ]);
  });

  it('reasigna una modalidad retirada conservando cita, salario y estatus', async () => {
    const { service, getRow } = fixture([
      'modalidad_10',
      'modalidad_40_retroactiva',
    ]);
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
    const anterior = structuredClone(
      getRow().seguimientos.find(
        (s: any) => s.modalidad === 'modalidad_40_retroactiva',
      ),
    );
    await service.guardar(clienteId, { modalidades: ['modalidad_10'] }, user);
    const res = await service.guardar(
      clienteId,
      { modalidades: ['modalidad_10', 'modalidad_40_retroactiva'] },
      user,
    );
    expect(getRow().seguimientos).toHaveLength(2);
    expect(
      getRow().seguimientos.find(
        (s: any) => s.modalidad === 'modalidad_40_retroactiva',
      ),
    ).toEqual(anterior);
    expect(
      res.modalidades.find((m) => m.modalidad === 'modalidad_40_retroactiva')
        ?.estatus.id,
    ).toBe(4);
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
          estatus_anterior_id: 2,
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

  it('usa avance_min del catálogo al pasar a En proceso con avance previo fuera de rango', async () => {
    const { service, etapas } = fixture(['modalidad_10']);
    etapas['modalidad_10'].estatus_id = 7;
    etapas['modalidad_10'].avance_porcentaje = 10;
    etapas['modalidad_10'].estatus_tramite = {
      id: 7,
      nombre: 'Bloqueado',
      categoria: 'bloqueado',
    };
    const res = await service.actualizar(
      clienteId,
      'modalidad_10',
      { estatus_id: 3 } as any,
      user,
    );
    expect(res.avance_porcentaje).toBe(20);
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
