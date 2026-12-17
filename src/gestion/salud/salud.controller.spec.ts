import { HttpStatus } from '@nestjs/common';
import { SaludController } from './salud.controller';

function montar(consulta: () => Promise<unknown>) {
  const prisma = { $queryRaw: jest.fn().mockImplementation(consulta) };
  const res = { status: jest.fn() };
  return { prisma, res, controller: new SaludController(prisma as never) };
}

describe('SaludController', () => {
  it('no cuenta para el límite de solicitudes (los monitores no deben recibir 429)', () => {
    expect(Reflect.getMetadata('THROTTLER:SKIPdefault', SaludController)).toBe(true);
  });

  afterEach(() => jest.useRealTimers());

  it('base arriba: devuelve ok sin tocar el status (200)', async () => {
    const { controller, res, prisma } = montar(() => Promise.resolve([{ '?column?': 1 }]));
    expect(await controller.estado(res as never)).toEqual({ estado: 'ok', base_de_datos: 'ok' });
    expect(res.status).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('base caída: 503 con cuerpo genérico, sin el detalle del error', async () => {
    const { controller, res } = montar(() => Promise.reject(new Error('password authentication failed for user "x" at 10.0.0.5')));
    const cuerpo = await controller.estado(res as never);
    expect(res.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(cuerpo).toEqual({ estado: 'error', base_de_datos: 'error' });
    expect(JSON.stringify(cuerpo)).not.toMatch(/password|10\.0\.0\.5/);
  });

  it('base colgada: a los 3 s responde 503', async () => {
    jest.useFakeTimers();
    const { controller, res } = montar(() => new Promise(() => undefined));
    const promesa = controller.estado(res as never);
    await jest.advanceTimersByTimeAsync(3000);
    expect(await promesa).toEqual({ estado: 'error', base_de_datos: 'error' });
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it('no deja temporizadores pendientes cuando responde bien', async () => {
    jest.useFakeTimers();
    const { controller, res } = montar(() => Promise.resolve([]));
    await controller.estado(res as never);
    expect(jest.getTimerCount()).toBe(0);
  });
});
