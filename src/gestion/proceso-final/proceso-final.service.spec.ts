import { BadRequestException } from '@nestjs/common';
import { ProcesoFinalService } from './proceso-final.service';

describe('ProcesoFinalService', () => {
  const prisma: any = {
    clientes: { findMany: jest.fn(), findFirst: jest.fn() },
    etapas_tramite: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn(), update: jest.fn() },
    estatus_tramite: { findUnique: jest.fn() },
    etapas_tramite_historial: { create: jest.fn() },
    pagos: { findMany: jest.fn() },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  const service = new ProcesoFinalService(prisma, { ahora: () => new Date('2026-12-16T12:00:00Z') } as any);
  const asesor = { id: 'a1', roles: { nombre: 'asesor' } } as any;

  beforeEach(() => jest.clearAllMocks());

  it('calcula indicadores generales con reglas de PF', async () => {
    prisma.etapas_tramite.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    prisma.etapas_tramite.findMany
      .mockResolvedValueOnce([
        { id: 'e1', fecha_compromiso: new Date('2026-12-10T00:00:00.000Z') },
        { id: 'e2', fecha_compromiso: new Date('2026-12-20T00:00:00.000Z') },
      ])
      .mockResolvedValueOnce([
        { cliente_id: 'c1', fecha_compromiso: new Date('2026-12-20T00:00:00.000Z') },
        { cliente_id: 'c1', fecha_compromiso: new Date('2026-12-21T00:00:00.000Z') },
        { cliente_id: 'c2', fecha_compromiso: new Date('2026-12-10T00:00:00.000Z') },
      ]);

    const res = await service.findIndicadores(asesor);
    expect(res).toEqual({
      etapas_en_proceso: 3,
      etapas_finalizadas: 2,
      etapas_restringidas: 1,
      etapas_con_acciones_vencidas: 1,
      clientes_con_compromisos_programados: 1,
    });
  });

  it('findCompromisos excluye no_aplica y clasifica con reloj', async () => {
    prisma.etapas_tramite.findMany.mockResolvedValue([
      { id: 'e1', cliente_id: 'c1', fecha_compromiso: new Date('2026-12-10T00:00:00.000Z'), accion_a_realizar: 'x', estatus_tramite: { id: 3, nombre: 'En proceso', categoria: 'en_proceso' }, etapas_proceso: { numero_paso: 11, nombre: 'Solicitud' }, clientes: { id: 'c1', nombre: 'Ana', apellido_paterno: 'L', apellido_materno: null } },
      { id: 'e2', cliente_id: 'c1', fecha_compromiso: new Date('2026-12-20T00:00:00.000Z'), accion_a_realizar: null, estatus_tramite: { id: 9, nombre: 'No aplica', categoria: 'no_aplica' }, etapas_proceso: { numero_paso: 8, nombre: 'Baja' }, clientes: { id: 'c1', nombre: 'Ana', apellido_paterno: 'L', apellido_materno: null } },
    ]);
    const res = await service.findCompromisos(asesor);
    expect(res).toHaveLength(1);
    expect(res[0].clasificacion).toBe('vencido');
  });

  it('progreso excluye no_aplica y no divide entre cero', async () => {
    prisma.clientes.findMany.mockResolvedValue([
      { id: 'c1', nombre: 'Ana', apellido_paterno: 'L', apellido_materno: null, etapas_tramite: [
        { avance_porcentaje: 100, fecha_compromiso: null, estatus_tramite: { categoria: 'completado' } },
        { avance_porcentaje: 0, fecha_compromiso: null, estatus_tramite: { categoria: 'no_aplica' } },
        { avance_porcentaje: 50, fecha_compromiso: null, estatus_tramite: { categoria: 'en_proceso' } },
      ] },
      { id: 'c2', nombre: 'B', apellido_paterno: 'M', apellido_materno: null, etapas_tramite: [
        { avance_porcentaje: 0, fecha_compromiso: null, estatus_tramite: { categoria: 'no_aplica' } },
      ] },
    ]);
    const res = await service.findClientes({ page: 1, limit: 10 } as any, asesor);
    expect(res.data[0].etapas_aplicables).toBe(2);
    expect(res.data[0].etapas_completadas).toBe(1);
    expect(res.data[0].avance_porcentaje).toBe(75);
    expect(res.data[1].avance_porcentaje).toBeNull();
  });

  it('updateEtapa rechaza payload vacío', async () => {
    await expect(service.updateEtapa('c1', 'e1', {} as any, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('cobranza final consulta financiera general: usa regla Finanzas (solo Validado) y no atribuye a F14', async () => {
    prisma.clientes.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.etapas_tramite.findFirst.mockResolvedValue({ id: 'e14', cliente_id: 'c1', estatus_id: 3, fecha_compromiso: null, motivo_rechazo: null, estatus_tramite: { id: 3, nombre: 'En proceso asesor', categoria: 'en_proceso' }, etapas_proceso: { id: 14, numero_paso: 14, nombre: 'Cobranza final' } });
    prisma.contratos = {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'ct1', folio: 'APD-1', monto_total_pactado: { toFixed: () => '10000.00', toString: () => '10000' }, fecha_contrato: new Date('2026-01-01'),
          fecha_termino_estimada: null, plazo_indefinido: false,
          servicios: { id: 1, nombre: 'APD', codigo_folio: 'APD' },
          estados_contratos: { id: 1, nombre: 'Activo' },
        },
        {
          id: 'ct2', folio: 'M40-1', monto_total_pactado: null, fecha_contrato: new Date('2026-02-01'),
          fecha_termino_estimada: null, plazo_indefinido: true,
          servicios: { id: 2, nombre: 'M40', codigo_folio: 'M40' },
          estados_contratos: { id: 1, nombre: 'Activo' },
        },
      ]),
    };
    prisma.pagos.findMany.mockResolvedValue([
      { // Validado: sí contabiliza
        id: 'p1', monto: { toFixed: () => '2500.00', toString: () => '2500' }, fecha_pago: new Date('2026-03-01'), fecha_registro: new Date('2026-03-01'),
        referencia_pago: 'REF1', folio_recibo: 'F1', observaciones: null,
        estados_pago: { id: 2, nombre: 'Validado' }, formas_pago: { id: 1, nombre: 'Transferencia' },
        contratos: { id: 'ct1', folio: 'APD-1', servicio_id: 1, monto_total_pactado: { toFixed: () => '10000.00' }, servicios: { id: 1, nombre: 'APD', codigo_folio: 'APD' }, estados_contratos: { id: 1, nombre: 'Activo' } },
      },
      { // Cancelado: no contabiliza
        id: 'p2', monto: { toFixed: () => '500.00', toString: () => '500' }, fecha_pago: new Date('2026-03-02'), fecha_registro: new Date('2026-03-02'),
        referencia_pago: 'REF2', folio_recibo: 'F2', observaciones: 'cancelado',
        estados_pago: { id: 3, nombre: 'Cancelado' }, formas_pago: { id: 1, nombre: 'Transferencia' },
        contratos: { id: 'ct1', folio: 'APD-1', servicio_id: 1, monto_total_pactado: { toFixed: () => '10000.00' }, servicios: { id: 1, nombre: 'APD', codigo_folio: 'APD' }, estados_contratos: { id: 1, nombre: 'Activo' } },
      },
      { // Pendiente de revisión: existe pero NO contabiliza (regla Finanzas = solo Validado)
        id: 'p3', monto: { toFixed: () => '100.00', toString: () => '100' }, fecha_pago: new Date('2026-03-03'), fecha_registro: new Date('2026-03-03'),
        referencia_pago: 'REF3', folio_recibo: 'F3', observaciones: null,
        estados_pago: { id: 4, nombre: 'Pendiente de revisión financiera' }, formas_pago: { id: 1, nombre: 'Efectivo' },
        contratos: { id: 'ct2', folio: 'M40-1', servicio_id: 2, monto_total_pactado: null, servicios: { id: 2, nombre: 'M40', codigo_folio: 'M40' }, estados_contratos: { id: 1, nombre: 'Activo' } },
      },
      { // Rechazado: no contabiliza
        id: 'p4', monto: { toFixed: () => '100.00', toString: () => '100' }, fecha_pago: new Date('2026-03-04'), fecha_registro: new Date('2026-03-04'),
        referencia_pago: 'REF4', folio_recibo: 'F4', observaciones: null,
        estados_pago: { id: 5, nombre: 'Rechazado' }, formas_pago: { id: 1, nombre: 'Efectivo' },
        contratos: { id: 'ct2', folio: 'M40-1', servicio_id: 2, monto_total_pactado: null, servicios: { id: 2, nombre: 'M40', codigo_folio: 'M40' }, estados_contratos: { id: 1, nombre: 'Activo' } },
      },
    ]);

    const result: any = await service.findCobranzaFinal('c1', asesor);

    expect(result.identificacion_cobranza_final).toBe(false);
    expect(result.alcance).toBe('informacion_financiera_general_cliente');
    expect(result.resumen_financiero.total_contratado).toBe('10000.00');
    expect(result.resumen_financiero.total_pagado).toBe('2500.00'); // solo Validado
    expect(result.resumen_financiero.saldo_pendiente).toBe('7500.00');
    expect(result.resumen_financiero.porcentaje_cobranza).toBe(25);
    expect(result.resumen_financiero.estado_financiero).toBe('con_saldo_pendiente');
    expect(result.resumen_financiero.numero_contratos).toBe(2);
    expect(result.resumen_financiero.numero_contratos_sin_total_definido).toBe(1);
    expect(result.resumen_financiero.numero_pagos).toBe(4);
    expect(result.resumen_financiero.numero_pagos_contabilizados).toBe(1);
    expect(result.contratos).toHaveLength(2);
    expect(result.contratos.find((c: any) => c.contrato_id === 'ct2').saldo_pendiente).toBeNull();
    expect(result.pagos).toHaveLength(4); // historial completo
    expect(result.pagos.find((p: any) => p.id === 'p2').contabiliza_para_cobranza).toBe(false);
    expect(result.pagos.find((p: any) => p.id === 'p3').contabiliza_para_cobranza).toBe(false); // pendiente no contabiliza
    expect(result.pagos.find((p: any) => p.id === 'p1').contabiliza_para_cobranza).toBe(true);
    expect(result.limitaciones.join(' ')).toContain('no vincula pagos individuales');
    expect(result.limitaciones.join(' ')).toContain('Validado');
    expect(result.limitacion).toContain('no vincula pagos individuales'); // compatibilidad
    expect(result.reglas_calculo.alcance).toContain('solo lectura');
  });
});

