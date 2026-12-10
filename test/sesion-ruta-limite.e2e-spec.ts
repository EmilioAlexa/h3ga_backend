import { Controller, Get, INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AlmacenLimiteLoginRuta, LimiteLoginRutaGuard, LimiteLoginRutaInterceptor } from '../src/gestion/sesion/limite-login-ruta';
import { SesionController } from '../src/gestion/sesion/sesion.controller';
import { SesionService } from '../src/gestion/sesion/sesion.service';

@Controller('otra')
class OtraRutaController {
  @Get()
  ver() {
    return { ok: true };
  }
}

// Límite propio del login de Ruta: 5 intentos fallidos (401) por minuto por IP. Aquí NO se reemplaza el almacenamiento del limitador, para que
// el límite se ejerza de verdad (una aplicación nueva por prueba tiene su propio contador en memoria).
jest.setTimeout(60_000);

describe('Límite del login de Ruta (5 por minuto) con el limitador real', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  const intento = () => request(app.getHttpServer()).post('/api/ruta/auth/login').send({ correo_electronico: 'nadie@example.test', contrasena: 'x' });

  it('los primeros 5 intentos llegan al login (401) y el sexto responde 429', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) estados.push((await intento()).status);
    expect(estados).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('un cuerpo inválido (400) no cuenta para el límite: solo cuentan los intentos que terminan en 401', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 8; i++) estados.push((await request(app.getHttpServer()).post('/api/ruta/auth/login').send({})).status);
    expect(estados).toEqual([400, 400, 400, 400, 400, 400, 400, 400]);
  });

  it('el contador es propio de esta ruta: tras agotarlo, POST /api/auth/login (el de Emilio) conserva el suyo', async () => {
    for (let i = 0; i < 6; i++) await intento();
    const r = await request(app.getHttpServer()).post('/api/auth/login').send({ correo_electronico: 'nadie@example.test', contrasena: 'incorrecta-1' });
    expect(r.status).toBe(401);
  });

  it('el límite del login no depende del general: con un límite general de 1000, el sexto intento sigue dando 429', async () => {
    // Aplicación mínima (sin base de datos) con el mismo ThrottlerGuard global pero un límite general de 1000.
    const modulo = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [SesionController, OtraRutaController],
      providers: [
        { provide: SesionService, useValue: { iniciarSesion: () => Promise.reject(new UnauthorizedException('Correo o contraseña incorrectos.')) } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: AlmacenLimiteLoginRuta, useFactory: () => new AlmacenLimiteLoginRuta() },
        LimiteLoginRutaGuard,
        LimiteLoginRutaInterceptor,
      ],
    }).compile();
    const minima = modulo.createNestApplication();
    minima.setGlobalPrefix('api');
    minima.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await minima.init();
    try {
      const login = () => request(minima.getHttpServer()).post('/api/ruta/auth/login').send({ correo_electronico: 'nadie@example.test', contrasena: 'x' });
      const estados: number[] = [];
      for (let i = 0; i < 6; i++) estados.push((await login()).status);
      expect(estados).toEqual([401, 401, 401, 401, 401, 429]);
      // una ruta sin límite propio sigue con el general de 1000: 6 intentos no la bloquean
      const otras: number[] = [];
      for (let i = 0; i < 6; i++) otras.push((await request(minima.getHttpServer()).get('/api/otra')).status);
      expect(otras).toEqual([200, 200, 200, 200, 200, 200]);
    } finally {
      await minima.close();
    }
  });
});
