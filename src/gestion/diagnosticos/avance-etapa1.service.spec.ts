import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { Prisma } from '../../generated/prisma/client';
import { AvanceEtapa1Service, avanceDeSecciones } from './avance-etapa1.service';
import { AvanceF1Interceptor } from './avance-f1.interceptor';

const CLIENTE = '44444444-4444-4444-8444-444444444444';
const ASESOR = '11111111-1111-4111-8111-111111111111';
const ETAPA = '99999999-9999-4999-8999-999999999999';

function montar(o: { completas?: number | null; etapa?: { estatus: string; avance: number } | null } = {}) {
  const completas = o.completas === undefined ? 1 : o.completas;
  const etapa = o.etapa === undefined ? { estatus: 'Por iniciar', avance: 10 } : o.etapa;
  const tx = {
    $queryRaw: jest.fn().mockImplementation((s: Prisma.Sql) => {
      const texto = s.strings.join('?');
      if (texto.includes('AS completas')) return Promise.resolve(completas === null ? [] : [{ completas, asesor_id: ASESOR }]);
      return Promise.resolve(etapa ? [{ id: ETAPA }] : []);
    }),
    etapas_tramite: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(etapa ? { id: ETAPA, estatus_id: 1, avance_porcentaje: etapa.avance, estatus_tramite: { nombre: etapa.estatus } } : null),
      update: jest.fn().mockResolvedValue({}),
    },
    estatus_tramite: { findFirstOrThrow: jest.fn().mockResolvedValue({ id: 4 }) },
    etapas_tramite_historial: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)) };
  return { tx, service: new AvanceEtapa1Service(prisma as never) };
}

describe('avanceDeSecciones', () => {
  it('20 + floor(70 x N / 13): de 25 % con una sección a 90 % con las 13', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(avanceDeSecciones)).toEqual([25, 30, 36, 41, 46, 52, 57, 63, 68, 73, 79, 84, 90]);
  });
});

describe('AvanceEtapa1Service.actualizar', () => {
  it('con 0 secciones completas no toca la etapa ni la bloquea', async () => {
    const { service, tx } = montar({ completas: 0 });
    await service.actualizar(CLIENTE);
    expect(tx.etapas_tramite.update).not.toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('sin diagnóstico o sin etapa 1, no hace nada (sin fallar)', async () => {
    for (const o of [{ completas: null }, { etapa: null }]) {
      const { service, tx } = montar(o);
      await expect(service.actualizar(CLIENTE)).resolves.toBeUndefined();
      expect(tx.etapas_tramite.update).not.toHaveBeenCalled();
    }
  });

  it('una etapa Por iniciar pasa a En proceso asesor con el avance de N secciones y deja su fila en la bitácora a nombre del asesor', async () => {
    const { service, tx } = montar({ completas: 3 });
    await service.actualizar(CLIENTE);
    const upd = tx.etapas_tramite.update.mock.calls[0][0];
    expect(upd.where).toEqual({ id: ETAPA });
    expect(upd.data).toMatchObject({ estatus_id: 4, avance_porcentaje: 36 });
    const hist = tx.etapas_tramite_historial.create.mock.calls[0][0].data;
    expect(hist).toMatchObject({ etapa_tramite_id: ETAPA, estatus_anterior_id: 1, estatus_nuevo_id: 4, cambiado_por: ASESOR, motivo_rechazo: null });
  });

  it('una etapa En proceso asesor solo cambia el avance (sube o baja) y sin bitácora; si el avance es el mismo, no escribe', async () => {
    const sube = montar({ completas: 13, etapa: { estatus: 'En proceso asesor', avance: 25 } });
    await sube.service.actualizar(CLIENTE);
    expect(sube.tx.etapas_tramite.update.mock.calls[0][0].data).toMatchObject({ avance_porcentaje: 90 });
    expect(sube.tx.etapas_tramite.update.mock.calls[0][0].data).not.toHaveProperty('estatus_id');
    expect(sube.tx.etapas_tramite_historial.create).not.toHaveBeenCalled();
    const baja = montar({ completas: 1, etapa: { estatus: 'En proceso asesor', avance: 90 } });
    await baja.service.actualizar(CLIENTE);
    expect(baja.tx.etapas_tramite.update.mock.calls[0][0].data).toMatchObject({ avance_porcentaje: 25 });
    const igual = montar({ completas: 1, etapa: { estatus: 'En proceso asesor', avance: 25 } });
    await igual.service.actualizar(CLIENTE);
    expect(igual.tx.etapas_tramite.update).not.toHaveBeenCalled();
  });

  it.each(['Finalizado', 'Cancelado', 'Bloqueado', 'Detenido', 'En proceso cliente', 'En proceso Instituto', 'No aplica'])('una etapa "%s" no se toca', async (estatus) => {
    const { service, tx } = montar({ completas: 5, etapa: { estatus, avance: 100 } });
    await service.actualizar(CLIENTE);
    expect(tx.etapas_tramite.update).not.toHaveBeenCalled();
    expect(tx.etapas_tramite_historial.create).not.toHaveBeenCalled();
  });

  it('bloquea la etapa 1 del cliente (FOR UPDATE OF et) con el id como parámetro y cuenta las 13 secciones en una consulta', async () => {
    const { service, tx } = montar({ completas: 2 });
    await service.actualizar(CLIENTE);
    const consultas = tx.$queryRaw.mock.calls.map((c) => c[0] as Prisma.Sql);
    const cuenta = consultas.find((s) => s.strings.join('?').includes('AS completas'))!;
    const texto = cuenta.strings.join('?');
    for (const tabla of ['diagnostico_objetivos', 'diagnostico_documentos', 'analisis_recuperacion_semanas', 'analisis_modalidad40_retroactivo', 'escenario_pension', 'situacion_patrimonial', 'diagnostico_estrategias_recomendadas', 'plan_accion']) expect(texto).toContain(`FROM ${tabla} x`);
    expect(texto.match(/::int/g)).toHaveLength(13 + 0);
    expect(cuenta.values).toEqual([CLIENTE]);
    const bloqueo = consultas.find((s) => s.strings.join('?').includes('FOR UPDATE OF et'))!;
    expect(bloqueo.strings.join('?')).toContain('p.numero_paso = 1');
    expect(bloqueo.values).toEqual([CLIENTE]);
  });
});

describe('AvanceF1Interceptor', () => {
  const contexto = (metodo: string, ruta: string, params: Record<string, string> = { clienteId: CLIENTE }): ExecutionContext =>
    ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ method: metodo, route: { path: ruta }, params }) }) }) as unknown as ExecutionContext;
  const correr = async (ctx: ExecutionContext, siguiente = of('resp')) => {
    const avance = { actualizar: jest.fn().mockResolvedValue(undefined) };
    const resultado = await lastValueFrom(new AvanceF1Interceptor(avance as never).intercept(ctx, { handle: () => siguiente }));
    return { avance, resultado };
  };

  it.each([
    ['POST', '/api/clientes/:clienteId/diagnostico'],
    ['PATCH', '/api/clientes/:clienteId/diagnostico'],
    ['PUT', '/api/clientes/:clienteId/diagnostico/objetivos'],
    ['PUT', '/api/clientes/:clienteId/diagnostico/recuperacion-semanas'],
    ['POST', '/api/clientes/:clienteId/diagnostico/escenarios'],
    ['DELETE', '/api/clientes/:clienteId/diagnostico/escenarios/:escenarioId'],
    ['POST', '/api/clientes/:clienteId/periodos-inconsistencias'],
    ['DELETE', '/api/clientes/:clienteId/periodos-inconsistencias/:periodoId'],
  ])('%s %s recalcula el avance después de responder y devuelve la respuesta intacta', async (metodo, ruta) => {
    const { avance, resultado } = await correr(contexto(metodo, ruta));
    expect(avance.actualizar).toHaveBeenCalledWith(CLIENTE);
    expect(resultado).toBe('resp');
  });

  it.each([
    ['GET', '/api/clientes/:clienteId/diagnostico'],
    ['HEAD', '/api/clientes/:clienteId/diagnostico'],
    ['POST', '/api/clientes/:clienteId/correcciones'],
    ['PATCH', '/api/clientes/:clienteId/documentos/:documentoId'],
    ['POST', '/api/clientes/:clienteId/diagnosticos-otros'],
    ['PUT', '/api/clientes/:clienteId/etapas/:id/estatus'],
    ['POST', '/api/clientes'],
    ['POST', '/api/diagnostico'],
  ])('%s %s no lo toca', async (metodo, ruta) => {
    const { avance } = await correr(contexto(metodo, ruta));
    expect(avance.actualizar).not.toHaveBeenCalled();
  });

  it('sin clienteId en los parámetros o fuera de HTTP no hace nada', async () => {
    expect((await correr(contexto('PUT', '/api/clientes/:clienteId/diagnostico/objetivos', {}))).avance.actualizar).not.toHaveBeenCalled();
    const rpc = { getType: () => 'rpc' } as unknown as ExecutionContext;
    expect((await correr(rpc)).avance.actualizar).not.toHaveBeenCalled();
  });

  it('una escritura que falla no recalcula nada (el error sigue su camino)', async () => {
    const avance = { actualizar: jest.fn() };
    const obs = new AvanceF1Interceptor(avance as never).intercept(contexto('PUT', '/api/clientes/:clienteId/diagnostico/objetivos'), { handle: () => throwError(() => new Error('409')) });
    await expect(lastValueFrom(obs)).rejects.toThrow('409');
    expect(avance.actualizar).not.toHaveBeenCalled();
  });

  it('un fallo del cálculo no tumba el guardado: se registra y la respuesta sale igual', async () => {
    const avance = { actualizar: jest.fn().mockRejectedValue(new Error('boom')) };
    const interceptor = new AvanceF1Interceptor(avance as never);
    const aviso = jest.spyOn((interceptor as unknown as { log: { warn: (m: string) => void } }).log, 'warn').mockImplementation(() => undefined);
    const resultado = await lastValueFrom(interceptor.intercept(contexto('PATCH', '/api/clientes/:clienteId/diagnostico'), { handle: () => of({ ok: true }) }));
    expect(resultado).toEqual({ ok: true });
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
