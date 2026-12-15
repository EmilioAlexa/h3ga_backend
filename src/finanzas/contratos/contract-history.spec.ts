import { ContractHistory } from './contract-history';
const id = '11111111-1111-4111-8111-111111111111';
const actor = (nombre: string) => ({
  id: 'reader',
  activo: true,
  roles: { nombre },
});
describe('contract history: scoped read, safe presentation and no financial side effects', () => {
  let db: any;
  beforeEach(() => {
    db = {
      $queryRaw: jest.fn().mockResolvedValue([{ disponible: true }]),
      contratos: { findFirst: jest.fn().mockResolvedValue({ id }) },
      historial_estados_contrato: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's',
            fecha_cambio: new Date('2026-12-10T15:00:00Z'),
            motivo: 'Motivo administrativo',
            estado_anterior: { nombre: 'Activo' },
            estado_nuevo: { nombre: 'Finalizado' },
            usuarios: { nombre: 'Operador', apellido_paterno: 'Prueba' },
          },
        ]),
      },
      historial_correcciones_contrato: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'f',
            fecha_cambio: new Date('2026-12-10T16:00:00Z'),
            motivo: 'Seguimiento',
            usuarios: { nombre: 'Operador', apellido_paterno: 'Prueba' },
            cambios: {
              'seguimiento_apd.modalidad_apd_id': { anterior: 1, nuevo: 2 },
              'seguimiento_apd.porcentaje_cobro': {
                anterior: null,
                nuevo: '0.00',
              },
              secreto: { anterior: 'privado', nuevo: { token: 'privado' } },
            },
          },
          {
            id: 'c',
            fecha_cambio: new Date('2026-12-10T14:00:00Z'),
            motivo: 'Condiciones',
            usuarios: { nombre: 'Operador' },
            cambios: {
              plazo_indefinido: { anterior: true, nuevo: false },
              monto_mensual: { anterior: null, nuevo: '0.00' },
            },
          },
        ]),
      },
    };
  });
  it.each(['administrador', 'administrador financiero'])(
    'returns chronological, labelled history for %s',
    async (role) => {
      const response = await new ContractHistory(db).get(id, actor(role));
      expect(response.data.map((r) => r.tipo)).toEqual([
        'Actualización de seguimiento',
        'Cambio de estado',
        'Corrección de condiciones',
      ]);
      expect(response.data[0].responsable).toBe('Operador Prueba');
      expect(response.data[0].cambios).toEqual([
        { campo: 'Modalidad APD' },
        { campo: 'Porcentaje acordado', anterior: null, nuevo: '0.00' },
      ]);
      expect(response.data[2].cambios).toContainEqual({
        campo: 'Plazo indefinido',
        anterior: true,
        nuevo: false,
      });
      for (const table of [
        'historial_estados_contrato',
        'historial_correcciones_contrato',
      ])
        expect(db[table].findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { contrato_id: id } }),
        );
      expect(JSON.stringify(response)).not.toMatch(
        /privado|token|solicitud_id|huella|reader/,
      );
    },
  );
  it('redacts other users, reasons and detailed values for an advisor', async () => {
    const result = await new ContractHistory(db).get(id, actor('asesor'));
    expect(db.contratos.findFirst).toHaveBeenCalledWith({
      where: { id, asesor_id: 'reader' },
      select: { id: true },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /Operador|Motivo administrativo|privado/,
    );
    expect(
      result.data
        .flatMap((r) => r.cambios)
        .every((c) => !('anterior' in c) && !('nuevo' in c)),
    ).toBe(true);
    expect(
      result.data.every(
        (r) => r.responsable === 'Administración' && r.motivo === null,
      ),
    ).toBe(true);
    expect(
      db.historial_correcciones_contrato.findMany.mock.calls[0][0].select
        .usuarios,
    ).toBeUndefined();
  });
  it('checks ownership before querying history, including missing contracts', async () => {
    db.contratos.findFirst.mockResolvedValue(null);
    await expect(
      new ContractHistory(db).get(id, actor('asesor')),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.historial_estados_contrato.findMany).not.toHaveBeenCalled();
  });
  it('rejects inactive and unauthorized roles', async () => {
    for (const user of [
      { ...actor('administrador'), activo: false },
      actor('auxiliar administrativo'),
    ])
      await expect(new ContractHistory(db).get(id, user)).rejects.toMatchObject(
        { status: 403 },
      );
    expect(db.contratos.findFirst).not.toHaveBeenCalled();
  });
  it('distinguishes unavailable schema from a real empty audit', async () => {
    db.$queryRaw.mockResolvedValue([{ disponible: false }]);
    await expect(
      new ContractHistory(db).get(id, actor('administrador')),
    ).rejects.toMatchObject({ status: 503 });
    expect(db.historial_estados_contrato.findMany).not.toHaveBeenCalled();
    db.$queryRaw.mockResolvedValue([{ disponible: true }]);
    db.historial_estados_contrato.findMany.mockResolvedValue([]);
    db.historial_correcciones_contrato.findMany.mockResolvedValue([]);
    await expect(
      new ContractHistory(db).get(id, actor('administrador')),
    ).resolves.toEqual({ data: [] });
  });
});
