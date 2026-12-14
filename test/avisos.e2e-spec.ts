import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Reloj } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';

// Avisos contra PostgreSQL de pruebas real y la hora fijada con jest.spyOn(reloj, 'ahora'). Los avisos se
// generan al consultar la bandeja (sin tarea programada, RF-28). La suite siembra todos sus datos (incluidas
// las 16 etapas_proceso si faltan), no depende de ninguna migración de semillas y solo borra lo que creó.
// Portada de las pruebas CP-38 a CP-43, CP-146 a CP-152 y CP-193 del backend de Isaac, más las de clientes
// pausados y roles de este repo.
jest.setTimeout(120_000);

const prefix = `AVIE2E-${randomUUID().slice(0, 12)}`;

// D = fecha del compromiso. La alerta cae a las 00:00 de Cancún de D-2.
const D = '2026-11-12';
const enCancun = (fechaHora: string) => new Date(`${fechaHora}-05:00`);

const PASOS: Array<[number, string]> = [
  [0, 'Diagnóstico inicial'],
  [1, 'Diagnóstico especializado'],
  [2, 'Corrección de datos personales'],
  [3, 'Unificación de NSS'],
  [4, 'Aclaración/recuperación de semanas'],
  [5, 'Estrategia Modalidad 10'],
  [6, 'Estrategia Modalidad 40'],
  [7, 'Modalidad 40 retroactiva'],
  [8, 'IMSS-ISSSTE/doble pensión'],
  [9, 'Unificación AFORE/cuentas'],
  [10, 'SAR 92'],
  [11, 'Solicitud de pensión'],
  [12, 'Negativa de pensión/recuperación de recursos'],
  [13, 'Juicio/Jurisdicción'],
  [14, 'Cobranza Final'],
  [15, 'Finalización'],
];

interface Aviso {
  id: string;
  tipo: string;
  etapa_tramite_id: string | null;
  evento_id: string | null;
  fecha_alerta: string;
  atendido: boolean;
  atendido_por: string | null;
  fecha_atencion: string | null;
  cliente_id: string;
  cliente_nombre: string;
  asesor_id: string;
  asesor_nombre: string;
  titulo: string;
  descripcion: string | null;
  fecha_compromiso: string;
  hora: string | null;
  numero_paso: number | null;
  avance_porcentaje: number | null;
  estatus_id: number | null;
}

describe('Avisos con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let reloj: Reloj;

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let administrador: string;
  let financiero: string;
  let tokenA: string;
  let tokenB: string;
  let tokenAuxiliar: string;
  let tokenAdmin: string;
  let tokenFinanciero: string;

  const estatus: Record<string, number> = {};
  const pasoId: Record<number, number> = {};
  const avisosPrevios = new Set<string>();
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const etapaIds: string[] = [];
  const eventoIds: string[] = [];
  const autorizacionIds: string[] = [];
  const pasosCreados: number[] = [];
  const diagnosticoIds: string[] = [];
  const aplicacionIds: string[] = [];

  const server = () => app.getHttpServer();
  const tokenFor = (id: string) => jwt.signAsync({ sub: id });
  const fijarHora = (fechaHora: string) => jest.spyOn(reloj, 'ahora').mockReturnValue(enCancun(fechaHora));

  const pedir = (metodo: 'get' | 'patch', ruta: string, token?: string) => {
    const r = request(server())[metodo](ruta);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  async function listar(token: string, consulta = ''): Promise<Aviso[]> {
    const res = await pedir('get', `/api/avisos${consulta}`, token).expect(200);
    return res.body as Aviso[];
  }
  const de = (avisos: Aviso[], ...clientes: string[]) => avisos.filter((a) => clientes.includes(a.cliente_id));

  async function assertBaseDePruebas() {
    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }
    const [actual] = await prisma.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`;
    expect(actual.database).toBe(url.pathname.slice(1));
  }

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string, nombre = 'Prueba') {
    const fila = await prisma.usuarios.create({
      data: {
        rol_id: rolId,
        nombre,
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
      data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, apellido_materno: 'Ficticia', asesor_id: asesor, pausado },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function etapa(clienteId: string, paso: number, estatusNombre: string, fecha: string | null, accion: string | null = null) {
    const fila = await prisma.etapas_tramite.create({
      data: {
        cliente_id: clienteId,
        etapa_id: pasoId[paso],
        estatus_id: estatus[estatusNombre],
        avance_porcentaje: 40,
        accion_a_realizar: accion,
        fecha_compromiso: fecha ? new Date(fecha) : null,
      },
    });
    etapaIds.push(fila.id);
    return fila.id;
  }
  async function evento(clienteId: string, asesor: string, fecha: string, estatusEvento: 'pendiente' | 'cumplido' | 'reagendado' | 'cancelado', motivo: string | null = null, hora: string | null = null) {
    const fila = await prisma.eventos_agenda.create({
      data: {
        asesor_id: asesor,
        cliente_id: clienteId,
        fecha: new Date(fecha),
        hora: hora ? new Date(`1970-01-01T${hora}Z`) : null,
        motivo,
        estatus: estatusEvento,
      },
    });
    eventoIds.push(fila.id);
    return fila.id;
  }
  async function autorizar(clienteId: string, auxiliarId: string, activo: boolean) {
    const fila = await prisma.cliente_auxiliares.create({
      data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo },
    });
    autorizacionIds.push(fila.id);
  }
  const avisosDe = (origen: { etapa?: string; evento?: string }) =>
    prisma.avisos.findMany({ where: origen.etapa ? { etapa_tramite_id: origen.etapa } : { evento_id: origen.evento } });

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
    await assertBaseDePruebas();

    (await prisma.avisos.findMany({ select: { id: true } })).forEach((a) => avisosPrevios.add(a.id));

    // Catálogo de estatus (sembrado por las migraciones de este repo): se usa, no se crea.
    for (const nombre of ['Por iniciar', 'En proceso asesor', 'Finalizado', 'Cancelado', 'No aplica']) {
      const fila = await prisma.estatus_tramite.findFirst({ where: { nombre } });
      if (!fila) throw new Error(`Falta el estatus de trámite "${nombre}"`);
      estatus[nombre] = fila.id;
    }
    // Las 16 etapas del proceso: se siembran las que falten (no depende de la migración de semillas).
    for (const [numero, nombre] of PASOS) {
      const existente = await prisma.etapas_proceso.findUnique({ where: { numero_paso: numero } });
      if (existente) {
        pasoId[numero] = existente.id;
        continue;
      }
      const fila = await prisma.etapas_proceso.create({ data: { numero_paso: numero, nombre } });
      pasoId[numero] = fila.id;
      pasosCreados.push(fila.id);
    }

    const rolAsesor = await rol('asesor');
    const rolAuxiliar = await rol('auxiliar administrativo');
    const rolAdmin = await rol('administrador');
    const rolFinanciero = await rol('administrador financiero');
    asesorA = await usuario(rolAsesor, 'asesorA', 'Elena');
    asesorB = await usuario(rolAsesor, 'asesorB', 'Mario');
    auxiliar = await usuario(rolAuxiliar, 'auxiliar');
    administrador = await usuario(rolAdmin, 'admin');
    financiero = await usuario(rolFinanciero, 'financiero');
    [tokenA, tokenB, tokenAuxiliar, tokenAdmin, tokenFinanciero] = await Promise.all(
      [asesorA, asesorB, auxiliar, administrador, financiero].map(tokenFor),
    );
  }, 60_000);

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    try {
      if (!prisma) return;
      // Avisos propios y los que generó el administrador para datos ajenos durante la suite.
      await prisma.avisos.deleteMany({ where: { id: { notIn: [...avisosPrevios] } } });
      await prisma.avisos.deleteMany({
        where: { OR: [{ etapa_tramite_id: { in: etapaIds } }, { evento_id: { in: eventoIds } }] },
      });
      await prisma.eventos_agenda.deleteMany({ where: { id: { in: eventoIds } } });
      await prisma.etapas_tramite.deleteMany({ where: { id: { in: etapaIds } } });
      await prisma.modalidades_seguimiento.deleteMany({ where: { modalidad_aplicacion_id: { in: aplicacionIds } } });
      await prisma.modalidades_aplicacion.deleteMany({ where: { id: { in: aplicacionIds } } });
      await prisma.diagnostico_especializado.deleteMany({ where: { id: { in: diagnosticoIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.etapas_proceso.deleteMany({ where: { id: { in: pasosCreados } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-38 se generan avisos para etapas y eventos a 2 días o menos; no para Finalizado, Cancelado ni No aplica; las citas pendientes y reagendadas sí, las cumplidas y canceladas no', async () => {
    const c = await cliente(asesorA, 'cp38');
    const etEnProceso = await etapa(c, 1, 'En proceso asesor', D, 'Entregar constancia');
    const etFinalizada = await etapa(c, 2, 'Finalizado', D);
    const etCancelada = await etapa(c, 3, 'Cancelado', D);
    const etNoAplica = await etapa(c, 4, 'No aplica', D);
    await etapa(c, 5, 'Por iniciar', null); // sin compromiso: no genera aviso
    const evPendiente = await evento(c, asesorA, D, 'pendiente');
    const evReagendado = await evento(c, asesorA, D, 'reagendado');
    const evCumplido = await evento(c, asesorA, D, 'cumplido');
    const evCancelado = await evento(c, asesorA, D, 'cancelado');

    fijarHora('2026-11-10T00:00:00');
    const avisos = de(await listar(tokenA), c);
    expect(avisos.map((a) => a.etapa_tramite_id ?? a.evento_id).sort()).toEqual([etEnProceso, evPendiente, evReagendado].sort());
    expect(avisos.filter((a) => a.tipo === 'tramite')).toHaveLength(1);
    expect(avisos.filter((a) => a.tipo === 'cita')).toHaveLength(2);
    for (const a of avisos) expect(a.fecha_alerta).toBe('2026-11-10T05:00:00.000Z');

    for (const origen of [{ etapa: etFinalizada }, { etapa: etCancelada }, { etapa: etNoAplica }, { evento: evCumplido }, { evento: evCancelado }]) {
      expect(await avisosDe(origen)).toHaveLength(0);
    }
  });

  it('CP-38 (pausados) un cliente pausado no genera avisos ni aparece en la bandeja', async () => {
    const pausado = await cliente(asesorA, 'pausado', true);
    const activo = await cliente(asesorA, 'activo-junto-al-pausado');
    const etPausado = await etapa(pausado, 1, 'En proceso asesor', D);
    const evPausado = await evento(pausado, asesorA, D, 'pendiente');
    const etActivo = await etapa(activo, 1, 'En proceso asesor', D);

    fijarHora('2026-11-10T00:00:00');
    for (const token of [tokenA, tokenAdmin]) {
      const avisos = await listar(token);
      expect(de(avisos, pausado)).toHaveLength(0);
      expect(de(avisos, activo).map((a) => a.etapa_tramite_id)).toEqual([etActivo]);
    }
    expect(await avisosDe({ etapa: etPausado })).toHaveLength(0);
    expect(await avisosDe({ evento: evPausado })).toHaveLength(0);
  });

  it('pausar un cliente oculta su aviso ya generado en GET /avisos, GET /avisos/:id y atender; al reactivarlo vuelve', async () => {
    const c = await cliente(asesorA, 'pausar-despues');
    await etapa(c, 1, 'En proceso asesor', D);
    fijarHora('2026-11-10T00:00:00');
    const [aviso] = de(await listar(tokenA), c);
    expect(aviso).toBeDefined();

    await prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    expect(de(await listar(tokenA), c)).toHaveLength(0);
    for (const token of [tokenA, tokenAdmin]) await pedir('get', `/api/avisos/${aviso.id}`, token).expect(404);
    await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenA).expect(404);
    await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenAdmin).expect(403); // el administrador no atiende avisos (ni siquiera los visibles)
    expect((await prisma.avisos.findUnique({ where: { id: aviso.id } }))?.atendido).toBe(false);

    await prisma.clientes.update({ where: { id: c }, data: { pausado: false } });
    expect(de(await listar(tokenA), c)).toHaveLength(1);
    await pedir('get', `/api/avisos/${aviso.id}`, tokenA).expect(200);
  });

  it('CP-39 dos consultas seguidas y dos en paralelo no duplican avisos', async () => {
    const c = await cliente(asesorA, 'cp39');
    const et = await etapa(c, 1, 'En proceso asesor', D);
    const ev = await evento(c, asesorA, D, 'pendiente');
    fijarHora('2026-11-10T00:00:00');

    await listar(tokenA);
    await listar(tokenA);
    expect(await avisosDe({ etapa: et })).toHaveLength(1);
    expect(await avisosDe({ evento: ev })).toHaveLength(1);

    const c2 = await cliente(asesorA, 'cp39-paralelo');
    const et2 = await etapa(c2, 1, 'En proceso asesor', D);
    const ev2 = await evento(c2, asesorA, D, 'pendiente');
    const respuestas = await Promise.all([listar(tokenA), listar(tokenA), listar(tokenAdmin), listar(tokenA)]);
    for (const r of respuestas) expect(de(r, c2)).toHaveLength(2);
    expect(await avisosDe({ etapa: et2 })).toHaveLength(1);
    expect(await avisosDe({ evento: ev2 })).toHaveLength(1);
  });

  it('CP-40 borde de zona: a las 23:30 de Cancún del día D-3 no hay aviso; a las 00:00 del día D-2 sí', async () => {
    const c = await cliente(asesorA, 'cp40');
    const et = await etapa(c, 1, 'En proceso asesor', D);
    const ev = await evento(c, asesorA, D, 'pendiente');

    fijarHora('2026-11-09T23:30:00');
    expect(de(await listar(tokenA), c)).toHaveLength(0);
    expect(await avisosDe({ etapa: et })).toHaveLength(0);
    expect(await avisosDe({ evento: ev })).toHaveLength(0);

    fijarHora('2026-11-10T00:00:00');
    const avisos = de(await listar(tokenA), c);
    expect(avisos).toHaveLength(2);
    expect(avisos.every((a) => a.fecha_alerta === '2026-11-10T05:00:00.000Z')).toBe(true);
  });

  it('CP-41 atender guarda atendido_por = sub y fecha_atencion; atender de nuevo conserva la primera fecha', async () => {
    const c = await cliente(asesorA, 'cp41');
    await etapa(c, 1, 'En proceso asesor', D);
    fijarHora('2026-11-10T08:00:00');
    const [aviso] = de(await listar(tokenA), c);
    expect(aviso.atendido).toBe(false);

    const primera = await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenA).expect(200);
    expect(primera.body.atendido).toBe(true);
    expect(primera.body.atendido_por).toBe(asesorA);
    expect(primera.body.fecha_atencion).toBe(enCancun('2026-11-10T08:00:00').toISOString());

    fijarHora('2026-11-10T20:00:00');
    const segunda = await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenA).expect(200);
    expect(segunda.body.atendido_por).toBe(asesorA);
    expect(segunda.body.fecha_atencion).toBe(enCancun('2026-11-10T08:00:00').toISOString());
  });

  it('el administrador VE los avisos (lista y detalle) pero NO los atiende: 403 y el aviso sigue pendiente', async () => {
    const c = await cliente(asesorA, 'adminvista');
    await etapa(c, 1, 'En proceso asesor', D);
    fijarHora('2026-11-10T08:00:00');
    const [aviso] = de(await listar(tokenA), c);
    expect(aviso.atendido).toBe(false);

    expect(de(await listar(tokenAdmin), c)).toHaveLength(1);
    await pedir('get', `/api/avisos/${aviso.id}`, tokenAdmin).expect(200);

    await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenAdmin).expect(403);
    const despues = await pedir('get', `/api/avisos/${aviso.id}`, tokenA).expect(200);
    expect(despues.body.atendido).toBe(false);
    expect(despues.body.atendido_por).toBeNull();

    // El auxiliar autorizado y el asesor dueño sí pueden.
    await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenA).expect(200);
  });

  it('CP-42 avisos: el asesor ve los de sus clientes, el auxiliar los de autorizados, el administrador todos', async () => {
    const cA = await cliente(asesorA, 'cp42-a');
    const cA2 = await cliente(asesorA, 'cp42-a-sin-autorizar');
    const cB = await cliente(asesorB, 'cp42-b');
    const cBInactivo = await cliente(asesorB, 'cp42-b-autorizacion-inactiva');
    for (const c of [cA, cA2, cB, cBInactivo]) await etapa(c, 1, 'En proceso asesor', D);
    await autorizar(cA, auxiliar, true);
    await autorizar(cB, auxiliar, true);
    await autorizar(cBInactivo, auxiliar, false);

    fijarHora('2026-11-10T00:00:00');
    const todos = [cA, cA2, cB, cBInactivo];
    const clientesDe = (avisos: Aviso[]) => [...new Set(de(avisos, ...todos).map((a) => a.cliente_id))].sort();

    expect(clientesDe(await listar(tokenA))).toEqual([cA, cA2].sort());
    expect(clientesDe(await listar(tokenB))).toEqual([cB, cBInactivo].sort());
    expect(clientesDe(await listar(tokenAuxiliar))).toEqual([cA, cB].sort());
    expect(clientesDe(await listar(tokenAdmin))).toEqual(todos.sort());
  });

  it('el administrador financiero recibe 403 en las tres rutas y sin token es 401', async () => {
    const c = await cliente(asesorA, 'financiero');
    await etapa(c, 1, 'En proceso asesor', D);
    fijarHora('2026-11-10T00:00:00');
    const [aviso] = de(await listar(tokenA), c);
    await pedir('get', '/api/avisos', tokenFinanciero).expect(403);
    await pedir('get', `/api/avisos/${aviso.id}`, tokenFinanciero).expect(403);
    await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenFinanciero).expect(403);
    await pedir('get', '/api/avisos').expect(401);
    await pedir('get', `/api/avisos/${aviso.id}`).expect(401);
    await pedir('patch', `/api/avisos/${aviso.id}/atender`).expect(401);
    expect((await prisma.avisos.findUnique({ where: { id: aviso.id } }))?.atendido).toBe(false);
  });

  it('un aviso deja de aparecer si la etapa se finaliza o el compromiso se mueve fuera de la ventana', async () => {
    const cFin = await cliente(asesorA, 'vigencia-finaliza');
    const etFin = await etapa(cFin, 1, 'En proceso asesor', D);
    const cMov = await cliente(asesorA, 'vigencia-mueve');
    const etMov = await etapa(cMov, 1, 'En proceso asesor', D);
    const cCita = await cliente(asesorA, 'vigencia-cita');
    const evCita = await evento(cCita, asesorA, D, 'pendiente');
    fijarHora('2026-11-10T00:00:00');
    expect(de(await listar(tokenA), cFin, cMov, cCita)).toHaveLength(3);

    await prisma.etapas_tramite.update({ where: { id: etFin }, data: { estatus_id: estatus['Finalizado'] } });
    await prisma.etapas_tramite.update({ where: { id: etMov }, data: { fecha_compromiso: new Date('2026-12-20') } });
    await prisma.eventos_agenda.update({ where: { id: evCita }, data: { estatus: 'cumplido' } });
    expect(de(await listar(tokenA), cFin, cMov, cCita)).toHaveLength(0);
    // El aviso viejo sigue en la base (historial), pero ya no se muestra ni se generó uno nuevo.
    expect(await avisosDe({ etapa: etFin })).toHaveLength(1);
    expect(await avisosDe({ etapa: etMov })).toHaveLength(1);
  });

  it('CP-43 con 1,000 eventos sembrados, agenda y avisos responden en menos de 5 s (RNF-01)', async () => {
    const c = await cliente(asesorA, 'cp43');
    const hasta = 1000;
    await prisma.eventos_agenda.createMany({
      data: Array.from({ length: hasta }, (_, i) => ({
        id: randomUUID(),
        asesor_id: asesorA,
        cliente_id: c,
        fecha: new Date(D),
        hora: new Date(`1970-01-01T${String(8 + (i % 10)).padStart(2, '0')}:00:00Z`),
        motivo: `${prefix} carga ${i}`,
        estatus: 'pendiente' as const,
      })),
    });
    (await prisma.eventos_agenda.findMany({ where: { cliente_id: c }, select: { id: true } })).forEach((e) => eventoIds.push(e.id));

    fijarHora('2026-11-10T00:00:00');
    const inicio = Date.now();
    const avisos = de(await listar(tokenA), c);
    const duracion = Date.now() - inicio;
    expect(avisos).toHaveLength(hasta);
    expect(duracion).toBeLessThan(5000);
  });

  describe('avisos enriquecidos (CP-146 a CP-152)', () => {
    it('CP-146 un aviso de trámite y uno de cita traen cliente, asesor, título, descripción, compromiso, hora y datos de la etapa', async () => {
      const c = await cliente(asesorA, 'cp146');
      const et = await etapa(c, 5, 'En proceso asesor', D, 'Entregar la constancia al cliente.');
      const ev = await evento(c, asesorA, D, 'pendiente', 'Revisión de expediente', '10:00:00');
      fijarHora('2026-11-10T00:00:00');
      const avisos = de(await listar(tokenA), c);
      const tramite = avisos.find((a) => a.tipo === 'tramite')!;
      const cita = avisos.find((a) => a.tipo === 'cita')!;

      expect(tramite).toMatchObject({
        etapa_tramite_id: et,
        evento_id: null,
        cliente_id: c,
        cliente_nombre: `Rosa ${prefix}-cp146 Ficticia`,
        asesor_id: asesorA,
        asesor_nombre: `Elena ${prefix}-asesorA`,
        titulo: 'Estrategia Modalidad 10',
        descripcion: 'Entregar la constancia al cliente.',
        fecha_compromiso: D,
        hora: null,
        numero_paso: 5,
        avance_porcentaje: 40,
        estatus_id: estatus['En proceso asesor'],
        atendido: false,
      });
      expect(cita).toMatchObject({
        etapa_tramite_id: null,
        evento_id: ev,
        cliente_id: c,
        titulo: 'Cita programada',
        descripcion: 'Revisión de expediente',
        fecha_compromiso: D,
        hora: '10:00:00',
        numero_paso: null,
        avance_porcentaje: null,
        estatus_id: null,
      });
    });

    it('CP-147 la etapa sin accion_a_realizar da descripcion null; los campos antiguos no cambian y no se expone nada más del asesor', async () => {
      const c = await cliente(asesorA, 'cp147');
      await etapa(c, 1, 'En proceso asesor', D, null);
      fijarHora('2026-11-10T00:00:00');
      const [aviso] = de(await listar(tokenA), c);
      expect(aviso.descripcion).toBeNull();
      expect(Object.keys(aviso).sort()).toEqual(
        [
          'id', 'tipo', 'etapa_tramite_id', 'evento_id', 'fecha_alerta', 'atendido', 'atendido_por', 'fecha_atencion',
          'cliente_id', 'cliente_nombre', 'asesor_id', 'asesor_nombre', 'titulo', 'descripcion', 'fecha_compromiso',
          'hora', 'numero_paso', 'avance_porcentaje', 'estatus_id',
        ].sort(),
      );
      expect(JSON.stringify(aviso)).not.toContain('@example.test');
      expect(aviso.fecha_alerta).toBe('2026-11-10T05:00:00.000Z');
    });

    it('CP-148 el filtro atendido sigue funcionando y un aviso atendido conserva atendido_por y fecha_atencion enriquecido', async () => {
      const c = await cliente(asesorA, 'cp148');
      await etapa(c, 1, 'En proceso asesor', D);
      await evento(c, asesorA, D, 'pendiente', 'Cita 148', '09:30:00');
      fijarHora('2026-11-10T08:00:00');
      const avisos = de(await listar(tokenA), c);
      const cita = avisos.find((a) => a.tipo === 'cita')!;
      await pedir('patch', `/api/avisos/${cita.id}/atender`, tokenA).expect(200);

      const atendidos = de(await listar(tokenA, '?atendido=true'), c);
      const pendientes = de(await listar(tokenA, '?atendido=false'), c);
      expect(atendidos.map((a) => a.id)).toEqual([cita.id]);
      expect(atendidos[0]).toMatchObject({
        atendido: true,
        atendido_por: asesorA,
        fecha_atencion: enCancun('2026-11-10T08:00:00').toISOString(),
        titulo: 'Cita programada',
        descripcion: 'Cita 148',
        hora: '09:30:00',
      });
      expect(pendientes).toHaveLength(1);
      expect(pendientes[0].tipo).toBe('tramite');
      await pedir('get', '/api/avisos?atendido=quizas', tokenA).expect(400);
    });

    it('CP-149 el auxiliar recibe solo los de sus clientes autorizados y ve asesor_nombre; el administrador recibe todos', async () => {
      const cAut = await cliente(asesorA, 'cp149-autorizado');
      const cOtro = await cliente(asesorB, 'cp149-ajeno');
      await etapa(cAut, 1, 'En proceso asesor', D);
      await etapa(cOtro, 1, 'En proceso asesor', D);
      await autorizar(cAut, auxiliar, true);
      fijarHora('2026-11-10T00:00:00');

      const delAuxiliar = de(await listar(tokenAuxiliar), cAut, cOtro);
      expect(delAuxiliar.map((a) => a.cliente_id)).toEqual([cAut]);
      expect(delAuxiliar[0].asesor_nombre).toBe(`Elena ${prefix}-asesorA`);
      expect(new Set(de(await listar(tokenAdmin), cAut, cOtro).map((a) => a.cliente_id))).toEqual(new Set([cAut, cOtro]));
    });

    it('CP-150 GET /avisos/:id devuelve el aviso enriquecido; ajeno o inexistente 404; id inválido 400; sin token 401', async () => {
      const c = await cliente(asesorA, 'cp150');
      await etapa(c, 5, 'En proceso asesor', D, 'Acción 150');
      fijarHora('2026-11-10T00:00:00');
      const [aviso] = de(await listar(tokenA), c);

      const res = await pedir('get', `/api/avisos/${aviso.id}`, tokenA).expect(200);
      expect(res.body).toMatchObject({ id: aviso.id, titulo: 'Estrategia Modalidad 10', descripcion: 'Acción 150', numero_paso: 5 });
      await pedir('get', `/api/avisos/${aviso.id}`, tokenB).expect(404);
      await pedir('get', `/api/avisos/${aviso.id}`, tokenAuxiliar).expect(404);
      await pedir('get', `/api/avisos/${aviso.id}`, tokenAdmin).expect(200);
      await pedir('get', `/api/avisos/${randomUUID()}`, tokenA).expect(404);
      await pedir('get', '/api/avisos/no-es-un-uuid', tokenA).expect(400);
      await pedir('get', `/api/avisos/${aviso.id}`).expect(401);
    });

    it('CP-151 PATCH atender: aviso ajeno o inexistente 404 y sin token 401', async () => {
      const c = await cliente(asesorA, 'cp151');
      await etapa(c, 1, 'En proceso asesor', D);
      fijarHora('2026-11-10T00:00:00');
      const [aviso] = de(await listar(tokenA), c);

      await pedir('patch', `/api/avisos/${aviso.id}/atender`, tokenB).expect(404);
      await pedir('patch', `/api/avisos/${randomUUID()}/atender`, tokenA).expect(404);
      await pedir('patch', `/api/avisos/${aviso.id}/atender`).expect(401);
      expect((await prisma.avisos.findUnique({ where: { id: aviso.id } }))?.atendido).toBe(false);
    });

    it('CP-152 listar 10 avisos no hace más consultas que listar 2 (sin consultas por aviso)', async () => {
      const pocos = await cliente(asesorB, 'cp152-pocos');
      const muchos = await cliente(asesorA, 'cp152-muchos');
      await etapa(pocos, 1, 'En proceso asesor', D);
      await evento(pocos, asesorB, D, 'pendiente');
      await etapa(muchos, 1, 'En proceso asesor', D);
      for (let i = 0; i < 9; i++) await evento(muchos, asesorA, D, 'pendiente');
      fijarHora('2026-11-10T00:00:00');

      // Se cuentan las llamadas del servicio a la base (Prisma no expone eventos de consulta con el adaptador pg).
      const contar = async (token: string, esperados: number, cliente_id: string) => {
        const consultas = jest.spyOn(prisma, '$queryRaw');
        const escrituras = jest.spyOn(prisma, '$executeRaw');
        const avisos = de(await listar(token), cliente_id);
        expect(avisos).toHaveLength(esperados);
        const total = consultas.mock.calls.length + escrituras.mock.calls.length;
        consultas.mockRestore();
        escrituras.mockRestore();
        return total;
      };
      const conDos = await contar(tokenB, 2, pocos);
      const conDiez = await contar(tokenA, 10, muchos);
      expect(conDiez).toBe(conDos);
    });
  });

  it('CP-193 una cita reagendada genera aviso con alerta a 2 días; las cumplidas y canceladas no', async () => {
    const c = await cliente(asesorA, 'cp193');
    const reagendada = await evento(c, asesorA, D, 'reagendado', 'Reagendada');
    const cumplida = await evento(c, asesorA, D, 'cumplido');
    const cancelada = await evento(c, asesorA, D, 'cancelado');
    fijarHora('2026-11-10T00:00:00');
    const avisos = de(await listar(tokenA), c);
    expect(avisos.map((a) => a.evento_id)).toEqual([reagendada]);
    expect(avisos[0].fecha_alerta).toBe('2026-11-10T05:00:00.000Z');
    expect(await avisosDe({ evento: cumplida })).toHaveLength(0);
    expect(await avisosDe({ evento: cancelada })).toHaveLength(0);
  });

  it('el módulo de modalidades sigue mostrando los avisos de sus clientes (GET /api/gestion/modalidades/alertas)', async () => {
    const c = await cliente(asesorA, 'modalidades');
    const diagnostico = await prisma.diagnostico_especializado.create({ data: { cliente_id: c, asesor_id: asesorA } });
    diagnosticoIds.push(diagnostico.id);
    const aplicacion = await prisma.modalidades_aplicacion.create({
      data: {
        cliente_id: c,
        diagnostico_id: diagnostico.id,
        tipo_modalidad: 'modalidad_10',
        aplica_m10: true,
        seguimientos: { create: [{ modalidad: 'modalidad_10' }] },
      },
    });
    aplicacionIds.push(aplicacion.id);
    const et = await etapa(c, 5, 'En proceso asesor', D, 'Documentos de Modalidad 10');
    const ev = await evento(c, asesorA, D, 'pendiente', 'Cita Modalidad 10');

    fijarHora('2026-11-10T00:00:00');
    const generados = de(await listar(tokenA), c);
    expect(generados).toHaveLength(2);

    const res = await pedir('get', `/api/gestion/modalidades/alertas?cliente_id=${c}`, tokenA).expect(200);
    expect(res.body.compromisos.map((x: { id: string }) => x.id)).toEqual([et]);
    expect(res.body.eventos.map((x: { id: string }) => x.id)).toEqual([ev]);
    expect(res.body.avisos.map((x: { id: string }) => x.id).sort()).toEqual(generados.map((a) => a.id).sort());
    expect(res.body.avisos.every((x: { atendido: boolean; vigente: boolean }) => x.atendido === false && x.vigente === true)).toBe(true);

    // Un aviso atendido deja de aparecer en alertas (alertas solo lista los no atendidos).
    await pedir('patch', `/api/avisos/${generados[0].id}/atender`, tokenA).expect(200);
    const despues = await pedir('get', `/api/gestion/modalidades/alertas?cliente_id=${c}`, tokenA).expect(200);
    expect(despues.body.avisos).toHaveLength(1);
    expect(despues.body.avisos[0].id).not.toBe(generados[0].id);
    // Y el administrador financiero sigue sin acceso a esa ruta (solo asesor).
    await pedir('get', `/api/gestion/modalidades/alertas?cliente_id=${c}`, tokenFinanciero).expect(403);
  });
});
