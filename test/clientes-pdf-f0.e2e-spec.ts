import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// GET /api/clientes/:clienteId/diagnostico-inicial/pdf por HTTP contra PostgreSQL de pruebas real. Portada de
// f0-pdf.e2e de Isaac (CP-50: application/pdf y %PDF-; CP-53: acceso por rol) más administrador financiero (403),
// cliente pausado, id inválido, autorización inactiva y los encabezados de descarga.
jest.setTimeout(120_000);

const prefix = `CLI-PDF-HTTP-${randomUUID().slice(0, 8)}`;

describe('PDF del F0 por HTTP con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let administrador: string;
  let financiero: string;
  let tA: string;
  let tB: string;
  let tAux: string;
  let tAdmin: string;
  let tFin: string;

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];

  const pedir = (ruta: string, token?: string) => {
    const r = request(app.getHttpServer()).get(ruta).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const ruta = (id: string) => `/api/clientes/${id}/diagnostico-inicial/pdf`;

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string) {
    const fila = await prisma.usuarios.create({
      data: { rol_id: rolId, nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo: true },
    });
    userIds.push(fila.id);
    return fila.id;
  }
  async function cliente(asesor: string, sufijo: string, pausado = false) {
    const fila = await prisma.clientes.create({
      data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, pausado },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function autorizar(clienteId: string, auxiliarId: string, activo: boolean) {
    const fila = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo } });
    autorizacionIds.push(fila.id);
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

    const rolAsesor = await rol('asesor');
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    auxiliar = await usuario(await rol('auxiliar administrativo'), 'auxiliar');
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tB, tAux, tAdmin, tFin] = await Promise.all([asesorA, asesorB, auxiliar, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-50 la ruta responde 200, Content-Type application/pdf y el cuerpo empieza con %PDF-', async () => {
    const id = await cliente(asesorA, 'cp50');
    const r = await pedir(ruta(id), tA).expect(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toContain(`F0-${id}.pdf`);
    const cuerpo = r.body as Buffer;
    expect(cuerpo.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(cuerpo.length).toBeGreaterThan(500);
  });

  it('CP-53 asesor ajeno 404; auxiliar sin autorización 404; sin token 401; asesor dueño, auxiliar autorizado y administrador 200', async () => {
    const id = await cliente(asesorA, 'cp53');
    await pedir(ruta(id), tB).expect(404);
    await pedir(ruta(id), tAux).expect(404);
    await pedir(ruta(id)).expect(401);
    await pedir(ruta(id), tA).expect(200);
    await autorizar(id, auxiliar, true);
    await pedir(ruta(id), tAux).expect(200);
    await pedir(ruta(id), tAdmin).expect(200);
  });

  it('el administrador financiero recibe 403 aunque el cliente exista', async () => {
    const id = await cliente(asesorA, 'fin');
    await pedir(ruta(id), tFin).expect(403);
  });

  it('una autorización inactiva del auxiliar da 404', async () => {
    const id = await cliente(asesorA, 'inactiva');
    await autorizar(id, auxiliar, false);
    await pedir(ruta(id), tAux).expect(404);
  });

  it('un cliente pausado se puede descargar (lectura)', async () => {
    const id = await cliente(asesorA, 'pausado', true);
    const r = await pedir(ruta(id), tA).expect(200);
    expect((r.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('un id que no es UUID o un cliente inexistente dan 404', async () => {
    await pedir(ruta('no-es-uuid'), tA).expect(404);
    await pedir(ruta(randomUUID()), tA).expect(404);
  });
});
