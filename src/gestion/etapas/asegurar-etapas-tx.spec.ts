import { Reloj } from '../../common/fechas';
import { EtapasService } from './etapas.service';

const CLIENTE = '44444444-4444-4444-8444-444444444444';

// asegurarEtapasDeCliente(clienteId, tx?): con la transacción usa solo el cliente de la transacción; sin ella, la
// conexión normal, igual que antes del cambio.
function cliente(creadas = 16) {
  return {
    etapas_proceso: { findMany: jest.fn().mockResolvedValue(Array.from({ length: 16 }, (_, i) => ({ id: i + 1 }))) },
    estatus_tramite: { findFirst: jest.fn().mockResolvedValue({ id: 2, avance_porcentaje_fijo: 10 }) },
    etapas_tramite: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: creadas }) },
  };
}

describe('EtapasService.asegurarEtapasDeCliente con transacción opcional', () => {
  it('con tx lee y escribe solo por la transacción y no toca la conexión normal', async () => {
    const prisma = cliente();
    const tx = cliente();
    const service = new EtapasService(prisma as never, new Reloj());
    expect(await service.asegurarEtapasDeCliente(CLIENTE, tx as never)).toBe(16);
    expect(tx.etapas_tramite.createMany).toHaveBeenCalledTimes(1);
    expect(tx.etapas_tramite.createMany.mock.calls[0][0].data).toHaveLength(16);
    for (const tabla of [prisma.etapas_proceso, prisma.estatus_tramite, prisma.etapas_tramite]) {
      for (const metodo of Object.values(tabla)) expect(metodo).not.toHaveBeenCalled();
    }
  });

  it('sin tx se comporta como siempre: usa la conexión normal', async () => {
    const prisma = cliente();
    const service = new EtapasService(prisma as never, new Reloj());
    expect(await service.asegurarEtapasDeCliente(CLIENTE)).toBe(16);
    expect(prisma.etapas_tramite.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.etapas_tramite.createMany.mock.calls[0][0].skipDuplicates).toBe(true);
  });

  it('con tx sigue siendo idempotente: si ya existen las 16 no crea nada', async () => {
    const tx = cliente();
    tx.etapas_tramite.findMany.mockResolvedValue(Array.from({ length: 16 }, (_, i) => ({ etapa_id: i + 1 })));
    const service = new EtapasService(cliente() as never, new Reloj());
    expect(await service.asegurarEtapasDeCliente(CLIENTE, tx as never)).toBe(0);
    expect(tx.etapas_tramite.createMany).not.toHaveBeenCalled();
  });
});
