import { ProcesoFinalService } from './proceso-final.service';
import { PrismaService } from '../../database/prisma.service';
import { QueryProcesoFinalClientesDto } from './dto/query-proceso-final-clientes.dto';

const asesor = { id: '11111111-1111-4111-8111-111111111111', roles: { nombre: 'asesor' } };

describe('Proceso Final - listado y progreso', () => {
  it('busca nombre completo y calcula el progreso con todas las etapas aunque haya filtros', async () => {
    const findMany = jest.fn().mockResolvedValue([{
      id: '22222222-2222-4222-8222-222222222222', nombre: 'Paco Luis', apellido_paterno: 'Castro', apellido_materno: 'Martínez', fecha_ingreso: null,
      etapas_tramite: [
        { avance_porcentaje: 20, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } },
        { avance_porcentaje: 80, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { numero_paso: 9, nombre: 'Unificación AFORE' } },
      ],
    }]);
    const service = new ProcesoFinalService({ clientes: { findMany } } as unknown as PrismaService);
    const query = Object.assign(new QueryProcesoFinalClientesDto(), { q: 'Paco Luis Castro', etapa_paso: 8, estatus_id: 3 });
    const result = await service.findClientes(query, asesor);
    expect(result.data[0].avance_porcentaje).toBe(50);
    const args = findMany.mock.calls[0][0];
    expect(args.where.etapas_tramite.some.etapas_proceso).toEqual({ numero_paso: 8 });
    expect(args.where.etapas_tramite.some.estatus_id).toBe(3);
    expect(args.where.etapas_tramite.some.estatus_tramite).toEqual({ is: { categoria: { not: 'no_aplica' } } });
    expect(args.where.AND).toHaveLength(3);
    expect(args.select.etapas_tramite.where).toEqual({ etapas_proceso: { numero_paso: { gte: 8, lte: 14 } } });
  });
});
