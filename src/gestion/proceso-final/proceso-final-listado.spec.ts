import { ProcesoFinalService } from './proceso-final.service';
import { PrismaService } from '../../database/prisma.service';
import { QueryProcesoFinalClientesDto } from './dto/query-proceso-final-clientes.dto';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };

describe('Proceso Final — listado y progreso', () => {
  it('busca nombre completo y calcula el progreso con todas las etapas aunque haya filtros', async () => {
    const findMany = jest.fn().mockResolvedValue([{
      id: '22222222-2222-4222-8222-222222222222', nombre: 'Paco Luis', apellido_paterno: 'Castro', apellido_materno: 'Martínez',
      etapas_tramite: [
        { avance_porcentaje: 20, fecha_compromiso: null, estatus_tramite: { categoria: 'en_proceso' } },
        { avance_porcentaje: 80, fecha_compromiso: null, estatus_tramite: { categoria: 'en_proceso' } },
      ],
    }]);
    const service = new ProcesoFinalService({ clientes: { findMany } } as unknown as PrismaService);
    const query = Object.assign(new QueryProcesoFinalClientesDto(), { q: 'Paco Luis Castro', etapa_paso: 8, estatus_id: 3 });
    const result = await service.findClientes(query, asesor);
    expect(result.data[0].avance_porcentaje).toBe(50);
    const args = findMany.mock.calls[0][0];
    expect(args.where.etapas_tramite.some).toEqual({ etapas_proceso: { numero_paso: 8 }, estatus_id: 3 });
    expect(args.where.AND).toHaveLength(3);
    expect(args.select.etapas_tramite.where).toEqual({ etapas_proceso: { numero_paso: { gte: 8, lte: 14 } } });
  });
});
