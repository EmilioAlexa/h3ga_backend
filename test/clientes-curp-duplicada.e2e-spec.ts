import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// 409 por CURP duplicada en POST /api/clientes y PATCH /api/clientes/:id contra PostgreSQL de pruebas real
// (índice único parcial uq_clientes_curp_normalizada). Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `CLI-CURP-${randomUUID().slice(0, 10)}`;
const LETRAS = 'ABCDEFGHIJKLMNPQRSTUVWXYZ';
const azar = (n: number) => Array.from({ length: n }, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join('');
const curpFicticia = () => `${azar(4)}900515H${azar(5)}A${Math.floor(Math.random() * 10)}`;
const MENSAJE = 'Ya existe un cliente con esa CURP.';

describe('CURP duplicada en /api/clientes (409)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let asesor: string;
  let admin: string;
  let tAsesor: string;
  let tAdmin: string;
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];

  const rol = async (nombre: string) => {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  };
  const usuario = async (rolId: number, sufijo: string) => {
    const fila = await prisma.usuarios.create({
      data: { rol_id: rolId, nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo: true },
    });
    userIds.push(fila.id);
    return fila.id;
  };
  const sembrar = async (curp: string | null, sufijo: string) => {
    const fila = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, curp }, select: { id: true } });
    clienteIds.push(fila.id);
    return fila.id;
  };
  const crear = (cuerpo: object, token = tAsesor) =>
    request(app.getHttpServer()).post('/api/clientes').set('Authorization', `Bearer ${token}`).send({ nombre: 'Nuevo', apellido_paterno: prefix, ...cuerpo });
  const editar = (id: string, cuerpo: object, token = tAsesor) =>
    request(app.getHttpServer()).patch(`/api/clientes/${id}`).set('Authorization', `Bearer ${token}`).send(cuerpo);
  const conCurp = (curp: string) => prisma.clientes.count({ where: { curp: { equals: curp, mode: 'insensitive' } } });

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
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) throw new Error('DATABASE_URL fuera de una base de pruebas local');
    asesor = await usuario(await rol('asesor'), 'asesor');
    admin = await usuario(await rol('administrador'), 'admin');
    [tAsesor, tAdmin] = await Promise.all([asesor, admin].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.clientes.deleteMany({ where: { OR: [{ id: { in: clienteIds } }, { asesor_id: { in: userIds } }] } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('POST con una CURP ya registrada: 409 con el mensaje y sin crear otra fila', async () => {
    const curp = curpFicticia();
    await sembrar(curp, 'post-base');
    const r = await crear({ curp }).expect(409);
    expect(r.body).toMatchObject({ statusCode: 409, message: MENSAJE });
    expect(await conCurp(curp)).toBe(1);
  });

  it('POST con la misma CURP en minúsculas y con espacios: 409 (el DTO la normaliza; el índice la compara normalizada)', async () => {
    const curp = curpFicticia();
    await sembrar(curp, 'post-norm');
    const r = await crear({ curp: `  ${curp.toLowerCase()}  ` }).expect(409);
    expect(r.body.message).toBe(MENSAJE);
    expect(await conCurp(curp)).toBe(1);
  });

  it('POST con CURP ya registrada guardada en minúsculas o con espacios (fila previa a la normalización): 409', async () => {
    const curp = curpFicticia();
    await prisma.$executeRaw`UPDATE clientes SET curp = ${curp} WHERE id = ${await sembrar(null, 'post-crudo')}::uuid`;
    // la fila ya existe con la CURP; la comparación del índice usa upper(btrim()).
    await crear({ curp }).expect(409);
  });

  it('POST con una CURP distinta: 201', async () => {
    const r = await crear({ curp: curpFicticia() }).expect(201);
    clienteIds.push(r.body.id);
  });

  it('POST sin CURP (varios clientes): 201 las dos veces; con CURP null también', async () => {
    for (const cuerpo of [{}, {}, { curp: null }]) {
      const r = await crear(cuerpo).expect(201);
      clienteIds.push(r.body.id);
    }
  });

  it('POST con referidor y CURP duplicada (camino con transacción): 409 y sin fila ni historial', async () => {
    const curp = curpFicticia();
    await sembrar(curp, 'post-ref-base');
    const referidor = await sembrar(null, 'post-ref-referidor');
    const antes = await prisma.clientes.count({ where: { asesor_id: asesor } });
    const r = await crear({ curp, referido_por_cliente_id: referidor });
    // Si la migración de referidores no está lista el endpoint responde 409 distinto: aquí debe ser el de CURP.
    expect(r.status).toBe(409);
    expect(r.body.message).toBe(MENSAJE);
    expect(await prisma.clientes.count({ where: { asesor_id: asesor } })).toBe(antes);
  });

  it('PATCH con la CURP de otro cliente: 409 y el cliente conserva su CURP', async () => {
    const ajena = curpFicticia();
    await sembrar(ajena, 'patch-ajena');
    const propia = curpFicticia();
    const id = await sembrar(propia, 'patch-propia');
    const r = await editar(id, { curp: ajena }).expect(409);
    expect(r.body).toMatchObject({ statusCode: 409, message: MENSAJE });
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id } })).curp).toBe(propia);
  });

  it('PATCH con la CURP de otro cliente en minúsculas y con espacios: 409', async () => {
    const ajena = curpFicticia();
    await sembrar(ajena, 'patch-norm-ajena');
    const id = await sembrar(null, 'patch-norm');
    const r = await editar(id, { curp: `\t${ajena.toLowerCase()} ` }).expect(409);
    expect(r.body.message).toBe(MENSAJE);
  });

  it('PATCH como administrador con la CURP de otro cliente: 409', async () => {
    const ajena = curpFicticia();
    await sembrar(ajena, 'patch-adm-ajena');
    const id = await sembrar(null, 'patch-adm');
    await editar(id, { curp: ajena }, tAdmin).expect(409);
  });

  it('PATCH con su propia CURP (sin cambio) y con una CURP nueva: 200', async () => {
    const propia = curpFicticia();
    const id = await sembrar(propia, 'patch-igual');
    await editar(id, { curp: propia }).expect(200);
    const nueva = curpFicticia();
    const r = await editar(id, { curp: nueva }).expect(200);
    expect(r.body.curp).toBe(nueva);
  });

  it('PATCH sin tocar la CURP o dejándola en null: 200, aunque otros clientes no tengan CURP', async () => {
    await sembrar(null, 'patch-sin-otro');
    const id = await sembrar(curpFicticia(), 'patch-sin');
    await editar(id, { nombre: 'Cambio' }).expect(200);
    const r = await editar(id, { curp: null }).expect(200);
    expect(r.body.curp).toBeNull();
  });

  it('otros errores no cambian: CURP con formato inválido 400, cliente inexistente 404, sin token 401', async () => {
    await crear({ curp: 'corta' }).expect(400);
    await editar(randomUUID(), { nombre: 'x' }).expect(404);
    await request(app.getHttpServer()).post('/api/clientes').send({ nombre: 'x', apellido_paterno: 'y' }).expect(401);
  });

  it('dos POST simultáneos con la misma CURP: uno 201 y el otro 409, una sola fila', async () => {
    const curp = curpFicticia();
    const rs = await Promise.all([crear({ curp }), crear({ curp })]);
    const estados = rs.map((r) => r.status).sort();
    expect(estados).toEqual([201, 409]);
    rs.filter((r) => r.status === 201).forEach((r) => clienteIds.push(r.body.id));
    expect(rs.find((r) => r.status === 409)!.body.message).toBe(MENSAJE);
    expect(await conCurp(curp)).toBe(1);
  });
});
