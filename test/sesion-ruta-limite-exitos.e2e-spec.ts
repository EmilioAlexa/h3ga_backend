import { INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { LIMITE_LOGIN } from '../src/config/limitador.config';
import { AlmacenLimiteLoginRuta, LimiteLoginRutaGuard, LimiteLoginRutaInterceptor } from '../src/gestion/sesion/limite-login-ruta';
import { SesionController } from '../src/gestion/sesion/sesion.controller';
import { SesionService } from '../src/gestion/sesion/sesion.service';

// Login de Ruta: los logins correctos no cuentan contra el límite de 5 por minuto por IP; solo los intentos que terminan
// en 401. Aplicación mínima (sin base de datos) con el ThrottlerGuard global real, SesionController real con su guard
// e interceptor reales, y AuthController real (POST /api/auth/login) para comprobar que ese login sigue igual.
jest.setTimeout(60_000);

const CORRECTA = 'Clave-correcta';
const INCORRECTA = 'incorrecta-1'; // pasa las validaciones de LoginDto de POST /api/auth/login
const sesionFalsa = {
  iniciarSesion: async (_correo: string, contrasena: string) => {
    if (contrasena !== CORRECTA) throw new UnauthorizedException('Correo o contraseña incorrectos.');
    return { access_token: 't', expires_in: 3600, usuario: { id: 'u', nombre: 'Ana Pérez', rol: 'asesor' } };
  },
};
const authFalso = {
  login: async (dto: { contrasena: string }) => {
    if (dto.contrasena !== CORRECTA) throw new UnauthorizedException('Credenciales inválidas');
    return { access_token: 't' };
  },
};

describe('Login de Ruta: solo los fallos (401) cuentan contra el límite', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const modulo = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [SesionController, AuthController],
      providers: [
        { provide: SesionService, useValue: sesionFalsa },
        { provide: AuthService, useValue: authFalso },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: AlmacenLimiteLoginRuta, useFactory: () => new AlmacenLimiteLoginRuta() },
        LimiteLoginRutaGuard,
        LimiteLoginRutaInterceptor,
      ],
    }).compile();
    app = modulo.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', true); // la IP del cliente sale de X-Forwarded-For (TRUST_PROXY)
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
  });

  const post = (ruta: string, ip: string, contrasena: string) =>
    request(app.getHttpServer()).post(ruta).set('X-Forwarded-For', ip).send({ correo_electronico: 'ana@example.test', contrasena });
  const ruta = (ip: string, contrasena: string) => post('/api/ruta/auth/login', ip, contrasena);
  const emilio = (ip: string, contrasena: string) => post('/api/auth/login', ip, contrasena);
  const estados = async (n: number, f: () => request.Test) => {
    const r: number[] = [];
    for (let i = 0; i < n; i++) r.push((await f()).status);
    return r;
  };

  it('6 logins correctos seguidos desde la misma IP no dan 429', async () => {
    expect(await estados(6, () => ruta('1.1.1.1', CORRECTA))).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await estados(10, () => ruta('1.1.1.1', CORRECTA))).toEqual(Array(10).fill(200));
  });

  it('5 fallos y un sexto intento dan 429, también si el sexto es correcto', async () => {
    expect(await estados(6, () => ruta('1.1.1.1', 'mala'))).toEqual([401, 401, 401, 401, 401, 429]);
    expect((await ruta('1.1.1.1', CORRECTA)).status).toBe(429);
  });

  it('el 429 conserva el mensaje y el código de siempre', async () => {
    await estados(5, () => ruta('1.1.1.1', 'mala'));
    const r = await ruta('1.1.1.1', 'mala');
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ statusCode: 429, message: 'ThrottlerException: Too Many Requests' });
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('un éxito entre fallos no reinicia el contador', async () => {
    expect(await estados(3, () => ruta('1.1.1.1', 'mala'))).toEqual([401, 401, 401]);
    expect((await ruta('1.1.1.1', CORRECTA)).status).toBe(200);
    expect(await estados(3, () => ruta('1.1.1.1', 'mala'))).toEqual([401, 401, 429]);
  });

  it('el límite es por IP', async () => {
    await estados(5, () => ruta('1.1.1.1', 'mala'));
    expect((await ruta('1.1.1.1', 'mala')).status).toBe(429);
    expect((await ruta('2.2.2.2', 'mala')).status).toBe(401);
    expect((await ruta('2.2.2.2', CORRECTA)).status).toBe(200);
  });

  it('un cuerpo inválido (400) no cuenta', async () => {
    const r: number[] = [];
    for (let i = 0; i < 8; i++) r.push((await request(app.getHttpServer()).post('/api/ruta/auth/login').set('X-Forwarded-For', '1.1.1.1').send({})).status);
    expect(r).toEqual(Array(8).fill(400));
    expect((await ruta('1.1.1.1', 'mala')).status).toBe(401);
  });

  it('una ráfaga en paralelo de fallos no excede 5 intentos procesados', async () => {
    const r = await Promise.all(Array.from({ length: 12 }, () => ruta('1.1.1.1', 'mala')));
    const codigos = r.map((x) => x.status).sort();
    expect(codigos.filter((c) => c === 401)).toHaveLength(5);
    expect(codigos.filter((c) => c === 429)).toHaveLength(7);
  });

  it('los contadores de Ruta y de POST /api/auth/login son independientes', async () => {
    await estados(5, () => ruta('1.1.1.1', 'mala'));
    expect((await ruta('1.1.1.1', 'mala')).status).toBe(429);
    expect((await emilio('1.1.1.1', INCORRECTA)).status).toBe(401);
  });

  describe('POST /api/auth/login (Emilio y Finanzas) sigue igual', () => {
    it('cuenta TODOS los intentos: 5 por minuto por IP, éxitos incluidos', async () => {
      expect(LIMITE_LOGIN).toEqual({ limit: 5, ttl: 60_000 });
      expect(await estados(6, () => emilio('1.1.1.1', CORRECTA))).toEqual([201, 201, 201, 201, 201, 429]);
    });
    it('5 fallos y un sexto intento dan 429', async () => {
      expect(await estados(6, () => emilio('1.1.1.1', INCORRECTA))).toEqual([401, 401, 401, 401, 401, 429]);
    });
    it('el límite sigue siendo por IP', async () => {
      await estados(5, () => emilio('1.1.1.1', INCORRECTA));
      expect((await emilio('2.2.2.2', INCORRECTA)).status).toBe(401);
    });
  });
});
