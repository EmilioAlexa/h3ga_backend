import { Prisma } from '../../generated/prisma/client';
import { alertaDe, reabrirAvisoAtendido } from './alerta';

const ID = '11111111-1111-4111-8111-111111111111';

describe('alertaDe', () => {
  it('es la medianoche de Cancún del día (fecha − 2 días)', () => {
    const sql = alertaDe(Prisma.raw('et.fecha_compromiso'));
    expect(sql.sql).toBe("(CAST(et.fecha_compromiso - 2 AS timestamp) AT TIME ZONE 'America/Cancun')");
    expect(sql.values).toEqual([]);
  });
});

describe('reabrirAvisoAtendido', () => {
  const ejecutor = (filas = 1) => ({ $executeRaw: jest.fn().mockResolvedValue(filas) });

  it('para una etapa actualiza por etapa_tramite_id, solo el aviso atendido de la fecha de alerta nueva', async () => {
    const db = ejecutor(1);
    const reabiertos = await reabrirAvisoAtendido(db, { etapaTramiteId: ID }, '2026-11-12');
    expect(reabiertos).toBe(1);
    const sql: Prisma.Sql = db.$executeRaw.mock.calls[0][0];
    expect(sql.sql).toContain('SET atendido = false, atendido_por = NULL, fecha_atencion = NULL');
    expect(sql.sql).toContain('WHERE etapa_tramite_id = ?::uuid');
    expect(sql.sql).toContain("fecha_alerta = (CAST(CAST(? AS date) - 2 AS timestamp) AT TIME ZONE 'America/Cancun')");
    expect(sql.sql).toContain('AND atendido = true');
    expect(sql.values).toEqual([ID, '2026-11-12']);
  });

  it('para un evento actualiza por evento_id', async () => {
    const db = ejecutor(0);
    expect(await reabrirAvisoAtendido(db, { eventoId: ID }, '2026-11-12')).toBe(0);
    const sql: Prisma.Sql = db.$executeRaw.mock.calls[0][0];
    expect(sql.sql).toContain('WHERE evento_id = ?::uuid');
    expect(sql.sql).not.toContain('etapa_tramite_id');
    expect(sql.values).toEqual([ID, '2026-11-12']);
  });

  it('los valores viajan como parámetros, no en el texto SQL', async () => {
    const db = ejecutor();
    await reabrirAvisoAtendido(db, { eventoId: "x'; DROP TABLE avisos;--" }, "2026-11-12'; DROP TABLE avisos;--");
    const sql: Prisma.Sql = db.$executeRaw.mock.calls[0][0];
    expect(sql.sql).not.toContain('DROP');
    expect(sql.values).toHaveLength(2);
  });
});
