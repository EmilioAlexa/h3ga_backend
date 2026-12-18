import { BadRequestException } from '@nestjs/common';
import { ProcesoFinalService } from './proceso-final.service';

describe('ProcesoFinalService', () => {
  const prisma: any = {
    clientes: { findMany: jest.fn(), findFirst: jest.fn() },
    etapas_tramite: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn(), update: jest.fn() },
    estatus_tramite: { findUnique: jest.fn() },
    etapas_tramite_historial: { create: jest.fn() },
    contratos: { findMany: jest.fn() },
    pagos: { findMany: jest.fn() },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  const service = new ProcesoFinalService(prisma, { ahora: () => new Date('2026-12-16T12:00:00Z') } as any);
  const asesor = { id: 'a1', roles: { nombre: 'asesor' } } as any;

  beforeEach(() => jest.clearAllMocks());

  it('ordena listado por fecha_ingreso recientes/antiguos con nulls al final y paginación estable', async () => {
    prisma.clientes.findMany.mockResolvedValue([
      { id: 'c1', nombre: 'Ana', apellido_paterno: 'Zeta', apellido_materno: null, fecha_ingreso: new Date('2026-01-01'), etapas_tramite: [{ avance_porcentaje: 10, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'por_iniciar' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
      { id: 'c2', nombre: 'Beto', apellido_paterno: 'Alfa', apellido_materno: null, fecha_ingreso: new Date('2026-03-01'), etapas_tramite: [{ avance_porcentaje: 10, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'por_iniciar' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
      { id: 'c3', nombre: 'Caro', apellido_paterno: 'Beta', apellido_materno: null, fecha_ingreso: null, etapas_tramite: [{ avance_porcentaje: 10, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'por_iniciar' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
    ]);
    const recientes: any = await service.findClientes({ page: 1, limit: 10, orden: 'recientes' } as any, asesor);
    expect(recientes.data.map((c: any) => c.cliente_id)).toEqual(['c2', 'c1', 'c3']);
    const antiguos: any = await service.findClientes({ page: 1, limit: 10, orden: 'antiguos' } as any, asesor);
    expect(antiguos.data.map((c: any) => c.cliente_id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('filtra por estado general del Proceso Final antes de paginar (RF-35)', async () => {
    prisma.clientes.findMany.mockResolvedValue([
      { id: 'c1', nombre: 'Ana', apellido_paterno: 'A', apellido_materno: null, fecha_ingreso: new Date('2026-01-01'), etapas_tramite: [{ avance_porcentaje: 10, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 2, nombre: 'Por iniciar', categoria: 'por_iniciar' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
      { id: 'c2', nombre: 'Beto', apellido_paterno: 'B', apellido_materno: null, fecha_ingreso: new Date('2026-01-02'), etapas_tramite: [{ avance_porcentaje: 100, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 6, nombre: 'Finalizado', categoria: 'completado' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
      { id: 'c3', nombre: 'Caro', apellido_paterno: 'C', apellido_materno: null, fecha_ingreso: new Date('2026-01-03'), etapas_tramite: [{ avance_porcentaje: 30, fecha_compromiso: null, actualizado_el: null, estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja Modalidad 40' } }] },
    ]);
    const result: any = await service.findClientes({ page: 1, limit: 10, orden: 'nombre', estado: 'Finalizado' } as any, asesor);
    expect(result.pagination.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].cliente_id).toBe('c2');
    expect(result.data[0].estado).toBe('Finalizado');
  });

  it('al reabrir etapa finalizada limpia fecha_completada', async () => {
    prisma.clientes.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.etapas_tramite.findFirst.mockResolvedValue({
      id: 'e1', cliente_id: 'c1', estatus_id: 6, avance_porcentaje: 100, fecha_compromiso: null, fecha_completada: new Date('2026-01-01'), motivo_rechazo: null,
      estatus_tramite: { id: 6, nombre: 'Finalizado', categoria: 'completado' },
      etapas_proceso: { id: 8, numero_paso: 8, nombre: 'Baja Modalidad 40' },
    });
    prisma.estatus_tramite.findUnique.mockResolvedValue({ id: 3, nombre: 'En proceso', categoria: 'en_proceso' });
    const tx = {
      etapas_tramite: { update: jest.fn().mockResolvedValue({ id: 'e1' }) },
      etapas_tramite_historial: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: any) => cb(tx));
    await service.updateEtapa('c1', 'e1', { estatus_id: 3, avance_porcentaje: 30 } as any, asesor);
    const data = tx.etapas_tramite.update.mock.calls[0][0].data;
    expect(data.fecha_completada).toBeNull();
    expect(data.avance_porcentaje).toBe(30);
  });

  it('calcula indicadores generales con reglas de PF', async () => {
    prisma.etapas_tramite.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1);
    prisma.etapas_tramite.findMany
      .mockResolvedValueOnce([{ id: 'v1', fecha_compromiso: new Date('2026-12-10') }, { id: 'v2', fecha_compromiso: new Date('2026-12-20') }])
      .mockResolvedValueOnce([{ cliente_id: 'c1', fecha_compromiso: new Date('2026-12-20') }, { cliente_id: 'c1', fecha_compromiso: new Date('2026-12-22') }, { cliente_id: 'c2', fecha_compromiso: new Date('2026-12-10') }]);

    const result = await service.findIndicadores(asesor);
    expect(result).toEqual({
      etapas_por_iniciar: 3,
      etapas_en_proceso: 2,
      etapas_finalizadas: 4,
      etapas_restringidas: 1,
      etapas_con_acciones_vencidas: 1,
      clientes_con_compromisos_programados: 1,
    });
  });

  it('al marcar finalizado fuerza avance 100 y fecha completada', async () => {
    prisma.clientes.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.etapas_tramite.findFirst.mockResolvedValue({
      id: 'e1', cliente_id: 'c1', estatus_id: 3, avance_porcentaje: 50, fecha_compromiso: null, motivo_rechazo: null,
      estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' },
      etapas_proceso: { id: 8, numero_paso: 8, nombre: 'Baja Modalidad 40' },
    });
    prisma.estatus_tramite.findUnique.mockResolvedValue({ id: 6, nombre: 'Finalizado', categoria: 'completado' });
    const tx = {
      etapas_tramite: { update: jest.fn().mockResolvedValue({ id: 'e1' }) },
      etapas_tramite_historial: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementationOnce(async (cb: any) => cb(tx));

    await service.updateEtapa('c1', 'e1', { estatus_id: 6, avance_porcentaje: 20 } as any, asesor);
    expect(tx.etapas_tramite.update).toHaveBeenCalled();
    const data = tx.etapas_tramite.update.mock.calls[0][0].data;
    expect(data.avance_porcentaje).toBe(100);
    expect(data.fecha_completada).toBeInstanceOf(Date);
  });

  it('rechaza avance fuera de rango en proceso', async () => {
    prisma.clientes.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.etapas_tramite.findFirst.mockResolvedValue({
      id: 'e1', cliente_id: 'c1', estatus_id: 3, avance_porcentaje: 50, fecha_compromiso: null, motivo_rechazo: null,
      estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' },
      etapas_proceso: { id: 8, numero_paso: 8, nombre: 'Baja Modalidad 40' },
    });
    prisma.estatus_tramite.findUnique.mockResolvedValue({ id: 3, nombre: 'En proceso', categoria: 'en_proceso' });

    await expect(service.updateEtapa('c1', 'e1', { avance_porcentaje: 10 } as any, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('calcula cobranza final con regla Finanzas: solo pagos Validado cuentan y el historial completo se conserva', async () => {
    prisma.clientes.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.etapas_tramite.findFirst.mockResolvedValue({
      id: 'e14', cliente_id: 'c1', estatus_id: 3, avance_porcentaje: 50, fecha_compromiso: null, motivo_rechazo: null,
      estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' },
      etapas_proceso: { id: 14, numero_paso: 14, nombre: 'Cobranza final' },
    });
    prisma.contratos = { findMany: jest.fn().mockResolvedValue([
      { id: 'ct1', folio: 'F1', monto_total_pactado: { toString: () => '10000.00', toFixed: (n:number)=> Number('10000').toFixed(n) }, fecha_contrato: new Date('2026-01-01'), fecha_termino_estimada: null, plazo_indefinido: false, servicios: { id: 1, nombre: 'Servicio', codigo_folio: 'S' }, estados_contratos: { id: 1, nombre: 'Activo' } },
      { id: 'ct2', folio: 'F2', monto_total_pactado: null, fecha_contrato: new Date('2026-01-02'), fecha_termino_estimada: null, plazo_indefinido: false, servicios: { id: 2, nombre: 'Otro', codigo_folio: 'O' }, estados_contratos: { id: 1, nombre: 'Activo' } },
    ]) };
    prisma.pagos.findMany.mockResolvedValue([
      { id: 'p1', monto: { toString: () => '2500.00', toFixed: (n:number)=> Number('2500').toFixed(n) }, fecha_pago: new Date('2026-02-01'), fecha_registro: new Date('2026-02-01'), referencia_pago: 'R1', folio_recibo: null, observaciones: null, estados_pago: { id: 1, nombre: 'Validado' }, formas_pago: { id: 1, nombre: 'Transferencia' }, contratos: { id: 'ct1', folio: 'F1', servicio_id: 1, monto_total_pactado: { toString: () => '10000.00' }, servicios: { id: 1, nombre: 'Servicio', codigo_folio: 'S' }, estados_contratos: { id: 1, nombre: 'Activo' } } },
      { id: 'p2', monto: { toString: () => '1000.00', toFixed: (n:number)=> Number('1000').toFixed(n) }, fecha_pago: new Date('2026-02-02'), fecha_registro: new Date('2026-02-02'), referencia_pago: 'R2', folio_recibo: null, observaciones: null, estados_pago: { id: 2, nombre: 'Rechazado' }, formas_pago: { id: 1, nombre: 'Transferencia' }, contratos: { id: 'ct1', folio: 'F1', servicio_id: 1, monto_total_pactado: { toString: () => '10000.00' }, servicios: { id: 1, nombre: 'Servicio', codigo_folio: 'S' }, estados_contratos: { id: 1, nombre: 'Activo' } } },
      { id: 'p3', monto: { toString: () => '500.00', toFixed: (n:number)=> Number('500').toFixed(n) }, fecha_pago: new Date('2026-02-03'), fecha_registro: new Date('2026-02-03'), referencia_pago: 'R3', folio_recibo: null, observaciones: null, estados_pago: { id: 3, nombre: 'Pendiente' }, formas_pago: { id: 1, nombre: 'Transferencia' }, contratos: { id: 'ct1', folio: 'F1', servicio_id: 1, monto_total_pactado: { toString: () => '10000.00' }, servicios: { id: 1, nombre: 'Servicio', codigo_folio: 'S' }, estados_contratos: { id: 1, nombre: 'Activo' } } },
      { id: 'p4', monto: { toString: () => '700.00', toFixed: (n:number)=> Number('700').toFixed(n) }, fecha_pago: new Date('2026-02-04'), fecha_registro: new Date('2026-02-04'), referencia_pago: 'R4', folio_recibo: null, observaciones: null, estados_pago: { id: 1, nombre: 'Validado' }, formas_pago: { id: 1, nombre: 'Transferencia' }, contratos: { id: 'ct2', folio: 'F2', servicio_id: 2, monto_total_pactado: null, servicios: { id: 2, nombre: 'Otro', codigo_folio: 'O' }, estados_contratos: { id: 1, nombre: 'Activo' } } },
    ]);

    const result: any = await service.findCobranzaFinal('c1', asesor);

    expect(result.identificacion_cobranza_final).toBe(false);
    expect(result.alcance).toBe('informacion_financiera_general_cliente');
    expect(result.resumen_financiero.total_contratado).toBe('10000.00');
    expect(result.resumen_financiero.total_pagado).toBe('3200.00'); // solo Validado (2500 + 700), incluye contrato sin total
    expect(result.resumen_financiero.saldo_pendiente).toBe('6800.00');
    expect(result.resumen_financiero.porcentaje_cobranza).toBe(32);
    expect(result.resumen_financiero.estado_financiero).toBe('con_saldo_pendiente');
    expect(result.resumen_financiero.numero_contratos).toBe(2);
    expect(result.resumen_financiero.numero_contratos_sin_total_definido).toBe(1);
    expect(result.resumen_financiero.numero_pagos).toBe(4);
    expect(result.resumen_financiero.numero_pagos_contabilizados).toBe(2);
    expect(result.contratos).toHaveLength(2);
    expect(result.contratos.find((c: any) => c.contrato_id === 'ct2').saldo_pendiente).toBeNull();
    expect(result.pagos).toHaveLength(4);
    expect(result.pagos.find((p: any) => p.id === 'p2').contabiliza_para_cobranza).toBe(false);
    expect(result.pagos.find((p: any) => p.id === 'p3').contabiliza_para_cobranza).toBe(false);
    expect(result.pagos.find((p: any) => p.id === 'p1').contabiliza_para_cobranza).toBe(true);
    expect(result.limitaciones.join(' ')).toContain('no vincula pagos individuales');
    expect(result.limitaciones.join(' ')).toContain('Validado');
    expect(result.limitacion).toContain('no vincula pagos individuales');
    expect(result.reglas_calculo.alcance).toContain('solo lectura');
  });
});
