import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { construirOpcionesCors } from '../src/config/cors.config';

// E2E ligera de CORS: una aplicación mínima (sin base de datos ni guards) con la misma configuración que arma main.ts
// a partir de ALLOWED_ORIGINS. Un Origin permitido recibe Access-Control-Allow-Origin; uno ajeno, ninguna cabecera.
const PERMITIDO = 'https://app.h3ga.example';
const AJENO = 'https://intruso.example';

@Controller('ping')
class PingController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@Module({ controllers: [PingController] })
class PingModule {}

describe('CORS por ALLOWED_ORIGINS (e2e ligera)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [PingModule] }).compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    const opciones = construirOpcionesCors({ NODE_ENV: 'production', ALLOWED_ORIGINS: `${PERMITIDO},https://admin.h3ga.example` } as NodeJS.ProcessEnv);
    app.enableCors(opciones!);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('un Origin permitido recibe Access-Control-Allow-Origin con ese origen y sin credenciales', async () => {
    const r = await request(app.getHttpServer()).get('/api/ping').set('Origin', PERMITIDO).expect(200);
    expect(r.headers['access-control-allow-origin']).toBe(PERMITIDO);
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
    expect(r.body).toEqual({ ok: true });
  });

  it('un Origin no permitido no recibe Access-Control-Allow-Origin', async () => {
    const r = await request(app.getHttpServer()).get('/api/ping').set('Origin', AJENO).expect(200);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('una petición sin Origin responde normal y sin cabeceras CORS', async () => {
    const r = await request(app.getHttpServer()).get('/api/ping').expect(200);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('el preflight de un origen permitido anuncia los métodos y encabezados acordados', async () => {
    const r = await request(app.getHttpServer())
      .options('/api/ping')
      .set('Origin', PERMITIDO)
      .set('Access-Control-Request-Method', 'DELETE')
      .set('Access-Control-Request-Headers', 'Authorization,Content-Type')
      .expect(204);
    expect(r.headers['access-control-allow-origin']).toBe(PERMITIDO);
    expect(r.headers['access-control-allow-methods']).toBe('GET,POST,PUT,PATCH,DELETE,OPTIONS');
    expect(r.headers['access-control-allow-headers']).toBe('Authorization,Content-Type');
  });

  it('el preflight de un origen ajeno no recibe Access-Control-Allow-Origin', async () => {
    const r = await request(app.getHttpServer())
      .options('/api/ping')
      .set('Origin', AJENO)
      .set('Access-Control-Request-Method', 'GET')
      .expect(204);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});
