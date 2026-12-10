import { BadRequestException, ExecutionContext, ForbiddenException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { firstValueFrom, of, throwError } from 'rxjs';
import {
  AlmacenLimiteLoginRuta,
  LIMITE_LOGIN_RUTA,
  LimiteLoginRutaGuard,
  LimiteLoginRutaInterceptor,
} from './limite-login-ruta';

function reservarOk(almacen: AlmacenLimiteLoginRuta, ip: string): symbol {
  const r = almacen.reservar(ip);
  if (r.lugar === null) throw new Error('se esperaba un lugar');
  return r.lugar;
}

describe('AlmacenLimiteLoginRuta', () => {
  let t: number;
  let almacen: AlmacenLimiteLoginRuta;
  beforeEach(() => {
    t = 1_000_000;
    almacen = new AlmacenLimiteLoginRuta(5, 60_000, () => t);
  });

  it('el límite fijo es de 5 por 60 s', () => {
    expect(LIMITE_LOGIN_RUTA).toEqual({ limit: 5, ttl: 60_000 });
  });

  it('permite 5 reservas por IP y rechaza la sexta', () => {
    for (let i = 0; i < 5; i++) reservarOk(almacen, '1.1.1.1');
    expect(almacen.reservar('1.1.1.1').lugar).toBeNull();
  });

  it('devolver un lugar libera el cupo (un éxito no cuenta)', () => {
    const lugares = [1, 2, 3, 4, 5].map(() => reservarOk(almacen, '1.1.1.1'));
    almacen.devolver('1.1.1.1', lugares[2]);
    expect(almacen.reservar('1.1.1.1').lugar).not.toBeNull();
    expect(almacen.reservar('1.1.1.1').lugar).toBeNull();
  });

  it('devolver no reinicia el contador: los demás fallos siguen contando', () => {
    for (let i = 0; i < 4; i++) reservarOk(almacen, '1.1.1.1');
    const exito = reservarOk(almacen, '1.1.1.1');
    almacen.devolver('1.1.1.1', exito);
    reservarOk(almacen, '1.1.1.1'); // quinto fallo
    expect(almacen.reservar('1.1.1.1').lugar).toBeNull();
  });

  it('el límite es por IP', () => {
    for (let i = 0; i < 5; i++) reservarOk(almacen, '1.1.1.1');
    expect(almacen.reservar('1.1.1.1').lugar).toBeNull();
    expect(almacen.reservar('2.2.2.2').lugar).not.toBeNull();
  });

  it('los lugares vencen tras 60 s y reintentarEnMs indica cuánto falta', () => {
    reservarOk(almacen, '1.1.1.1');
    t += 10_000;
    for (let i = 0; i < 4; i++) reservarOk(almacen, '1.1.1.1');
    t += 5_000;
    const r = almacen.reservar('1.1.1.1');
    expect(r.lugar).toBeNull();
    expect(r).toMatchObject({ reintentarEnMs: 45_000 });
    t += 45_000; // vence el primero
    expect(almacen.reservar('1.1.1.1').lugar).not.toBeNull();
    expect(almacen.reservar('1.1.1.1').lugar).toBeNull();
    t += 60_000;
    for (let i = 0; i < 5; i++) reservarOk(almacen, '1.1.1.1');
  });

  it('devolver con una IP o un lugar desconocidos no falla', () => {
    expect(() => almacen.devolver('9.9.9.9', Symbol('x'))).not.toThrow();
    reservarOk(almacen, '1.1.1.1');
    expect(() => almacen.devolver('1.1.1.1', Symbol('otro'))).not.toThrow();
  });

  it('reiniciar vacía todo', () => {
    for (let i = 0; i < 5; i++) reservarOk(almacen, '1.1.1.1');
    almacen.reiniciar();
    expect(almacen.reservar('1.1.1.1').lugar).not.toBeNull();
  });
});

function contexto(req: Record<string, unknown>, res: Record<string, unknown> = {}): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as unknown as ExecutionContext;
}

describe('LimiteLoginRutaGuard', () => {
  let almacen: AlmacenLimiteLoginRuta;
  let guard: LimiteLoginRutaGuard;
  beforeEach(() => {
    almacen = new AlmacenLimiteLoginRuta(5, 60_000, () => 1_000_000);
    guard = new LimiteLoginRutaGuard(almacen);
  });

  it('deja pasar y marca la reserva en la solicitud', () => {
    const req: Record<string, unknown> = { ip: '1.1.1.1' };
    expect(guard.canActivate(contexto(req))).toBe(true);
    expect(req.limiteLoginRuta).toMatchObject({ ip: '1.1.1.1' });
  });

  it('responde 429 con el mensaje de ThrottlerException al sexto intento y pone Retry-After', () => {
    const cabeceras: Record<string, string> = {};
    const res = { setHeader: (n: string, v: string) => (cabeceras[n] = v) };
    for (let i = 0; i < 5; i++) guard.canActivate(contexto({ ip: '1.1.1.1' }, res));
    let error: unknown;
    try {
      guard.canActivate(contexto({ ip: '1.1.1.1' }, res));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ThrottlerException);
    expect((error as ThrottlerException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((error as ThrottlerException).message).toBe('ThrottlerException: Too Many Requests');
    expect(cabeceras['Retry-After']).toBe('60');
  });

  it('usa la primera IP de req.ips (TRUST_PROXY) y, si no hay, req.ip', () => {
    for (let i = 0; i < 5; i++) guard.canActivate(contexto({ ip: '10.0.0.1', ips: ['5.5.5.5', '10.0.0.1'] }));
    expect(() => guard.canActivate(contexto({ ip: '10.0.0.1', ips: ['5.5.5.5', '10.0.0.1'] }))).toThrow(ThrottlerException);
    // otra IP de cliente tras el mismo proxy no está bloqueada
    expect(guard.canActivate(contexto({ ip: '10.0.0.1', ips: ['6.6.6.6', '10.0.0.1'] }))).toBe(true);
    expect(guard.canActivate(contexto({ ip: '7.7.7.7', ips: [] }))).toBe(true);
  });
});

describe('LimiteLoginRutaInterceptor', () => {
  let almacen: AlmacenLimiteLoginRuta;
  let interceptor: LimiteLoginRutaInterceptor;
  let guard: LimiteLoginRutaGuard;
  beforeEach(() => {
    almacen = new AlmacenLimiteLoginRuta(5, 60_000, () => 1_000_000);
    interceptor = new LimiteLoginRutaInterceptor(almacen);
    guard = new LimiteLoginRutaGuard(almacen);
  });

  // Ejecuta un intento completo (guard + interceptor) con el resultado dado.
  async function intento(resultado: 'ok' | Error) {
    const req: Record<string, unknown> = { ip: '1.1.1.1' };
    const ctx = contexto(req);
    guard.canActivate(ctx);
    const flujo = resultado === 'ok' ? of('respuesta') : throwError(() => resultado);
    return firstValueFrom(interceptor.intercept(ctx, { handle: () => flujo }));
  }
  const cupoLibre = () => {
    const r = almacen.reservar('1.1.1.1');
    if (r.lugar) almacen.devolver('1.1.1.1', r.lugar);
    return r.lugar !== null;
  };

  it('un éxito devuelve el lugar: 10 éxitos seguidos no agotan el límite', async () => {
    for (let i = 0; i < 10; i++) await expect(intento('ok')).resolves.toBe('respuesta');
    expect(cupoLibre()).toBe(true);
  });

  it('un 401 conserva el lugar: 5 fallos agotan el límite', async () => {
    for (let i = 0; i < 5; i++) await expect(intento(new UnauthorizedException())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(cupoLibre()).toBe(false);
  });

  it('un éxito entre fallos no reinicia el contador', async () => {
    for (let i = 0; i < 3; i++) await intento(new UnauthorizedException()).catch(() => undefined);
    await intento('ok');
    await intento(new UnauthorizedException()).catch(() => undefined);
    expect(cupoLibre()).toBe(true); // 4 fallos
    await intento(new UnauthorizedException()).catch(() => undefined);
    expect(cupoLibre()).toBe(false); // 5 fallos
  });

  it.each([
    ['400', new BadRequestException()],
    ['403', new ForbiddenException()],
    ['error no HTTP', new Error('boom')],
  ])('un %s no cuenta', async (_nombre, error) => {
    for (let i = 0; i < 10; i++) await intento(error).catch(() => undefined);
    expect(cupoLibre()).toBe(true);
  });

  it('el error original se propaga intacto', async () => {
    const error = new UnauthorizedException('Correo o contraseña incorrectos.');
    await expect(intento(error)).rejects.toBe(error);
  });

  it('sin reserva (el guard no corrió) no toca el almacén', async () => {
    await expect(firstValueFrom(interceptor.intercept(contexto({}), { handle: () => of(1) }))).resolves.toBe(1);
  });
});
