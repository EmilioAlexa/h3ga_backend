import { ValidationPipe } from '@nestjs/common';
import { QueryClientesDto } from './query-clientes.dto';
import { filtrosIngreso } from './filtros-ingreso.dto';
import { QueryAsignacionesDto } from '../../gestion/gestion-auxiliares/dto/query-asignaciones.dto';

describe('Filtros de ingreso', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  it.each([QueryClientesDto, QueryAsignacionesDto])('valida fechas reales, formato e identificador en %s', async (metatype) => {
    const metadata = { type: 'query' as const, metatype };
    await expect(pipe.transform({ fecha_desde: '2026-02-30' }, metadata)).rejects.toThrow();
    await expect(pipe.transform({ fecha_hasta: '2026-01-01T00:00:00Z' }, metadata)).rejects.toThrow();
    await expect(pipe.transform({ afore_id: '0' }, metadata)).rejects.toThrow();
    expect(await pipe.transform({ afore_id: '5', fecha_desde: '2026-01-01' }, metadata)).toMatchObject({ afore_id: 5, fecha_desde: '2026-01-01' });
  });
  it('rechaza rangos invertidos y usa límites civiles inclusivos', () => {
    expect(() => filtrosIngreso({ fecha_desde: '2026-02-01', fecha_hasta: '2026-01-01' })).toThrow();
    expect(filtrosIngreso({ afore_id: 3, fecha_desde: '2026-01-01', fecha_hasta: '2026-01-31' })).toEqual({ afore_id: 3, fecha_ingreso: { gte: new Date('2026-01-01T00:00:00Z'), lte: new Date('2026-01-31T00:00:00Z') } });
    expect(filtrosIngreso({ fecha_desde: '2026-01-01' })).toEqual({ fecha_ingreso: { gte: new Date('2026-01-01T00:00:00Z') } });
    expect(filtrosIngreso({ fecha_hasta: '2026-01-31' })).toEqual({ fecha_ingreso: { lte: new Date('2026-01-31T00:00:00Z') } });
  });
});
