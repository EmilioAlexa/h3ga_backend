import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Agenda contra PostgreSQL de pruebas real. Siembra sus datos y solo borra lo que creó. Portada de CP-36, CP-37 y
// la prueba de alcance del backend de Isaac (agenda.e2e.spec.ts), más pausados, administrador financiero (403),
// eventos con hora, motivo o estatus nulos y el contrato de respuesta. La reapertura de avisos por PATCH de
// agenda (CP-194 y CP-195) está en avisos-reapertura.e2e-spec.ts.
jest.setTimeout(120_000);

const prefix = `AGE2E-${randomUUID().slice(0, 12)}`;
const D = '2026-11-12';

interface Evento {
  id: string;
  asesor_id: string;
  cliente_id: string;
  fecha: string;
  hora: string | null;
  motivo: string | null;
  estatus: string | null;
}

describe('Agenda con PostgreSQL de pruebas', () => {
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
  const eventoIds: string[] = [];
  const autorizacionIds: string[] = [];
  const avisosPrevios = new Set<string>();

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'post' | 'patch', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const cuerpo = (clienteId: string, extra: Record<string, unknown> = {}) => ({
    cliente_id: clienteId,
    fecha: D,
    hora: '10:00',
    motivo: 'Cita integral ficticia',
    estatus: 'pendiente',
    ...extra,
  });

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string) {
    const fila = await prisma.usuarios.create({
      data: {
        rol_id: rolId,
        nombre: 'Prueba',
        apellido_paterno: `${prefix}-${sufijo}`,
        correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(),
        activo: true,
      },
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
  async function eventoDirecto(clienteId: string, asesor: string, datos: { fecha?: string; hora?: string | null; motivo?: string | null; estatus?: 'pendiente' | 'cumplido' | 'reagendado' | 'cancelado' | null } = {}) {
    const fila = await prisma.eventos_agenda.create({
      data: {
        asesor_id: asesor,
        cliente_id: clienteId,
        fecha: new Date(datos.fecha ?? D),
        hora: datos.hora === null ? null : new Date(`1970-01-01T${datos.hora ?? '09:00:00'}Z`),
        motivo: datos.motivo === undefined ? 'Motivo' : datos.motivo,
        estatus: datos.estatus === undefined ? 'pendiente' : datos.estatus,
      },
    });
    eventoIds.push(fila.id);
    return fila.id;
  }
  async function autorizar(clienteId: string, auxiliarId: string, activo: boolean) {
    const fila = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo } });
    autorizacionIds.push(fila.id);
  }
  const propios = (eventos: Evento[], ...clientes: string[]) => eventos.filter((e) => clientes.includes(e.cliente_id));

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
    (await prisma.avisos.findMany({ select: { id: true } })).forEach((a) => avisosPrevios.add(a.id));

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
      await prisma.avisos.deleteMany({ where: { id: { notIn: [...avisosPrevios] } } });
      await prisma.eventos_agenda.deleteMany({ where: { id: { in: eventoIds } } });
      await prisma.eventos_agenda.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-36 el asesor agenda para su cliente; para uno ajeno 404; estatus fuera del catálogo o fecha imposible responden 400', async () => {
    const propio = await cliente(asesorA, 'cp36-propio');
    const ajeno = await cliente(asesorB, 'cp36-ajeno');

    const ok = await pedir('post', '/api/agenda', tA, cuerpo(propio)).expect(201);
    eventoIds.push(ok.body.id);
    expect(ok.body).toEqual({ id: expect.any(String), asesor_id: asesorA, cliente_id: propio, fecha: D, hora: '10:00:00', motivo: 'Cita integral ficticia', estatus: 'pendiente' });

    // asesor_id sale del token: el enviado se ignora.
    const forzado = await pedir('post', '/api/agenda', tA, cuerpo(propio, { asesor_id: asesorB })).expect(201);
    eventoIds.push(forzado.body.id);
    expect(forzado.body.asesor_id).toBe(asesorA);

    await pedir('post', '/api/agenda', tA, cuerpo(ajeno)).expect(404);
    await pedir('post', '/api/agenda', tA, cuerpo(randomUUID())).expect(404);
    await pedir('post', '/api/agenda', tA, cuerpo(propio, { estatus: 'archivado' })).expect(400);
    await pedir('post', '/api/agenda', tA, cuerpo(propio, { fecha: '2026-02-30' })).expect(400);
    await pedir('post', '/api/agenda', tA, cuerpo(propio, { hora: '25:00' })).expect(400);
    await pedir('post', '/api/agenda', tA, {}).expect(400);
    for (const estatus of ['pendiente', 'cumplido', 'reagendado', 'cancelado']) {
      const r = await pedir('post', '/api/agenda', tA, cuerpo(propio, { estatus, hora: '11:30:15' })).expect(201);
      eventoIds.push(r.body.id);
      expect(r.body).toMatchObject({ estatus, hora: '11:30:15' });
    }
    // El auxiliar, el administrador y el administrador financiero no agendan.
    await autorizar(propio, auxiliar, true);
    await pedir('post', '/api/agenda', tAux, cuerpo(propio)).expect(403);
    await pedir('post', '/api/agenda', tAdmin, cuerpo(propio)).expect(403);
    await pedir('post', '/api/agenda', tFin, cuerpo(propio)).expect(403);
    await pedir('post', '/api/agenda', undefined, cuerpo(propio)).expect(401);
  });

  it('CP-37 el asesor ve la suya, el auxiliar la de clientes autorizados, el administrador toda; filtra por fecha y estatus', async () => {
    const cA = await cliente(asesorA, 'cp37-a');
    const cB = await cliente(asesorB, 'cp37-b');
    const cInactivo = await cliente(asesorB, 'cp37-b-inactivo');
    const eA = await eventoDirecto(cA, asesorA, { fecha: D });
    const eA2 = await eventoDirecto(cA, asesorA, { fecha: '2026-11-20', estatus: 'cumplido' });
    const eB = await eventoDirecto(cB, asesorB, { fecha: D });
    await eventoDirecto(cInactivo, asesorB, { fecha: D });
    await autorizar(cA, auxiliar, true);
    await autorizar(cB, auxiliar, true);
    await autorizar(cInactivo, auxiliar, false);
    const todos = [cA, cB, cInactivo];
    const ids = (eventos: Evento[]) => propios(eventos, ...todos).map((e) => e.id).sort();

    const lista = async (token: string, consulta = '') => (await pedir('get', `/api/agenda${consulta}`, token).expect(200)).body as Evento[];
    expect(ids(await lista(tA))).toEqual([eA, eA2].sort());
    expect(ids(await lista(tB))).toHaveLength(2);
    expect(ids(await lista(tAux))).toEqual([eA, eA2, eB].sort());
    expect(ids(await lista(tAdmin))).toHaveLength(4);

    expect(ids(await lista(tA, `?fecha=${D}`))).toEqual([eA]);
    expect(ids(await lista(tA, '?fecha=2026-11-20'))).toEqual([eA2]);
    expect(ids(await lista(tA, '?estatus=cumplido'))).toEqual([eA2]);
    expect(ids(await lista(tAdmin, `?fecha=${D}&estatus=pendiente`))).toHaveLength(3);
    await pedir('get', '/api/agenda?fecha=2026-13-01', tA).expect(400);
    await pedir('get', '/api/agenda?estatus=archivado', tA).expect(400);
    await pedir('get', '/api/agenda', tFin).expect(403);
    await pedir('get', '/api/agenda').expect(401);
  });

  it('obtener y reagendar por id respetan el alcance (404 fuera de él) y los roles (403 al escribir)', async () => {
    const c = await cliente(asesorA, 'alcance');
    const otro = await cliente(asesorB, 'alcance-ajeno');
    const ev = await eventoDirecto(c, asesorA);
    const evAjeno = await eventoDirecto(otro, asesorB);
    await autorizar(c, auxiliar, true);

    expect((await pedir('get', `/api/agenda/${ev}`, tA).expect(200)).body).toMatchObject({ id: ev, fecha: D, hora: '09:00:00' });
    await pedir('get', `/api/agenda/${ev}`, tB).expect(404);
    await pedir('get', `/api/agenda/${ev}`, tAux).expect(200);
    await pedir('get', `/api/agenda/${evAjeno}`, tAux).expect(404);
    await pedir('get', `/api/agenda/${ev}`, tAdmin).expect(200);
    await pedir('get', `/api/agenda/${ev}`, tFin).expect(403);
    await pedir('get', `/api/agenda/${randomUUID()}`, tA).expect(404);
    await pedir('get', '/api/agenda/no-es-un-uuid', tA).expect(400);
    await pedir('get', `/api/agenda/${ev}`).expect(401);

    // Reagendar: solo el dueño; los demás no encuentran el evento (asesor B) o no tienen permiso (resto).
    const ok = await pedir('patch', `/api/agenda/${ev}`, tA, { fecha: '2026-11-13', hora: '16:30', estatus: 'reagendado' }).expect(200);
    expect(ok.body).toMatchObject({ id: ev, fecha: '2026-11-13', hora: '16:30:00', estatus: 'reagendado' });
    await pedir('patch', `/api/agenda/${ev}`, tB, { motivo: 'x' }).expect(404);
    await pedir('patch', `/api/agenda/${ev}`, tAux, { motivo: 'x' }).expect(403);
    await pedir('patch', `/api/agenda/${ev}`, tAdmin, { motivo: 'x' }).expect(403);
    await pedir('patch', `/api/agenda/${ev}`, tFin, { motivo: 'x' }).expect(403);
    await pedir('patch', `/api/agenda/${ev}`).expect(401);
    expect((await prisma.eventos_agenda.findUniqueOrThrow({ where: { id: ev } })).motivo).toBe('Motivo');
  });

  it('el PATCH valida el cuerpo: no cambia el asesor, rechaza fecha, hora o estatus inválidos y un evento inexistente da 404', async () => {
    const c = await cliente(asesorA, 'patch-validacion');
    const ev = await eventoDirecto(c, asesorA);
    await pedir('patch', `/api/agenda/${ev}`, tA, { asesor_id: asesorB }).expect(400);
    await pedir('patch', `/api/agenda/${ev}`, tA, { fecha: '2026-02-30' }).expect(400);
    await pedir('patch', `/api/agenda/${ev}`, tA, { hora: '24:00' }).expect(400);
    await pedir('patch', `/api/agenda/${ev}`, tA, { estatus: 'archivado' }).expect(400);
    await pedir('patch', `/api/agenda/${randomUUID()}`, tA, { fecha: D }).expect(404);
    await pedir('patch', `/api/agenda/${randomUUID()}`, tA, {}).expect(404);
    const sinCambios = await pedir('patch', `/api/agenda/${ev}`, tA, {}).expect(200);
    expect(sinCambios.body).toMatchObject({ id: ev, asesor_id: asesorA, fecha: D });
    // Cambiar el cliente del evento: solo a uno propio.
    const otroPropio = await cliente(asesorA, 'patch-otro-propio');
    const ajeno = await cliente(asesorB, 'patch-ajeno');
    expect((await pedir('patch', `/api/agenda/${ev}`, tA, { cliente_id: otroPropio }).expect(200)).body.cliente_id).toBe(otroPropio);
    await pedir('patch', `/api/agenda/${ev}`, tA, { cliente_id: ajeno }).expect(404);
  });

  it('clientes pausados: excluidos de la lista y el detalle (404) y las escrituras responden 409; al reactivarlos vuelven', async () => {
    const pausado = await cliente(asesorA, 'pausado', true);
    const activo = await cliente(asesorA, 'activo-junto-al-pausado');
    const evPausado = await eventoDirecto(pausado, asesorA);
    const evActivo = await eventoDirecto(activo, asesorA);
    await autorizar(pausado, auxiliar, true);

    for (const token of [tA, tAux, tAdmin]) {
      const eventos = (await pedir('get', '/api/agenda', token).expect(200)).body as Evento[];
      expect(propios(eventos, pausado)).toHaveLength(0);
      if (token !== tAux) expect(propios(eventos, activo).map((e) => e.id)).toEqual([evActivo]);
      await pedir('get', `/api/agenda/${evPausado}`, token).expect(404);
    }
    await pedir('post', '/api/agenda', tA, cuerpo(pausado)).expect(409);
    await pedir('patch', `/api/agenda/${evPausado}`, tA, { estatus: 'cancelado' }).expect(409);
    await pedir('patch', `/api/agenda/${evActivo}`, tA, { cliente_id: pausado }).expect(409);
    expect((await prisma.eventos_agenda.findUniqueOrThrow({ where: { id: evPausado } })).estatus).toBe('pendiente');
    expect(await prisma.eventos_agenda.count({ where: { cliente_id: pausado } })).toBe(1);

    await prisma.clientes.update({ where: { id: pausado }, data: { pausado: false } });
    await pedir('get', `/api/agenda/${evPausado}`, tA).expect(200);
    await pedir('patch', `/api/agenda/${evPausado}`, tA, { estatus: 'cancelado' }).expect(200);
    const nuevo = await pedir('post', '/api/agenda', tA, cuerpo(pausado)).expect(201);
    eventoIds.push(nuevo.body.id);
  });

  it('tolera eventos con hora, motivo o estatus nulos y ordena por fecha, hora (sin hora al final) e id', async () => {
    const c = await cliente(asesorA, 'nulos');
    const sinHora = await eventoDirecto(c, asesorA, { fecha: D, hora: null, motivo: null, estatus: null });
    const tarde = await eventoDirecto(c, asesorA, { fecha: D, hora: '15:00:00' });
    const temprano = await eventoDirecto(c, asesorA, { fecha: D, hora: '08:00:00' });
    const antes = await eventoDirecto(c, asesorA, { fecha: '2026-11-01', hora: '23:00:00' });

    const lista = propios((await pedir('get', '/api/agenda', tA).expect(200)).body as Evento[], c);
    expect(lista.map((e) => e.id)).toEqual([antes, temprano, tarde, sinHora]);
    expect(lista[3]).toEqual({ id: sinHora, asesor_id: asesorA, cliente_id: c, fecha: D, hora: null, motivo: null, estatus: null });
    const uno = await pedir('get', `/api/agenda/${sinHora}`, tA).expect(200);
    expect(uno.body).toMatchObject({ hora: null, motivo: null, estatus: null });
    // Se puede completar un evento con campos nulos.
    expect((await pedir('patch', `/api/agenda/${sinHora}`, tA, { hora: '12:00', motivo: 'Completado', estatus: 'pendiente' }).expect(200)).body).toMatchObject({ hora: '12:00:00', motivo: 'Completado', estatus: 'pendiente' });
  });

  it('el administrador financiero recibe 403 en las cuatro rutas', async () => {
    const c = await cliente(asesorA, 'financiero');
    const ev = await eventoDirecto(c, asesorA);
    await pedir('get', '/api/agenda', tFin).expect(403);
    await pedir('get', `/api/agenda/${ev}`, tFin).expect(403);
    await pedir('post', '/api/agenda', tFin, cuerpo(c)).expect(403);
    await pedir('patch', `/api/agenda/${ev}`, tFin, { motivo: 'x' }).expect(403);
  });
});
