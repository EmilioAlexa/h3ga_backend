import { Global, INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { AuthService } from '../src/auth/auth.service';
import { aplicarTrustProxy } from '../src/config/limitador.config';
import { PrismaService } from '../src/database/prisma.service';

// E2E ligera del limitador: el AuthModule real (ThrottlerGuard global, AuthController real, JwtStrategy real) con
// AuthService y la base de datos simulados. Cada caso arma su propia app con las variables de entorno que prueba.
const USUARIO = { id: 'u-1', rol_id: 3, activo: true, correo_electronico: 'a@b.test' };
const VARIABLES = ['THROTTLE_GENERAL_LIMIT', 'THROTTLE_GENERAL_TTL_SECONDS', 'TRUST_PROXY'] as const;

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      useValue: { usuarios: { findUnique: async () => ({ ...USUARIO, roles: { nombre: 'asesor' } }) } },
    },
  ],
  exports: [PrismaService],
})
class PrismaFalsoModule {}

@Module({
  imports: [
    PrismaFalsoModule,
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [() => ({ jwt: { secret: 'limitador-secret-de-al-menos-32-caracteres', expiresIn: '1h' } })],
    }),
    AuthModule,
  ],
})
class RaizModule {}

describe('Limitador de solicitudes configurable (e2e ligera)', () => {
  let app: INestApplication | undefined;
  const respaldo: Record<string, string | undefined> = {};

  async function arrancar(env: Partial<Record<(typeof VARIABLES)[number], string>> = {}) {
    for (const v of VARIABLES) {
      respaldo[v] = process.env[v];
      delete process.env[v];
    }
    Object.assign(process.env, env);
    const modulo = await Test.createTestingModule({ imports: [RaizModule] })
      .overrideProvider(AuthService)
      .useValue({
        login: async () => ({ access_token: 'x' }),
        forgotPassword: async () => ({ message: 'Solicitud procesada' }),
        resetPassword: async () => ({ message: 'Contraseña actualizada' }),
      })
      .compile();
    app = modulo.createNestApplication();
    aplicarTrustProxy(app.getHttpAdapter().getInstance());
    app.setGlobalPrefix('api');
    await app.init();
    const token = app.get(JwtService).sign({ sub: USUARIO.id });
    return { http: () => app!.getHttpServer(), token };
  }

  afterEach(async () => {
    await app?.close();
    app = undefined;
    for (const v of VARIABLES) {
      if (respaldo[v] === undefined) delete process.env[v];
      else process.env[v] = respaldo[v];
    }
  });

  const login = (http: unknown, ip?: string) => {
    const r = request(http as never).post('/api/auth/login');
    if (ip) r.set('X-Forwarded-For', ip);
    return r.send({ correo_electronico: 'a@b.test', contrasena: 'Secreta123' });
  };
  const yo = (http: unknown, token: string, ip?: string) => {
    const r = request(http as never).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    if (ip) r.set('X-Forwarded-For', ip);
    return r;
  };

  it('el login responde 429 a la sexta petición del minuto', async () => {
    const { http } = await arrancar();
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) estados.push((await login(http())).status);
    expect(estados).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it.each([
    ['forgot-password', 3, { correo_electronico: 'a@b.test' }],
    [
      'reset-password',
      5,
      {
        correo_electronico: 'a@b.test',
        codigo: '123456',
        nueva_contrasena: 'NuevaSecreta123',
      },
    ],
  ] as const)(
    'cuenta una sola vez cada solicitud de %s',
    async (ruta, limite, cuerpo) => {
      const { http } = await arrancar();
      for (let intento = 0; intento < limite; intento++) {
        await request(http()).post('/api/auth/' + ruta).send(cuerpo).expect(201);
      }
      await request(http()).post('/api/auth/' + ruta).send(cuerpo).expect(429);
    },
  );

  it('otra ruta autenticada tolera más de 5 solicitudes por minuto (por omisión 120)', async () => {
    const { http, token } = await arrancar();
    for (let i = 0; i < 25; i++) await yo(http(), token).expect(200);
  });

  it('el límite general se configura y no afecta al del login', async () => {
    const { http, token } = await arrancar({ THROTTLE_GENERAL_LIMIT: '8', THROTTLE_GENERAL_TTL_SECONDS: '60' });
    for (let i = 0; i < 8; i++) await yo(http(), token).expect(200);
    await yo(http(), token).expect(429);
    // el login sigue en 5 (con su propio contador) aunque el general sea 8
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) estados.push((await login(http())).status);
    expect(estados.slice(0, 5).every((s) => s === 201)).toBe(true);
    expect(estados[5]).toBe(429);
  });

  it('un límite general MAYOR que 5 no relaja el login', async () => {
    const { http } = await arrancar({ THROTTLE_GENERAL_LIMIT: '1000' });
    for (let i = 0; i < 5; i++) await login(http()).expect(201);
    await login(http()).expect(429);
  });

  it('sin TRUST_PROXY se ignora X-Forwarded-For: cambiar de encabezado no evade el límite', async () => {
    const { http } = await arrancar();
    for (let i = 0; i < 5; i++) await login(http(), `203.0.113.${i + 1}`).expect(201);
    await login(http(), '198.51.100.99').expect(429);
  });

  it('con TRUST_PROXY=1 el límite sigue la IP de X-Forwarded-For', async () => {
    const { http } = await arrancar({ TRUST_PROXY: '1' });
    for (let i = 0; i < 5; i++) await login(http(), '203.0.113.7').expect(201);
    await login(http(), '203.0.113.7').expect(429);
    // otra IP real del cliente tiene su propio contador
    await login(http(), '203.0.113.8').expect(201);
    // y la primera sigue bloqueada
    await login(http(), '203.0.113.7').expect(429);
  });

  it('con TRUST_PROXY=1 el límite general también es por IP del encabezado', async () => {
    const { http, token } = await arrancar({ TRUST_PROXY: '1', THROTTLE_GENERAL_LIMIT: '3' });
    for (let i = 0; i < 3; i++) await yo(http(), token, '203.0.113.20').expect(200);
    await yo(http(), token, '203.0.113.20').expect(429);
    await yo(http(), token, '203.0.113.21').expect(200);
  });

  it('con TRUST_PROXY=false se ignora el encabezado', async () => {
    const { http } = await arrancar({ TRUST_PROXY: 'false' });
    for (let i = 0; i < 5; i++) await login(http(), `203.0.113.${i + 30}`).expect(201);
    await login(http(), '198.51.100.1').expect(429);
  });
});
