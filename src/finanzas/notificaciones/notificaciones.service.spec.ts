import { ForbiddenException } from '@nestjs/common';
import { NotificacionesService } from './notificaciones.service';

function boundValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(boundValues);
  if (value && typeof value === 'object') {
    const sql = value as { values?: unknown[] };
    return Array.isArray(sql.values) ? sql.values.flatMap(boundValues) : [];
  }
  return [value];
}

describe('NotificacionesService', () => {
  const query = jest.fn().mockResolvedValue([]);
  const service = new NotificacionesService({ $queryRaw: query } as never);

  beforeEach(() => query.mockClear());

  it('notifies administrators about financial review and final authorization', async () => {
    await service.list({ id: 'admin-id', roles: { nombre: 'administrador' } });
    const values = query.mock.calls[0].flatMap(boundValues);
    expect(values).toEqual(expect.arrayContaining([
      'Pendiente de revisión financiera',
      'Pendiente de autorización',
      'revision_financiera',
      'autorizacion_final',
    ]));
  });

  it('limits financial administrators to financial review notices', async () => {
    await service.list({ id: 'finance-id', roles: { nombre: 'administrador financiero' } });
    const values = query.mock.calls[0].flatMap(boundValues);
    expect(values).toContain('Pendiente de revisión financiera');
    expect(values).not.toContain('Pendiente de autorización');
  });

  it('limits advisors to rejected payments and their existing portfolio filter', async () => {
    await service.list({ id: 'advisor-id', roles: { nombre: 'asesor' } });
    const values = query.mock.calls[0].flatMap(boundValues);
    expect(values).toContain('Rechazado');
    expect(values).toContain('advisor-id');
    expect(values).not.toContain('Pendiente de revisión financiera');
  });

  it('does not allow unrelated roles to query notifications', async () => {
    expect(() => service.list({ id: 'other-id', roles: { nombre: 'capturista' } }))
      .toThrow(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
});
