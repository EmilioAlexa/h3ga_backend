import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Catálogos del F0 y objetivos específicos del cliente contra PostgreSQL de pruebas real. Siembra sus datos (y los
// objetivos del catálogo solo si faltan) y borra lo que creó. Portada de CP-77 (objetivos: asesor dueño 200, ajeno 404,
// auxiliar 403, administrador 200, sin datos lista vacía) y de la prueba de PUT objetivos de Isaac, más pausados,
// administrador financiero (403), atomicidad y PUT simultáneos.
jest.setTimeout(120_000);

const prefix = `CLI-OBJ-${randomUUID().slice(0, 10)}`;

interface Fila {
  id: number;
  nombre: string;
}
interface Objetivo {
  cliente_id: string;
  objetivo_id: number;
}

describe('Catálogos del F0 y objetivos específicos con PostgreSQL de pruebas', () => {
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
  let objetivos: number[] = [];

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];
  const catalogoCreado: number[] = [];

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'put', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const rutaObjetivos = (clienteId: string) => `/api/clientes/${clienteId}/objetivos-especificos`;
  const ids = (cuerpo: Objetivo[]) => cuerpo.map((o) => o.objetivo_id);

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

    // Objetivos del catálogo: se usan los que existan (sembrados por las migraciones) y se completan hasta 4 si faltan.
    let existentes = await prisma.objetivo_especifico_inicial.findMany({ orderBy: { id: 'asc' }, take: 4 });
    for (let i = existentes.length; i < 4; i++) {
      const fila = await prisma.objetivo_especifico_inicial.create({ data: { nombre: `${prefix} objetivo ${i}` } });
      catalogoCreado.push(fila.id);
    }
    existentes = await prisma.objetivo_especifico_inicial.findMany({ orderBy: { id: 'asc' }, take: 4 });
    objetivos = existentes.map((o) => o.id);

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
      await prisma.cliente_objetivos_especificos.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.objetivo_especifico_inicial.deleteMany({ where: { id: { in: catalogoCreado } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('los 4 catálogos devuelven id y nombre ordenados por id para asesor, auxiliar administrativo y administrador', async () => {
    const tablas: Array<[string, () => Promise<Fila[]>]> = [
      ['/api/catalogos/regimenes', () => prisma.regimen_principal.findMany({ orderBy: { id: 'asc' } })],
      ['/api/catalogos/leyes-probables', () => prisma.ley_probable.findMany({ orderBy: { id: 'asc' } })],
      ['/api/catalogos/afores', () => prisma.afore.findMany({ orderBy: { id: 'asc' } })],
      ['/api/catalogos/objetivos-especificos', () => prisma.objetivo_especifico_inicial.findMany({ orderBy: { id: 'asc' } })],
    ];
    for (const [ruta, leer] of tablas) {
      const esperado = await leer();
      for (const token of [tA, tAux, tAdmin]) {
        const cuerpo = (await pedir('get', ruta, token).expect(200)).body as Fila[];
        expect(Array.isArray(cuerpo)).toBe(true);
        expect(cuerpo).toEqual(esperado.map((f) => ({ id: f.id, nombre: f.nombre })));
        expect(cuerpo.map((f) => f.id)).toEqual([...cuerpo.map((f) => f.id)].sort((a, b) => a - b));
      }
      await pedir('get', ruta, tFin).expect(403);
      await pedir('get', ruta).expect(401);
    }
  });

  it('CP-77 objetivos: asesor dueño 200, asesor ajeno 404, auxiliar 403 (aun autorizado), administrador 200; sin datos responde lista vacía', async () => {
    const c = await cliente(asesorA, 'cp77');
    await autorizar(c, auxiliar, true);
    expect((await pedir('get', rutaObjetivos(c), tA).expect(200)).body).toEqual([]);
    expect((await pedir('get', rutaObjetivos(c), tAdmin).expect(200)).body).toEqual([]);
    await pedir('get', rutaObjetivos(c), tB).expect(404);
    await pedir('get', rutaObjetivos(c), tAux).expect(403);
    await pedir('get', rutaObjetivos(c), tFin).expect(403);
    await pedir('get', rutaObjetivos(c)).expect(401);
    await pedir('get', rutaObjetivos(randomUUID()), tA).expect(404);
    await pedir('get', rutaObjetivos('no-es-un-uuid'), tA).expect(404);

    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[2], objetivos[0]] }).expect(200);
    const lectura = (await pedir('get', rutaObjetivos(c), tAdmin).expect(200)).body as Objetivo[];
    expect(lectura).toEqual([objetivos[0], objetivos[2]].map((objetivo_id) => ({ cliente_id: c, objetivo_id })));
  });

  it('PUT reemplaza el conjunto (incluido el vacío), devuelve el nuevo ordenado y es idempotente', async () => {
    const c = await cliente(asesorA, 'reemplaza');
    const a = await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[3], objetivos[1], objetivos[0]] }).expect(200);
    expect(ids(a.body)).toEqual([objetivos[0], objetivos[1], objetivos[3]]);
    const b = await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[2]] }).expect(200);
    expect(ids(b.body)).toEqual([objetivos[2]]);
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[2]] }).expect(200);
    expect(await prisma.cliente_objetivos_especificos.count({ where: { cliente_id: c } })).toBe(1);
    const vacio = await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [] }).expect(200);
    expect(vacio.body).toEqual([]);
    expect(await prisma.cliente_objetivos_especificos.count({ where: { cliente_id: c } })).toBe(0);
  });

  it('PUT rechaza ids que no existen (400) y deja el conjunto anterior; también ids repetidos, no enteros o fuera de rango', async () => {
    const c = await cliente(asesorA, 'rechaza');
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[0], objetivos[1]] }).expect(200);
    const anterior = [objetivos[0], objetivos[1]];

    // Atomicidad: uno válido y uno inexistente no cambian nada.
    const inexistente = Math.max(...objetivos) + 1000;
    const r = await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[2], inexistente] }).expect(400);
    expect(JSON.stringify(r.body.message)).toContain('objetivo');
    for (const cuerpo of [
      { objetivo_ids: [objetivos[0], objetivos[0]] },
      { objetivo_ids: [1.5] },
      { objetivo_ids: ['1'] },
      { objetivo_ids: [0] },
      { objetivo_ids: [32768] },
      { objetivo_ids: 3 },
      { objetivo_ids: [objetivos[2]], otro: 'x' },
      {},
    ]) {
      await pedir('put', rutaObjetivos(c), tA, cuerpo).expect(400);
    }
    const intacto = (await pedir('get', rutaObjetivos(c), tA).expect(200)).body as Objetivo[];
    expect(ids(intacto)).toEqual(anterior);
  });

  it('solo el asesor dueño escribe: administrador, auxiliar y financiero 403; ajeno 404; sin token 401', async () => {
    const c = await cliente(asesorA, 'roles-put');
    await autorizar(c, auxiliar, true);
    const cuerpo = { objetivo_ids: [objetivos[0]] };
    await pedir('put', rutaObjetivos(c), tAdmin, cuerpo).expect(403);
    await pedir('put', rutaObjetivos(c), tAux, cuerpo).expect(403);
    await pedir('put', rutaObjetivos(c), tFin, cuerpo).expect(403);
    await pedir('put', rutaObjetivos(c), tB, cuerpo).expect(404);
    await pedir('put', rutaObjetivos(c), undefined, cuerpo).expect(401);
    await pedir('put', rutaObjetivos(randomUUID()), tA, cuerpo).expect(404);
    expect(await prisma.cliente_objetivos_especificos.count({ where: { cliente_id: c } })).toBe(0);
    await pedir('put', rutaObjetivos(c), tA, cuerpo).expect(200);
  });

  it('clientes pausados: la lectura sigue permitida y el PUT responde 409 sin cambiar nada; al reactivar vuelve a funcionar', async () => {
    const c = await cliente(asesorA, 'pausado');
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[0]] }).expect(200);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    expect(ids((await pedir('get', rutaObjetivos(c), tA).expect(200)).body)).toEqual([objetivos[0]]);
    expect(ids((await pedir('get', rutaObjetivos(c), tAdmin).expect(200)).body)).toEqual([objetivos[0]]);
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[1]] }).expect(409);
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [] }).expect(409);
    expect(await prisma.cliente_objetivos_especificos.count({ where: { cliente_id: c } })).toBe(1);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: false } });
    await pedir('put', rutaObjetivos(c), tA, { objetivo_ids: [objetivos[1]] }).expect(200);
  });

  it('PUT simultáneos del mismo cliente no fallan ni mezclan conjuntos: queda exactamente uno de los dos', async () => {
    const c = await cliente(asesorA, 'simultaneos');
    const conjuntos = [[objetivos[0], objetivos[1], objetivos[2]], [objetivos[1], objetivos[2], objetivos[3]], [objetivos[0], objetivos[3]]];
    const respuestas = await Promise.all(conjuntos.map((objetivo_ids) => pedir('put', rutaObjetivos(c), tA, { objetivo_ids })));
    for (const r of respuestas) expect(r.status).toBe(200);
    const final = ids((await pedir('get', rutaObjetivos(c), tA).expect(200)).body);
    expect(conjuntos.map((x) => [...x].sort((a, b) => a - b))).toContainEqual(final);
    expect(await prisma.cliente_objetivos_especificos.count({ where: { cliente_id: c } })).toBe(final.length);
  });

  it('el administrador financiero recibe 403 en las 6 rutas', async () => {
    const c = await cliente(asesorA, 'financiero');
    for (const ruta of ['/api/catalogos/regimenes', '/api/catalogos/leyes-probables', '/api/catalogos/afores', '/api/catalogos/objetivos-especificos', rutaObjetivos(c)]) {
      await pedir('get', ruta, tFin).expect(403);
    }
    await pedir('put', rutaObjetivos(c), tFin, { objetivo_ids: [] }).expect(403);
  });
});
