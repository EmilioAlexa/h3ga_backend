import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { AlmacenLimiteLoginRuta } from '../src/gestion/sesion/limite-login-ruta';

// POST /api/ruta/auth/login contra PostgreSQL de pruebas real. Portada de CP-69 a CP-73 y CP-80 del login de Isaac (200 con
// access_token, expires_in y usuario { id, nombre, rol }; correo sin distinguir mayúsculas; el token lo acepta el guard
// en una ruta de Ruta; 401 iguales; sin hash en las respuestas; 400; token vencido 401), más el mapa de roles, el
// administrador financiero (403), el usuario inactivo y que el login de Emilio y Finanzas (POST /api/auth/login) siga
// igual. Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `SES-RUTA-${randomUUID().slice(0, 10)}`;
const CLAVE = 'Clave-ficticia-2026';

describe('Login de compatibilidad de Ruta con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const correo = (sufijo: string) => `${prefix}.${sufijo}@example.test`.toLowerCase();
  const usuarios: Record<string, { id: string; correo: string }> = {};
  let hashCache: string;

  const loginRuta = (cuerpo: object) => request(app.getHttpServer()).post('/api/ruta/auth/login').send(cuerpo);
  const loginEmilio = (cuerpo: object) => request(app.getHttpServer()).post('/api/auth/login').send(cuerpo);
  const entrar = (clave: string) => loginRuta({ correo_electronico: usuarios[clave].correo, contrasena: CLAVE });

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(clave: string, nombreRol: string, extra: Record<string, unknown> = {}) {
    const fila = await prisma.usuarios.create({
      data: { rol_id: await rol(nombreRol), nombre: 'Prueba', apellido_paterno: `${prefix}-${clave}`, correo_electronico: correo(clave), activo: true, password_hash: hashCache, ...extra },
    });
    userIds.push(fila.id);
    usuarios[clave] = { id: fila.id, correo: fila.correo_electronico };
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      // Esta suite hace muchos intentos fallidos desde la misma IP: se neutraliza también el límite propio del login de Ruta.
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
    jwt = app.get(JwtService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }

    hashCache = await bcrypt.hash(CLAVE, 4);
    await usuario('asesor', 'asesor');
    await usuario('auxiliar', 'auxiliar administrativo');
    await usuario('admin', 'administrador');
    await usuario('financiero', 'administrador financiero');
    await usuario('inactivo', 'asesor', { activo: false });
    await usuario('sinclave', 'asesor', { password_hash: null });
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-69 login correcto de los 3 roles mapeados: 200 con access_token, expires_in y usuario { id, nombre, rol }', async () => {
    const casos: Array<[string, string]> = [['asesor', 'asesor'], ['auxiliar', 'auxiliar'], ['admin', 'supervisor']];
    for (const [clave, rolEsperado] of casos) {
      const r = await entrar(clave).expect(200);
      expect(Object.keys(r.body).sort()).toEqual(['access_token', 'expires_in', 'usuario']);
      expect(r.body.usuario).toEqual({ id: usuarios[clave].id, nombre: `Prueba ${prefix}-${clave}`, rol: rolEsperado });
      const payload = jwt.decode<{ exp: number; iat: number }>(r.body.access_token);
      expect(r.body.expires_in).toBe(payload.exp - payload.iat);
      expect(r.body.expires_in).toBeGreaterThan(0);
    }
  });

  it('CP-69 el correo no distingue mayúsculas', async () => {
    const r = await loginRuta({ correo_electronico: usuarios.asesor.correo.toUpperCase(), contrasena: CLAVE }).expect(200);
    expect(r.body.usuario.id).toBe(usuarios.asesor.id);
  });

  it('CP-70 el token es el de Emilio: mismos claims (sub y rol_id), misma vigencia, y lo acepta el guard en una ruta de Ruta', async () => {
    for (const clave of ['asesor', 'auxiliar', 'admin']) {
      const ruta = (await entrar(clave).expect(200)).body;
      const emilio = (await loginEmilio({ correo_electronico: usuarios[clave].correo, contrasena: CLAVE }).expect(201)).body;
      const a = jwt.decode<Record<string, number | string>>(ruta.access_token);
      const b = jwt.decode<Record<string, number | string>>(emilio.access_token);
      expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
      expect(a).toMatchObject({ sub: usuarios[clave].id, rol_id: b.rol_id });
      expect((a.exp as number) - (a.iat as number)).toBe((b.exp as number) - (b.iat as number));
      await request(app.getHttpServer()).get('/api/ruta/clientes').set('Authorization', `Bearer ${ruta.access_token}`).expect(200);
      // y el token de Emilio también funciona en la ruta de Ruta (es el mismo formato)
      await request(app.getHttpServer()).get('/api/ruta/clientes').set('Authorization', `Bearer ${emilio.access_token}`).expect(200);
    }
  });

  it('el token del login de Ruta funciona también en las demás rutas protegidas (/api/auth/me y /api/finanzas/contratos)', async () => {
    const t = (await entrar('admin').expect(200)).body.access_token;
    const me = await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', `Bearer ${t}`).expect(200);
    expect(me.body.roles).toEqual({ nombre: 'administrador' });
    await request(app.getHttpServer()).get('/api/finanzas/contratos').set('Authorization', `Bearer ${t}`).expect(200);
  });

  it('el administrador financiero con credenciales válidas recibe 403 sin token; con contraseña incorrecta, 401', async () => {
    const r = await entrar('financiero').expect(403);
    expect(r.body).not.toHaveProperty('access_token');
    expect(r.body.message).toBe('Tu rol no tiene acceso a Ruta.');
    await loginRuta({ correo_electronico: usuarios.financiero.correo, contrasena: 'incorrecta' }).expect(401);
  });

  it('CP-71 contraseña incorrecta, correo inexistente, usuario inactivo y sin contraseña responden 401 con el mismo mensaje', async () => {
    const respuestas = await Promise.all([
      loginRuta({ correo_electronico: usuarios.asesor.correo, contrasena: 'incorrecta-ficticia' }),
      loginRuta({ correo_electronico: correo('no-existe'), contrasena: CLAVE }),
      entrar('inactivo'),
      entrar('sinclave'),
    ]);
    for (const r of respuestas) expect(r.status).toBe(401);
    expect(new Set(respuestas.map((r) => r.body.message))).toEqual(new Set(['Correo o contraseña incorrectos.']));
  });

  it('un token emitido antes de desactivar al usuario deja de funcionar de inmediato (401)', async () => {
    await usuario('apagable', 'asesor');
    const t = (await entrar('apagable').expect(200)).body.access_token;
    await request(app.getHttpServer()).get('/api/ruta/clientes').set('Authorization', `Bearer ${t}`).expect(200);
    await prisma.usuarios.update({ where: { id: usuarios.apagable.id }, data: { activo: false } });
    await request(app.getHttpServer()).get('/api/ruta/clientes').set('Authorization', `Bearer ${t}`).expect(401);
  });

  it('CP-72 ninguna respuesta del login incluye el hash ni la contraseña', async () => {
    const respuestas = [await entrar('asesor'), await entrar('financiero'), await entrar('inactivo')];
    for (const r of respuestas) {
      expect(r.text).not.toContain(hashCache);
      expect(r.text).not.toMatch(/password_hash|contrasena/i);
    }
  });

  it('CP-73 cuerpo sin correo o sin contraseña, correo inválido, contraseña vacía o larga y campos extra responden 400', async () => {
    const malos: object[] = [
      {},
      { correo_electronico: usuarios.asesor.correo },
      { contrasena: CLAVE },
      { correo_electronico: 'no-es-correo', contrasena: CLAVE },
      { correo_electronico: usuarios.asesor.correo, contrasena: '' },
      { correo_electronico: usuarios.asesor.correo, contrasena: 'x'.repeat(129) },
      { correo_electronico: usuarios.asesor.correo, contrasena: CLAVE, rol: 'supervisor' },
    ];
    for (const m of malos) await loginRuta(m).expect(400);
  });

  it('una contraseña corta (menos de 8) pasa la validación y responde 401, no 400 (como en Isaac)', async () => {
    await loginRuta({ correo_electronico: usuarios.asesor.correo, contrasena: 'x' }).expect(401);
  });

  it('CP-80 un token vencido emitido por este login responde 401 en una ruta protegida', async () => {
    const vencido = await jwt.signAsync({ sub: usuarios.asesor.id, rol_id: 1 }, { expiresIn: -10 });
    await request(app.getHttpServer()).get('/api/ruta/clientes').set('Authorization', `Bearer ${vencido}`).expect(401);
  });

  it('el login de Emilio y Finanzas (POST /api/auth/login) sigue igual: 201, access_token y usuario con rol_id, sin expires_in ni rol', async () => {
    for (const clave of ['asesor', 'admin', 'financiero']) {
      const r = await loginEmilio({ correo_electronico: usuarios[clave].correo, contrasena: CLAVE }).expect(201);
      expect(Object.keys(r.body).sort()).toEqual(['access_token', 'usuario']);
      expect(Object.keys(r.body.usuario).sort()).toEqual(['apellido_materno', 'apellido_paterno', 'correo_electronico', 'id', 'nombre', 'rol_id']);
      expect(r.body).not.toHaveProperty('expires_in');
      expect(r.body.usuario).not.toHaveProperty('rol');
    }
    await loginEmilio({ correo_electronico: usuarios.inactivo.correo, contrasena: CLAVE }).expect(401);
    // el financiero sigue entrando por el login de Finanzas y a sus rutas
    const t = (await loginEmilio({ correo_electronico: usuarios.financiero.correo, contrasena: CLAVE }).expect(201)).body.access_token;
    await request(app.getHttpServer()).get('/api/finanzas/contratos').set('Authorization', `Bearer ${t}`).expect(200);
  });

  it('el login de Ruta no crea ni modifica datos: la fila del usuario queda igual', async () => {
    const antes = await prisma.usuarios.findUniqueOrThrow({ where: { id: usuarios.asesor.id } });
    await entrar('asesor').expect(200);
    expect(await prisma.usuarios.findUniqueOrThrow({ where: { id: usuarios.asesor.id } })).toEqual(antes);
  });
});
