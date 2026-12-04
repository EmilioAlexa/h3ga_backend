import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// PATCH /api/ruta/auth/contrasena contra PostgreSQL de pruebas real. Portada de CP-86 a CP-92 del cambio de contraseña de
// Isaac (204 sin cuerpo y el login con la nueva; la actual incorrecta 400, no 401; la nueva igual 400; cuerpo inválido 400;
// sin token 401; usuario inactivo 401; sin hash en las respuestas), más administrador financiero 403, solo la propia
// contraseña, cambios simultáneos y el límite propio de 5 por minuto. Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `SES-PASS-${randomUUID().slice(0, 10)}`;
const INICIAL = 'Inicial-ficticia-1';

describe('Cambio de la contraseña propia con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const usuarios: Record<string, { id: string; correo: string }> = {};

  const correo = (sufijo: string) => `${prefix}.${sufijo}@example.test`.toLowerCase();
  const token = (clave: string) => jwt.signAsync({ sub: usuarios[clave].id, rol_id: 1 });
  const cambiar = (t: string | undefined, cuerpo: object) => {
    const r = request(app.getHttpServer()).patch('/api/ruta/auth/contrasena');
    return (t ? r.set('Authorization', `Bearer ${t}`) : r).send(cuerpo);
  };
  const entrar = (clave: string, contrasena: string) =>
    request(app.getHttpServer()).post('/api/auth/login').send({ correo_electronico: usuarios[clave].correo, contrasena });
  const hashDe = async (clave: string) => (await prisma.usuarios.findUniqueOrThrow({ where: { id: usuarios[clave].id } })).password_hash;

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(clave: string, nombreRol: string, extra: Record<string, unknown> = {}) {
    const fila = await prisma.usuarios.create({
      data: { rol_id: await rol(nombreRol), nombre: 'Prueba', apellido_paterno: `${prefix}-${clave}`, correo_electronico: correo(clave), activo: true, password_hash: await bcrypt.hash(INICIAL, 4), ...extra },
    });
    userIds.push(fila.id);
    usuarios[clave] = { id: fila.id, correo: fila.correo_electronico };
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }
    await usuario('asesor', 'asesor');
    await usuario('auxiliar', 'auxiliar administrativo');
    await usuario('admin', 'administrador');
    await usuario('financiero', 'administrador financiero');
    await usuario('otro', 'asesor');
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-86 cada rol cambia la suya: 204 sin cuerpo; el login funciona con la nueva y ya no con la vieja', async () => {
    for (const clave of ['asesor', 'auxiliar', 'admin']) {
      const nueva = `Nueva-${clave}-ficticia-2`;
      const r = await cambiar(await token(clave), { contrasena_actual: INICIAL, contrasena_nueva: nueva }).expect(204);
      expect(r.text).toBe('');
      await entrar(clave, nueva).expect(201);
      await entrar(clave, INICIAL).expect(401);
      expect(await bcrypt.compare(nueva, (await hashDe(clave))!)).toBe(true);
      expect((await hashDe(clave))!).toMatch(/^\$2[aby]\$12\$/);
    }
  });

  it('CP-87 la actual incorrecta responde 400 (no 401) con su mensaje y no cambia nada', async () => {
    const antes = await hashDe('otro');
    const r = await cambiar(await token('otro'), { contrasena_actual: 'otra-incorrecta', contrasena_nueva: 'Nueva-ficticia-9' }).expect(400);
    expect(r.body.message).toBe('La contraseña actual es incorrecta.');
    expect(await hashDe('otro')).toBe(antes);
  });

  it('CP-88 la nueva igual a la actual responde 400 y no cambia nada', async () => {
    const antes = await hashDe('otro');
    const r = await cambiar(await token('otro'), { contrasena_actual: INICIAL, contrasena_nueva: INICIAL }).expect(400);
    expect(r.body.message).toBe('La contraseña nueva debe ser distinta de la actual.');
    expect(await hashDe('otro')).toBe(antes);
  });

  it('CP-89 cuerpo inválido (falta, nueva corta o larga, tipos erróneos, campos extra, más de 72 bytes) responde 400', async () => {
    const antes = await hashDe('otro');
    const t = await token('otro');
    const malos: object[] = [
      {},
      { contrasena_actual: INICIAL },
      { contrasena_nueva: 'Nueva-ficticia-9' },
      { contrasena_actual: INICIAL, contrasena_nueva: 'x'.repeat(7) },
      { contrasena_actual: INICIAL, contrasena_nueva: 'x'.repeat(73) },
      { contrasena_actual: 1, contrasena_nueva: 2 },
      { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9', usuario_id: usuarios.asesor.id },
      { contrasena_actual: INICIAL, contrasena_nueva: 'ñ'.repeat(40) },
    ];
    for (const cuerpo of malos) await cambiar(t, cuerpo).expect(400);
    expect(await hashDe('otro')).toBe(antes);
  });

  it('CP-90 sin token 401 y con token inválido 401; una nueva de 72 caracteres es válida', async () => {
    await cambiar(undefined, { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9' }).expect(401);
    await cambiar('token-invalido', { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9' }).expect(401);
    const larga = 'A1-'.padEnd(72, 'z');
    await cambiar(await token('otro'), { contrasena_actual: INICIAL, contrasena_nueva: larga }).expect(204);
    await entrar('otro', larga).expect(201);
    await cambiar(await token('otro'), { contrasena_actual: larga, contrasena_nueva: INICIAL }).expect(204);
  });

  it('el administrador financiero recibe 403 (no tiene acceso a Ruta) y su contraseña no cambia', async () => {
    const antes = await hashDe('financiero');
    await cambiar(await token('financiero'), { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9' }).expect(403);
    expect(await hashDe('financiero')).toBe(antes);
  });

  it('CP-91 un usuario inactivo (token anterior) o sin contraseña recibe 401 y no se modifica', async () => {
    await usuario('apagado', 'asesor');
    const t = await token('apagado');
    await prisma.usuarios.update({ where: { id: usuarios.apagado.id }, data: { activo: false } });
    const antes = await hashDe('apagado');
    await cambiar(t, { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9' }).expect(401);
    expect(await hashDe('apagado')).toBe(antes);

    await usuario('sinclave', 'asesor', { password_hash: null });
    await cambiar(await token('sinclave'), { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-ficticia-9' }).expect(401);
    expect(await hashDe('sinclave')).toBeNull();
  });

  it('solo cambia la contraseña del usuario del token: las de los demás quedan igual', async () => {
    await usuario('propio', 'asesor');
    const otros = { a: await hashDe('asesor'), b: await hashDe('financiero'), c: await hashDe('otro') };
    await cambiar(await token('propio'), { contrasena_actual: INICIAL, contrasena_nueva: 'Nueva-propia-ficticia' }).expect(204);
    expect({ a: await hashDe('asesor'), b: await hashDe('financiero'), c: await hashDe('otro') }).toEqual(otros);
  });

  it('CP-92 ninguna respuesta incluye el hash ni las contraseñas', async () => {
    const hash = (await hashDe('otro'))!;
    const t = await token('otro');
    for (const cuerpo of [
      { contrasena_actual: 'incorrecta-ficticia', contrasena_nueva: 'Nueva-ficticia-9' },
      { contrasena_actual: INICIAL, contrasena_nueva: INICIAL },
      {},
    ]) {
      const r = await cambiar(t, cuerpo);
      expect(r.text).not.toContain(hash);
      expect(r.text).not.toContain('Nueva-ficticia-9');
      expect(r.text).not.toMatch(/password_hash/);
    }
  });

  it('dos cambios simultáneos con la misma actual dejan exactamente una contraseña nueva: un 204 y ningún 500', async () => {
    await usuario('carrera', 'asesor');
    const t = await token('carrera');
    const r = await Promise.all(['Nueva-A-ficticia-1', 'Nueva-B-ficticia-2'].map((nueva) => cambiar(t, { contrasena_actual: INICIAL, contrasena_nueva: nueva })));
    const estados = r.map((x) => x.status).sort();
    expect(estados.filter((e) => e === 204)).toHaveLength(1);
    expect(estados.every((e) => [204, 400, 409].includes(e))).toBe(true);
    const hash = (await hashDe('carrera'))!;
    const aceptadas = await Promise.all(['Nueva-A-ficticia-1', 'Nueva-B-ficticia-2'].map((p) => bcrypt.compare(p, hash)));
    expect(aceptadas.filter(Boolean)).toHaveLength(1);
  });
});

describe('Límite propio del cambio de contraseña (5 por minuto) con el limitador real', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('los primeros 5 intentos llegan a la ruta (401 sin token) y el sexto responde 429', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 6; i++) {
      estados.push((await request(app.getHttpServer()).patch('/api/ruta/auth/contrasena').send({ contrasena_actual: 'x', contrasena_nueva: 'x'.repeat(8) })).status);
    }
    expect(estados).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
