import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Reloj } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';

// Auxiliares del cliente (GET/POST /api/clientes/:clienteId/auxiliares y PATCH .../:clienteAuxiliarId, rutas de Isaac) contra PostgreSQL
// de pruebas real. Portada de CP-19 (autorizar guarda autorizado_por; repetir reactiva sin duplicar; el destino debe ser auxiliar),
// CP-20 (desactivar quita el acceso en la siguiente petición), CP-78 (lectura por rol; incluye desactivadas) y CP-143 (ráfagas y
// secuencias), más: administrador financiero 403, pausados 409 en escrituras, ids ajenos, y que lo escrito por estos alias aparezca en
// /api/gestion/auxiliares/asignaciones y alimente el alcance del auxiliar en agenda, avisos y clientes. CP-144 y CP-145 (GET /auxiliares)
// son de usuarios-ruta y se comprueban aquí solo como regresión. Crea sus datos y los borra.
jest.setTimeout(240_000);

const prefix = `CLI-AUX-${randomUUID().slice(0, 10)}`;
const D = '2026-11-12';
const SEIS_CAMPOS = ['activo', 'autorizado_por', 'auxiliar_id', 'cliente_id', 'fecha_autorizacion', 'id'];

interface Fila {
  id: string;
  cliente_id: string;
  auxiliar_id: string;
  autorizado_por: string;
  fecha_autorizacion: string;
  activo: boolean;
}

describe('Auxiliares del cliente con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let reloj: Reloj;

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let auxiliar2: string;
  let auxiliarInactivo: string;
  let administrador: string;
  let financiero: string;
  let tA: string;
  let tB: string;
  let tAux: string;
  let tAux2: string;
  let tAdmin: string;
  let tFin: string;

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const eventoIds: string[] = [];
  const avisosPrevios = new Set<string>();

  const ruta = (clienteId: string) => `/api/clientes/${clienteId}/auxiliares`;
  const llamar = (metodo: 'get' | 'post' | 'patch', url: string, token?: string, cuerpo?: object) => {
    const r = request(app.getHttpServer())[metodo](url);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const lista = async (clienteId: string, token = tA) => (await llamar('get', ruta(clienteId), token).expect(200)).body as Fila[];
  const filas = (clienteId: string) => prisma.cliente_auxiliares.findMany({ where: { cliente_id: clienteId }, orderBy: { id: 'asc' } });

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string, activo = true) {
    const fila = await prisma.usuarios.create({ data: { rol_id: rolId, nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo } });
    userIds.push(fila.id);
    return fila.id;
  }
  async function cliente(asesor: string, sufijo: string, pausado = false) {
    const fila = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, pausado }, select: { id: true } });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function eventoPendiente(clienteId: string) {
    const fila = await prisma.eventos_agenda.create({ data: { asesor_id: asesorA, cliente_id: clienteId, fecha: new Date(D), hora: null, motivo: 'Cita', estatus: 'pendiente' } });
    eventoIds.push(fila.id);
    return fila.id;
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
    reloj = app.get(Reloj);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) throw new Error('DATABASE_URL fuera de una base de pruebas local');
    (await prisma.avisos.findMany({ select: { id: true } })).forEach((a) => avisosPrevios.add(a.id));

    const rolAsesor = await rol('asesor');
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    const rolAux = await rol('auxiliar administrativo');
    auxiliar = await usuario(rolAux, 'aux1');
    auxiliar2 = await usuario(rolAux, 'aux2');
    auxiliarInactivo = await usuario(rolAux, 'auxinactivo', false);
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tB, tAux, tAux2, tAdmin, tFin] = await Promise.all([asesorA, asesorB, auxiliar, auxiliar2, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.avisos.deleteMany({ where: { id: { notIn: [...avisosPrevios] } } });
      await prisma.eventos_agenda.deleteMany({ where: { id: { in: eventoIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-19 autorizar: 201 con la forma de Isaac, autorizado_por sale del token y la fecha del servidor', async () => {
    const c = await cliente(asesorA, 'alta');
    const antes = Date.now();
    const r = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(Object.keys(r.body).sort()).toEqual(SEIS_CAMPOS);
    expect(r.body).toMatchObject({ cliente_id: c, auxiliar_id: auxiliar, autorizado_por: asesorA, activo: true });
    expect(Date.parse(r.body.fecha_autorizacion)).toBeGreaterThanOrEqual(antes - 2000);
    // autorizado_por, fecha_autorizacion o activo en el cuerpo no se aceptan (forbidNonWhitelisted).
    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar2, autorizado_por: asesorB }).expect(400);
    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar2, fecha_autorizacion: '2020-01-01' }).expect(400);
    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar2, activo: false }).expect(400);
    expect(await filas(c)).toHaveLength(1);
  });

  it('CP-19 repetir el par reactiva la misma fila (sin duplicar) y actualiza fecha y autorizador', async () => {
    const c = await cliente(asesorA, 'reactiva');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(200);
    await prisma.cliente_auxiliares.update({ where: { id: a.body.id }, data: { autorizado_por: asesorB, fecha_autorizacion: new Date('2020-01-01T00:00:00Z') } });
    const b = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(b.body).toMatchObject({ id: a.body.id, activo: true, autorizado_por: asesorA });
    expect(Date.parse(b.body.fecha_autorizacion)).toBeGreaterThan(Date.parse('2021-01-01'));
    expect(await filas(c)).toHaveLength(1);
  });

  it('CP-19 el destino debe ser un auxiliar activo: asesor, administrador, financiero, inactivo, inexistente o id inválido responden 400 y no escriben', async () => {
    const c = await cliente(asesorA, 'destino');
    for (const destino of [asesorB, administrador, financiero, auxiliarInactivo, randomUUID()]) {
      const r = await llamar('post', ruta(c), tA, { auxiliar_id: destino }).expect(400);
      expect(typeof r.body.message === 'string' || Array.isArray(r.body.message)).toBe(true);
    }
    for (const malo of ['no-uuid', '', null, 5, undefined]) await llamar('post', ruta(c), tA, malo === undefined ? {} : { auxiliar_id: malo }).expect(400);
    expect(await filas(c)).toHaveLength(0);
  });

  it('CP-19 altas simultáneas del mismo par dejan una sola fila y todas responden 201', async () => {
    const c = await cliente(asesorA, 'carrera');
    const rs = await Promise.all(Array.from({ length: 12 }, () => llamar('post', ruta(c), tA, { auxiliar_id: auxiliar })));
    expect(rs.map((r) => r.status)).toEqual(Array(12).fill(201));
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect(await filas(c)).toHaveLength(1);
  });

  it('CP-20 desactivar quita el acceso del auxiliar en la siguiente petición (404) y reactivar lo devuelve', async () => {
    const c = await cliente(asesorA, 'cp20');
    expect((await llamar('get', `/api/ruta/clientes/${c}`, tAux)).status).toBe(404);
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    await llamar('get', `/api/ruta/clientes/${c}`, tAux).expect(200);
    const off = await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(200);
    expect(off.body).toMatchObject({ id: a.body.id, activo: false, autorizado_por: asesorA });
    expect(Object.keys(off.body).sort()).toEqual(SEIS_CAMPOS);
    await llamar('get', `/api/ruta/clientes/${c}`, tAux).expect(404);
    await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: true }).expect(200);
    await llamar('get', `/api/ruta/clientes/${c}`, tAux).expect(200);
  });

  it('CP-78 lectura: asesor dueño y administrador 200 (lista vacía incluida); auxiliar y financiero 403; asesor ajeno y cliente inexistente 404; sin token 401', async () => {
    const c = await cliente(asesorA, 'lectura');
    expect(await lista(c, tA)).toEqual([]);
    expect(await lista(c, tAdmin)).toEqual([]);
    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(await lista(c, tAdmin)).toHaveLength(1);
    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    for (const t of [tAux, tAux2, tFin]) await llamar('get', ruta(c), t).expect(403);
    await llamar('get', ruta(c), tB).expect(404);
    await llamar('get', ruta(randomUUID()), tA).expect(404);
    await llamar('get', ruta(randomUUID()), tAdmin).expect(404);
    await llamar('get', ruta('no-es-uuid'), tA).expect(404);
    await llamar('get', ruta(c)).expect(401);
  });

  it('CP-78 la lista incluye las desactivadas, ordenada por fecha de autorización y luego id, sin autorizaciones de otros clientes', async () => {
    const c = await cliente(asesorA, 'orden');
    const otro = await cliente(asesorA, 'orden-otro');
    const a1 = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    const a2 = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar2 }).expect(201);
    await llamar('post', ruta(otro), tA, { auxiliar_id: auxiliar }).expect(201);
    await llamar('patch', `${ruta(c)}/${a1.body.id}`, tA, { activo: false }).expect(200);
    const fecha = new Date('2026-01-01T00:00:00Z');
    await prisma.cliente_auxiliares.update({ where: { id: a2.body.id }, data: { fecha_autorizacion: fecha } });
    await prisma.cliente_auxiliares.update({ where: { id: a1.body.id }, data: { fecha_autorizacion: new Date('2026-01-02T00:00:00Z') } });
    const l = await lista(c);
    expect(l.map((f) => [f.id, f.activo])).toEqual([[a2.body.id, true], [a1.body.id, false]]);
    expect(l.every((f) => f.cliente_id === c)).toBe(true);
    expect(Object.keys(l[0]).sort()).toEqual(SEIS_CAMPOS);
    // Misma fecha: desempata el id.
    await prisma.cliente_auxiliares.updateMany({ where: { cliente_id: c }, data: { fecha_autorizacion: fecha } });
    const ids = (await lista(c)).map((f) => f.id);
    expect(ids).toEqual([...ids].sort());
  });

  it('solo el asesor dueño escribe: auxiliar, administrador, financiero, asesor ajeno y sin token no escriben', async () => {
    const c = await cliente(asesorA, 'escritura');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    for (const t of [tAux, tAdmin, tFin]) {
      await llamar('post', ruta(c), t, { auxiliar_id: auxiliar2 }).expect(403);
      await llamar('patch', `${ruta(c)}/${a.body.id}`, t, { activo: false }).expect(403);
    }
    await llamar('post', ruta(c), tB, { auxiliar_id: auxiliar2 }).expect(404);
    await llamar('patch', `${ruta(c)}/${a.body.id}`, tB, { activo: false }).expect(404);
    await llamar('post', ruta(c), undefined, { auxiliar_id: auxiliar2 }).expect(401);
    await llamar('patch', `${ruta(c)}/${a.body.id}`, undefined, { activo: false }).expect(401);
    const f = await filas(c);
    expect(f).toHaveLength(1);
    expect(f[0].activo).toBe(true);
  });

  it('PATCH: la autorización debe ser del cliente de la ruta (404), el id debe ser UUID (400), el cuerpo solo trae activo booleano y no cambia nada más', async () => {
    const c = await cliente(asesorA, 'patch');
    const otro = await cliente(asesorA, 'patch-otro');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    const x = await llamar('post', ruta(otro), tA, { auxiliar_id: auxiliar }).expect(201);
    await llamar('patch', `${ruta(c)}/${x.body.id}`, tA, { activo: false }).expect(404);
    await llamar('patch', `${ruta(c)}/${randomUUID()}`, tA, { activo: false }).expect(404);
    await llamar('patch', `${ruta(c)}/no-uuid`, tA, { activo: false }).expect(400);
    await llamar('patch', `${ruta(randomUUID())}/${a.body.id}`, tA, { activo: false }).expect(404);
    for (const cuerpo of [{}, { activo: 'false' }, { activo: null }, { activo: 0 }, { activo: false, auxiliar_id: auxiliar2 }, { activo: false, autorizado_por: asesorB }]) await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, cuerpo).expect(400);
    expect((await prisma.cliente_auxiliares.findUniqueOrThrow({ where: { id: x.body.id } })).activo).toBe(true);
    const antes = await prisma.cliente_auxiliares.findUniqueOrThrow({ where: { id: a.body.id } });
    expect(antes.activo).toBe(true);
    const r = await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(200);
    const despues = await prisma.cliente_auxiliares.findUniqueOrThrow({ where: { id: a.body.id } });
    expect(despues).toMatchObject({ activo: false, auxiliar_id: antes.auxiliar_id, cliente_id: antes.cliente_id });
    expect(r.body.activo).toBe(false);
  });

  it('cliente pausado: se puede leer (asesor y administrador) pero POST y PATCH responden 409 y no escriben', async () => {
    const c = await cliente(asesorA, 'pausado');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    expect(await lista(c, tA)).toHaveLength(1);
    expect(await lista(c, tAdmin)).toHaveLength(1);
    const p = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar2 }).expect(409);
    expect(p.body.message).toBe('El cliente está pausado.');
    await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(409);
    // El 409 no tapa a los demás errores: rol y alcance se evalúan antes.
    await llamar('post', ruta(c), tAdmin, { auxiliar_id: auxiliar2 }).expect(403);
    await llamar('post', ruta(c), tB, { auxiliar_id: auxiliar2 }).expect(404);
    const f = await filas(c);
    expect(f).toHaveLength(1);
    expect(f[0].activo).toBe(true);
  });

  it('CP-143 ráfagas y secuencias: 30 lecturas simultáneas, y lecturas y escrituras mezcladas sobre la misma fila', async () => {
    const c = await cliente(asesorA, 'rafaga');
    const rafaga = await Promise.all(Array.from({ length: 30 }, () => llamar('get', ruta(c), tA)));
    expect(rafaga.every((r) => r.status === 200 && r.body.length === 0)).toBe(true);
    const alta = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(alta.body).toMatchObject({ cliente_id: c, auxiliar_id: auxiliar, activo: true });
    const mezcla = await Promise.all([
      llamar('get', ruta(c), tA),
      llamar('patch', `${ruta(c)}/${alta.body.id}`, tA, { activo: false }),
      llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }),
      llamar('get', ruta(c), tA),
    ]);
    expect(mezcla.map((r) => r.status)).toEqual([200, 200, 201, 200]);
    const reactivada = await llamar('patch', `${ruta(c)}/${alta.body.id}`, tA, { activo: true }).expect(200);
    expect(reactivada.body.activo).toBe(true);
    expect(await lista(c)).toHaveLength(1);
  });

  it('lo hecho por los alias aparece en /api/gestion/auxiliares/asignaciones (asesor y auxiliar) y a la inversa', async () => {
    const c = await cliente(asesorA, 'asignaciones');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    const lAsesor = (await llamar('get', `/api/gestion/auxiliares/asignaciones?cliente_id=${c}`, tA).expect(200)).body as Array<{ id: string; activo: boolean }>;
    expect(lAsesor.map((x) => [x.id, x.activo])).toEqual([[a.body.id, true]]);
    const lAux = (await llamar('get', `/api/gestion/auxiliares/asignaciones?cliente_id=${c}`, tAux).expect(200)).body as Array<{ id: string }>;
    expect(lAux.map((x) => x.id)).toEqual([a.body.id]);
    await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(200);
    expect((await llamar('get', `/api/gestion/auxiliares/asignaciones?cliente_id=${c}&activo=false`, tA).expect(200)).body).toHaveLength(1);
    expect((await llamar('get', `/api/gestion/auxiliares/asignaciones?cliente_id=${c}`, tAux).expect(200)).body).toEqual([]);
    // A la inversa: lo que crea gestión-auxiliares lo ve el alias, con la misma fila.
    const otro = await cliente(asesorA, 'inversa');
    const g = await llamar('post', '/api/gestion/auxiliares/asignaciones', tA, { cliente_id: otro, auxiliar_id: auxiliar2 }).expect(201);
    expect((await lista(otro)).map((f) => f.id)).toEqual([g.body.id]);
    await llamar('patch', `/api/gestion/auxiliares/asignaciones/${g.body.id}`, tA, { activo: false }).expect(200);
    expect((await lista(otro))[0].activo).toBe(false);
    // Las rutas de gestión siguen igual: el administrador no lee asignaciones por ahí.
    await llamar('get', '/api/gestion/auxiliares/asignaciones', tAdmin).expect(403);
  });

  it('el alcance del auxiliar en agenda, avisos y clientes sigue a las autorizaciones hechas por los alias', async () => {
    jest.spyOn(reloj, 'ahora').mockReturnValue(new Date(`${D}T09:00:00-05:00`));
    const c = await cliente(asesorA, 'alcance');
    const ev = await eventoPendiente(c);
    const agenda = async (t: string) => ((await llamar('get', '/api/agenda', t).expect(200)).body as Array<{ id: string }>).map((e) => e.id);
    const avisos = async (t: string) => ((await llamar('get', '/api/avisos', t).expect(200)).body as Array<{ cliente_id: string }>).filter((a) => a.cliente_id === c);
    const clientes = async (t: string) => ((await llamar('get', '/api/ruta/clientes', t).expect(200)).body as Array<{ id: string }>).map((x) => x.id);

    expect(await agenda(tAux)).not.toContain(ev);
    expect(await avisos(tAux)).toHaveLength(0);
    expect(await clientes(tAux)).not.toContain(c);

    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(await agenda(tAux)).toContain(ev);
    expect((await avisos(tAux)).length).toBeGreaterThan(0);
    expect(await clientes(tAux)).toContain(c);
    // Otro auxiliar sin autorización no ve nada.
    expect(await agenda(tAux2)).not.toContain(ev);
    expect(await avisos(tAux2)).toHaveLength(0);
    expect(await clientes(tAux2)).not.toContain(c);

    await llamar('patch', `${ruta(c)}/${a.body.id}`, tA, { activo: false }).expect(200);
    expect(await agenda(tAux)).not.toContain(ev);
    expect(await avisos(tAux)).toHaveLength(0);
    expect(await clientes(tAux)).not.toContain(c);

    await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    expect(await agenda(tAux)).toContain(ev);
    expect(await clientes(tAux)).toContain(c);
  });

  it('CP-144 y CP-145 (regresión): GET /api/ruta/auxiliares sigue igual', async () => {
    const r = await llamar('get', '/api/ruta/auxiliares', tA).expect(200);
    expect((r.body as Array<{ id: string }>).map((x) => x.id)).toEqual(expect.arrayContaining([auxiliar, auxiliar2]));
    await llamar('get', '/api/ruta/auxiliares', tAdmin).expect(200);
    await llamar('get', '/api/ruta/auxiliares', tAux).expect(403);
    await llamar('get', '/api/ruta/auxiliares').expect(401);
  });

  it('ninguna entrada responde 500: ids, cuerpos y valores extremos', async () => {
    const c = await cliente(asesorA, 'sin500');
    const a = await llamar('post', ruta(c), tA, { auxiliar_id: auxiliar }).expect(201);
    const estados: Array<[string, number]> = [];
    for (const id of ['%00', '1e309', 'x'.repeat(5000), '00000000-0000-0000-0000-000000000000']) {
      estados.push([`GET ${id.slice(0, 8)}`, (await llamar('get', ruta(id), tA)).status]);
      estados.push([`POST ${id.slice(0, 8)}`, (await llamar('post', ruta(id), tA, { auxiliar_id: auxiliar })).status]);
      estados.push([`PATCH ${id.slice(0, 8)}`, (await llamar('patch', `${ruta(c)}/${id}`, tA, { activo: true })).status]);
    }
    estados.push(['POST sin cuerpo', (await llamar('post', ruta(c), tA)).status]);
    estados.push(['PATCH sin cuerpo', (await llamar('patch', `${ruta(c)}/${a.body.id}`, tA)).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });
});
