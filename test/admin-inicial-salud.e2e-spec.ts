import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { AlmacenLimiteLoginRuta } from '../src/gestion/sesion/limite-login-ruta';
import { crearPrimerAdmin, ejecutarCli, LLAVE_CANDADO, MENSAJES } from '../src/gestion/admin-inicial/crear-primer-admin';

// Script del primer administrador y GET /api/health contra PostgreSQL de pruebas real. NO está en jest-postgres-e2e.json:
// necesita que no haya ningún usuario con rol "administrador" (otras suites los crean en la misma base y en paralelo), así
// que corre aparte, con su propia config y una base sin administradores:
//   jest --config test/jest-admin-inicial-e2e.json --runInBand
jest.setTimeout(120_000);

const CLAVE = 'Clave-ficticia-2026';
const CORREO = 'primer.admin.e2e@example.test';

describe('Primer administrador y healthcheck con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ADMIN_EMAIL: CORREO, ADMIN_PASSWORD: CLAVE, ...extra });
  const adminsEnBase = () => prisma.usuarios.count({ where: { roles: { nombre: 'administrador' } } });
  const limpiar = () => prisma.usuarios.deleteMany({ where: { correo_electronico: { in: [CORREO, 'otro.admin.e2e@example.test'] } } });

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AlmacenLimiteLoginRuta)
      .useValue(new AlmacenLimiteLoginRuta(1_000_000))
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    await limpiar();
    if ((await adminsEnBase()) !== 0) throw new Error('Esta suite necesita una base de pruebas sin usuarios administrador');
  });

  afterAll(async () => {
    await limpiar();
    await app?.close();
  });

  describe('GET /api/health', () => {
    it('200 sin autenticación con la base arriba, solo con el estado', async () => {
      const r = await request(app.getHttpServer()).get('/api/health');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ estado: 'ok', base_de_datos: 'ok' });
      expect(r.headers['www-authenticate']).toBeUndefined();
    });

    it('con una Authorization inválida igual responde 200 (no pasa por el guard)', async () => {
      const r = await request(app.getHttpServer()).get('/api/health').set('Authorization', 'Bearer basura');
      expect(r.status).toBe(200);
    });

    it('con la base caída (consulta rechazada) responde 503 sin detalles', async () => {
      const espia = jest.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connect ECONNREFUSED 10.1.2.3:5432 postgres 16.4'));
      try {
        const r = await request(app.getHttpServer()).get('/api/health');
        expect(r.status).toBe(503);
        expect(r.body).toEqual({ estado: 'error', base_de_datos: 'error' });
        expect(JSON.stringify(r.body) + JSON.stringify(r.headers)).not.toMatch(/ECONNREFUSED|10\.1\.2\.3|16\.4/);
      } finally {
        espia.mockRestore();
      }
      expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(200);
    });

    it('no expone la versión del servidor en cabeceras ni cuerpo', async () => {
      const r = await request(app.getHttpServer()).get('/api/health');
      expect(JSON.stringify(r.body)).not.toMatch(/version|postgres|prisma|nest/i);
    });
  });

  describe('crear primer administrador', () => {
    it('contraseña débil: falla y no crea nada', async () => {
      const r = await crearPrimerAdmin(prisma, env({ ADMIN_PASSWORD: 'corta' }));
      expect(r).toEqual({ codigo: 1, mensaje: MENSAJES.CONTRASENA_CORTA });
      expect(await adminsEnBase()).toBe(0);
    });

    it('correo inválido: falla y no crea nada', async () => {
      expect((await crearPrimerAdmin(prisma, env({ ADMIN_EMAIL: 'sin-arroba' }))).codigo).toBe(1);
      expect(await adminsEnBase()).toBe(0);
    });

    it('crea el administrador; el hash coincide con el del login y ambos logins lo aceptan', async () => {
      const r = await crearPrimerAdmin(prisma, env({ ADMIN_EMAIL: CORREO.toUpperCase() }));
      expect(r.codigo).toBe(0);
      expect(r.mensaje).not.toContain(CLAVE);
      expect(await adminsEnBase()).toBe(1);

      const fila = await prisma.usuarios.findUniqueOrThrow({ where: { correo_electronico: CORREO }, include: { roles: true } });
      expect(fila.roles.nombre).toBe('administrador');
      expect(fila.activo).toBe(true);
      expect(fila.password_hash).not.toBe(CLAVE);
      expect(await bcrypt.compare(CLAVE, fila.password_hash!)).toBe(true);

      const ruta = await request(app.getHttpServer()).post('/api/ruta/auth/login').send({ correo_electronico: CORREO, contrasena: CLAVE });
      expect(ruta.status).toBe(200);
      expect(ruta.body.usuario.rol).toBe('supervisor');
      const emilio = await request(app.getHttpServer()).post('/api/auth/login').send({ correo_electronico: CORREO, contrasena: CLAVE });
      expect(emilio.status).toBe(201); // POST /auth/login de Emilio responde 201
      expect(JSON.stringify([ruta.body, emilio.body])).not.toContain(fila.password_hash!);
    });

    it('repetir (mismo o distinto correo) falla con mensaje claro y no crea otro', async () => {
      expect(await crearPrimerAdmin(prisma, env())).toEqual({ codigo: 1, mensaje: MENSAJES.YA_EXISTE_ADMIN });
      expect(await crearPrimerAdmin(prisma, env({ ADMIN_EMAIL: 'otro.admin.e2e@example.test' }))).toEqual({ codigo: 1, mensaje: MENSAJES.YA_EXISTE_ADMIN });
      expect(await adminsEnBase()).toBe(1);
    });

    it('un administrador desactivado también cuenta como existente', async () => {
      await prisma.usuarios.update({ where: { correo_electronico: CORREO }, data: { activo: false } });
      expect((await crearPrimerAdmin(prisma, env({ ADMIN_EMAIL: 'otro.admin.e2e@example.test' }))).mensaje).toBe(MENSAJES.YA_EXISTE_ADMIN);
      expect(await adminsEnBase()).toBe(1);
    });

    it('dos ejecuciones simultáneas crean exactamente un administrador', async () => {
      await limpiar();
      const resultados = await Promise.all([
        crearPrimerAdmin(prisma, env()),
        crearPrimerAdmin(prisma, env({ ADMIN_EMAIL: 'otro.admin.e2e@example.test' })),
        crearPrimerAdmin(prisma, env()),
      ]);
      expect(resultados.filter((r) => r.codigo === 0)).toHaveLength(1);
      expect(resultados.filter((r) => r.codigo === 1)).toHaveLength(2);
      expect(await adminsEnBase()).toBe(1);
    });

    it('espera el candado de aviso: mientras otra sesión lo tiene no crea nada, y al soltarlo ya ve al administrador', async () => {
      await limpiar();
      let soltar!: () => void;
      let tomado!: () => void;
      const alTomar = new Promise<void>((r) => (tomado = r));
      const enEspera = new Promise<void>((r) => (soltar = r));
      const sesionAjena = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LLAVE_CANDADO})`;
        tomado();
        await enEspera;
      });
      await alTomar;
      let termino = false;
      const ejecucion = crearPrimerAdmin(prisma, env()).then((r) => ((termino = true), r));
      await new Promise((r) => setTimeout(r, 1000));
      expect(termino).toBe(false);
      expect(await adminsEnBase()).toBe(0);
      soltar();
      await sesionAjena;
      expect((await ejecucion).codigo).toBe(0);
      expect(await adminsEnBase()).toBe(1);
    });

    it('el CLI (ejecutarCli) devuelve 0 al crear y 1 al repetir, sin imprimir la contraseña', async () => {
      await limpiar();
      const log: string[] = [];
      const err: string[] = [];
      const e = env({ DATABASE_URL: process.env.DATABASE_URL });
      expect(await ejecutarCli(e, (m) => log.push(m), (m) => err.push(m))).toBe(0);
      expect(await ejecutarCli(e, (m) => log.push(m), (m) => err.push(m))).toBe(1);
      expect(err).toEqual([MENSAJES.YA_EXISTE_ADMIN]);
      expect([...log, ...err].join('\n')).not.toContain(CLAVE);
      expect(await adminsEnBase()).toBe(1);
    });
  });
});
