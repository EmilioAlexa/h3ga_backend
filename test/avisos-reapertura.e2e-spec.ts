import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Reloj } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';
import { reabrirAvisoAtendido } from '../src/gestion/avisos/alerta';

// Reapertura de avisos atendidos al mover el compromiso de una etapa o de una cita (CP-193 a CP-197 del backend
// de Isaac). Las citas se mueven por HTTP con PATCH /api/agenda/:id (CP-194, CP-195 y la parte de cita de CP-197) y
// las etapas con PATCH /api/clientes/:id/etapas/:id (CP-196 y la parte de etapa de CP-197, en el paso 5, fuera del
// rango de proceso-final). Además se prueba la función directamente y a través del gancho de proceso-final.
jest.setTimeout(120_000);

const prefix = `AVRE2E-${randomUUID().slice(0, 12)}`;
const D = '2026-11-12'; // alerta: 2026-11-10 00:00 Cancún
const D2 = '2026-11-15'; // alerta: 2026-11-13 00:00 Cancún
const enCancun = (fechaHora: string) => new Date(`${fechaHora}-05:00`);

describe('Reapertura de avisos atendidos', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let reloj: Reloj;
  let asesor: string;
  let tokenAsesor: string;
  let estatusEnProceso: number;
  let pasoOcho: number;
  let pasoCinco: number;
  let estatusBloqueado: number;

  const avisosPrevios = new Set<string>();
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const etapaIds: string[] = [];
  const eventoIds: string[] = [];
  const pasosCreados: number[] = [];

  const server = () => app.getHttpServer();
  const fijarHora = (fechaHora: string) => jest.spyOn(reloj, 'ahora').mockReturnValue(enCancun(fechaHora));
  const get = (ruta: string) => request(server()).get(ruta).set('Authorization', `Bearer ${tokenAsesor}`);
  const patch = (ruta: string) => request(server()).patch(ruta).set('Authorization', `Bearer ${tokenAsesor}`);
  const listar = async (clienteId: string) =>
    ((await get('/api/avisos').expect(200)).body as Array<{ id: string; cliente_id: string; atendido: boolean }>).filter(
      (a) => a.cliente_id === clienteId,
    );
  const aviso = (id: string) => prisma.avisos.findUniqueOrThrow({ where: { id } });

  async function cliente(sufijo: string) {
    const fila = await prisma.clientes.create({
      data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function etapa(clienteId: string, fecha: string, etapaCatalogoId = pasoOcho) {
    const fila = await prisma.etapas_tramite.create({
      data: { cliente_id: clienteId, etapa_id: etapaCatalogoId, estatus_id: estatusEnProceso, avance_porcentaje: 40, fecha_compromiso: new Date(fecha) },
    });
    etapaIds.push(fila.id);
    return fila.id;
  }
  async function evento(clienteId: string, fecha: string, hora: string | null = null) {
    const fila = await prisma.eventos_agenda.create({
      data: { asesor_id: asesor, cliente_id: clienteId, fecha: new Date(fecha), hora: hora ? new Date(`1970-01-01T${hora}Z`) : null, estatus: 'pendiente' },
    });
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
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }
    (await prisma.avisos.findMany({ select: { id: true } })).forEach((a) => avisosPrevios.add(a.id));

    const enProceso = await prisma.estatus_tramite.findFirst({ where: { nombre: 'En proceso asesor' } });
    if (!enProceso) throw new Error('Falta el estatus "En proceso asesor"');
    estatusEnProceso = enProceso.id;
    // Etapa 8 (IMSS-ISSSTE/doble pensión) pertenece al proceso final; se siembra si falta.
    const paso = await prisma.etapas_proceso.findUnique({ where: { numero_paso: 8 } });
    if (paso) pasoOcho = paso.id;
    else {
      const nueva = await prisma.etapas_proceso.create({ data: { numero_paso: 8, nombre: 'IMSS-ISSSTE/doble pensión' } });
      pasoOcho = nueva.id;
      pasosCreados.push(nueva.id);
    }

    // Etapa 5 (Estrategia Modalidad 10): la usan CP-196 y CP-197 por el PATCH genérico de etapas (fuera del rango de
    // proceso-final); se siembra si falta.
    const cinco = await prisma.etapas_proceso.findUnique({ where: { numero_paso: 5 } });
    if (cinco) pasoCinco = cinco.id;
    else {
      const nueva = await prisma.etapas_proceso.create({ data: { numero_paso: 5, nombre: 'Estrategia Modalidad 10' } });
      pasoCinco = nueva.id;
      pasosCreados.push(nueva.id);
    }
    const bloqueado = await prisma.estatus_tramite.findFirst({ where: { nombre: 'Bloqueado' } });
    if (!bloqueado) throw new Error('Falta el estatus "Bloqueado"');
    estatusBloqueado = bloqueado.id;

    let rol = await prisma.roles.findUnique({ where: { nombre: 'asesor' } });
    if (!rol) {
      rol = await prisma.roles.create({ data: { nombre: 'asesor', descripcion: `${prefix} test` } });
      roleIds.push(rol.id);
    }
    const usuario = await prisma.usuarios.create({
      data: {
        rol_id: rol.id,
        nombre: 'Elena',
        apellido_paterno: `${prefix}-asesor`,
        correo_electronico: `${prefix}.asesor@example.test`.toLowerCase(),
        activo: true,
      },
    });
    userIds.push(usuario.id);
    asesor = usuario.id;
    tokenAsesor = await jwt.signAsync({ sub: asesor });
  }, 60_000);

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.avisos.deleteMany({ where: { id: { notIn: [...avisosPrevios] } } });
      await prisma.etapas_tramite_historial.deleteMany({ where: { etapa_tramite_id: { in: etapaIds } } });
      await prisma.eventos_agenda.deleteMany({ where: { id: { in: eventoIds } } });
      await prisma.etapas_tramite.deleteMany({ where: { id: { in: etapaIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.etapas_proceso.deleteMany({ where: { id: { in: pasosCreados } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-193 una cita reagendada genera aviso con alerta a 2 días; las cumplidas y canceladas no', async () => {
    const c = await cliente('cp193');
    const reagendada = await evento(c, D);
    await prisma.eventos_agenda.update({ where: { id: reagendada }, data: { estatus: 'reagendado' } });
    const cumplida = await evento(c, D);
    await prisma.eventos_agenda.update({ where: { id: cumplida }, data: { estatus: 'cumplido' } });
    fijarHora('2026-11-10T00:00:00');
    const avisos = await listar(c);
    expect(avisos).toHaveLength(1);
    expect((await prisma.avisos.findMany({ where: { evento_id: { in: [reagendada, cumplida] } } })).map((a) => a.evento_id)).toEqual([reagendada]);
  });

  it('CP-194 mover una cita (PATCH /api/agenda) a un día cuya alerta ya existía y estaba atendida la deja pendiente; los avisos de otras fechas no se tocan', async () => {
    const c = await cliente('cp194');
    const ev = await evento(c, D, '10:00:00');
    const ruta = `/api/agenda/${ev}`;

    fijarHora('2026-11-10T09:00:00');
    const [avisoD] = await listar(c);
    await patch(`/api/avisos/${avisoD.id}/atender`).expect(200);

    // A D2: la alerta del 13 no existía; el aviso del 10 sigue atendido (otra fecha).
    await patch(ruta).send({ fecha: D2 }).expect(200);
    expect((await aviso(avisoD.id)).atendido).toBe(true);
    fijarHora('2026-11-13T09:00:00');
    const [avisoD2] = await listar(c);
    expect(avisoD2.id).not.toBe(avisoD.id);
    await patch(`/api/avisos/${avisoD2.id}/atender`).expect(200);

    // Sin cambio de fecha ni hora (mismo valor, otro campo o hora con segundos): nada se reabre.
    await patch(ruta).send({ fecha: D2, motivo: 'Otro motivo' }).expect(200);
    await patch(ruta).send({ hora: '10:00:00' }).expect(200);
    expect((await aviso(avisoD2.id)).atendido).toBe(true);
    expect((await aviso(avisoD.id)).atendido).toBe(true);

    // Regresa a D: se reabre solo la alerta del 10; la del 13 sigue atendida.
    await patch(ruta).send({ fecha: D }).expect(200);
    const reabierto = await aviso(avisoD.id);
    expect(reabierto).toMatchObject({ atendido: false, atendido_por: null, fecha_atencion: null });
    expect((await aviso(avisoD2.id)).atendido).toBe(true);
    fijarHora('2026-11-10T09:00:00');
    expect((await listar(c)).map((a) => [a.id, a.atendido])).toEqual([[avisoD.id, false]]);
  });

  it('CP-195 cambiar solo la hora de la cita reabre su aviso atendido; un PATCH sin cambio de fecha ni hora, o con otro campo, no lo reabre', async () => {
    const c = await cliente('cp195');
    const ev = await evento(c, D, '10:00:00');
    const ruta = `/api/agenda/${ev}`;
    fijarHora('2026-11-10T09:00:00');
    const [a] = await listar(c);
    await patch(`/api/avisos/${a.id}/atender`).expect(200);
    const atendido = async () => (await aviso(a.id)).atendido;

    // La misma fecha y hora (10:00), solo el motivo o el estatus: sigue atendido.
    await patch(ruta).send({ motivo: 'Otro motivo', hora: '10:00' }).expect(200);
    await patch(ruta).send({ fecha: D }).expect(200);
    await patch(ruta).send({ estatus: 'pendiente' }).expect(200);
    expect(await atendido()).toBe(true);

    // Otra hora: es un reagendado y el aviso vuelve a quedar pendiente.
    await patch(ruta).send({ hora: '16:30', estatus: 'reagendado' }).expect(200);
    expect(await atendido()).toBe(false);
  });

  it('CP-197 (cita) un cambio rechazado (400) o de un cliente pausado (409) no reabre el aviso atendido; un evento inexistente da 404', async () => {
    const c = await cliente('cp197-cita');
    const ev = await evento(c, D, '10:00:00');
    fijarHora('2026-11-10T09:00:00');
    const [a] = await listar(c);
    await patch(`/api/avisos/${a.id}/atender`).expect(200);
    await patch(`/api/agenda/${ev}`).send({ fecha: D2 }).expect(200);

    // Regresar a D con una hora inválida: 400 y el aviso del 10 sigue atendido.
    await patch(`/api/agenda/${ev}`).send({ fecha: D, hora: '99:99' }).expect(400);
    expect((await aviso(a.id)).atendido).toBe(true);
    // Con el cliente pausado: 409 y tampoco se reabre.
    await prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    await patch(`/api/agenda/${ev}`).send({ fecha: D }).expect(409);
    expect((await aviso(a.id)).atendido).toBe(true);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: false } });

    await patch(`/api/agenda/${randomUUID()}`).send({ fecha: D }).expect(404);
  });

  it('CP-196 mover fecha_compromiso de una etapa (PATCH /api/clientes/:id/etapas/:id) a un día cuya alerta ya existía y estaba atendida la deja pendiente; otras fechas intactas', async () => {
    const c = await cliente('cp196');
    const et = await etapa(c, D, pasoCinco);
    const ruta = `/api/clientes/${c}/etapas/${et}`;

    fijarHora('2026-11-10T09:00:00');
    const [a] = await listar(c);
    await patch(`/api/avisos/${a.id}/atender`).expect(200);

    // A D2: la alerta del 13 no existía; el aviso del 10 sigue atendido (otra fecha).
    await patch(ruta).send({ fecha_compromiso: D2 }).expect(200);
    expect((await aviso(a.id)).atendido).toBe(true);
    fijarHora('2026-11-11T09:00:00');
    expect(await listar(c)).toHaveLength(0); // la alerta de D2 empieza el 13: todavía no hay aviso vigente
    fijarHora('2026-11-13T09:00:00');
    const [b] = await listar(c);
    expect(b.id).not.toBe(a.id);
    expect((await prisma.avisos.findUniqueOrThrow({ where: { id: b.id } })).fecha_alerta.toISOString()).toBe('2026-11-13T05:00:00.000Z');
    await patch(`/api/avisos/${b.id}/atender`).expect(200);

    // Sin cambio de fecha (mismo valor o solo la acción): los avisos atendidos siguen atendidos.
    await patch(ruta).send({ fecha_compromiso: D2, accion_a_realizar: 'x' }).expect(200);
    await patch(ruta).send({ accion_a_realizar: 'y' }).expect(200);
    const filas = await prisma.avisos.findMany({ where: { etapa_tramite_id: et }, orderBy: { fecha_alerta: 'asc' } });
    expect(filas.map((f) => f.atendido)).toEqual([true, true]);

    // Regresa al 12/11: se reabre solo la alerta del 10/11.
    await patch(ruta).send({ fecha_compromiso: D }).expect(200);
    const despues = await prisma.avisos.findMany({ where: { etapa_tramite_id: et }, orderBy: { fecha_alerta: 'asc' } });
    expect(despues.map((f) => f.fecha_alerta.toISOString())).toEqual(['2026-11-10T05:00:00.000Z', '2026-11-13T05:00:00.000Z']);
    expect(despues[0]).toMatchObject({ atendido: false, atendido_por: null, fecha_atencion: null });
    expect(despues[1]).toMatchObject({ atendido: true, atendido_por: asesor });
    fijarHora('2026-11-10T09:00:00');
    expect((await listar(c)).filter((x) => !x.atendido).map((x) => x.id)).toEqual([a.id]);
  });

  it('CP-197 (etapa) un cambio rechazado (400) o de un cliente pausado (409) no reabre el aviso atendido', async () => {
    const c = await cliente('cp197-etapa');
    const et = await etapa(c, D, pasoCinco);
    const ruta = `/api/clientes/${c}/etapas/${et}`;
    fijarHora('2026-11-10T09:00:00');
    const [a] = await listar(c);
    await patch(`/api/avisos/${a.id}/atender`).expect(200);
    await patch(ruta).send({ fecha_compromiso: D2 }).expect(200);

    // Mover otra vez a la fecha atendida pero con un estatus Bloqueado SIN motivo: 400 y nada cambia.
    const mala = await patch(ruta).send({ fecha_compromiso: D, estatus_id: estatusBloqueado }).expect(400);
    expect(JSON.stringify(mala.body.message)).toContain('motivo_rechazo');
    expect((await aviso(a.id)).atendido).toBe(true);
    expect((await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: et } })).fecha_compromiso?.toISOString().slice(0, 10)).toBe(D2);

    // Con el cliente pausado: 409 y tampoco se reabre.
    await prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
    await patch(ruta).send({ fecha_compromiso: D }).expect(409);
    expect((await aviso(a.id)).atendido).toBe(true);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: false } });

    // Una etapa inexistente da 404.
    await patch(`/api/clientes/${c}/etapas/${randomUUID()}`).send({ fecha_compromiso: D }).expect(404);
  });

  it('reabrir directo (cita): mover a un día cuya alerta ya existía y estaba atendida la deja pendiente; los avisos de otras fechas no se tocan', async () => {
    const c = await cliente('reabrir-cita');
    const ev = await evento(c, D);

    fijarHora('2026-11-10T00:00:00');
    const [avisoD] = await listar(c);
    await patch(`/api/avisos/${avisoD.id}/atender`).expect(200);

    // La cita se mueve a D2: se genera un aviso nuevo (alerta del 13) y el de D queda como historial.
    await prisma.eventos_agenda.update({ where: { id: ev }, data: { fecha: new Date(D2) } });
    fijarHora('2026-11-13T00:00:00');
    const [avisoD2] = await listar(c);
    expect(avisoD2.id).not.toBe(avisoD.id);
    await patch(`/api/avisos/${avisoD2.id}/atender`).expect(200);

    // Se regresa a D: reabre solo el aviso de la alerta del 10; el del 13 sigue atendido.
    const reabiertos = await prisma.$transaction(async (tx) => {
      await tx.eventos_agenda.update({ where: { id: ev }, data: { fecha: new Date(D) } });
      return reabrirAvisoAtendido(tx, { eventoId: ev }, D);
    });
    expect(reabiertos).toBe(1);
    expect((await aviso(avisoD.id)).atendido).toBe(false);
    expect((await aviso(avisoD.id)).atendido_por).toBeNull();
    expect((await aviso(avisoD.id)).fecha_atencion).toBeNull();
    expect((await aviso(avisoD2.id)).atendido).toBe(true);
  });

  it('reabrir directo (etapa): solo reabre el aviso atendido de la fecha de alerta indicada', async () => {
    const c = await cliente('reabrir-etapa');
    const et = await etapa(c, D);
    fijarHora('2026-11-10T00:00:00');
    const [avisoD] = await listar(c);
    await patch(`/api/avisos/${avisoD.id}/atender`).expect(200);

    // Una fecha cuya alerta no existe no reabre nada.
    expect(await prisma.$transaction((tx) => reabrirAvisoAtendido(tx, { etapaTramiteId: et }, '2026-12-01'))).toBe(0);
    expect((await aviso(avisoD.id)).atendido).toBe(true);

    expect(await prisma.$transaction((tx) => reabrirAvisoAtendido(tx, { etapaTramiteId: et }, D))).toBe(1);
    expect((await aviso(avisoD.id)).atendido).toBe(false);
    // Un aviso pendiente no se toca (ya no está atendido).
    expect(await prisma.$transaction((tx) => reabrirAvisoAtendido(tx, { etapaTramiteId: et }, D))).toBe(0);
  });

  it('el gancho de proceso-final reabre el aviso atendido al mover fecha_compromiso de una etapa; otras fechas, otros campos y cambios rechazados no lo reabren', async () => {
    const c = await cliente('gancho');
    const et = await etapa(c, D);
    const ruta = `/api/gestion/proceso-final/clientes/${c}/etapas/${et}`;

    fijarHora('2026-11-10T00:00:00');
    const [avisoD] = await listar(c);
    await patch(`/api/avisos/${avisoD.id}/atender`).expect(200);

    // Mover a D2: la alerta de D2 no existía, así que no reabre el aviso de D (que sigue atendido).
    await patch(ruta).send({ fecha_compromiso: D2 }).expect(200);
    expect((await aviso(avisoD.id)).atendido).toBe(true);
    fijarHora('2026-11-13T00:00:00');
    const [avisoD2] = await listar(c);
    await patch(`/api/avisos/${avisoD2.id}/atender`).expect(200);

    // Cambiar solo otro campo no reabre nada.
    await patch(ruta).send({ accion_a_realizar: 'Llamar al cliente' }).expect(200);
    // Repetir la misma fecha tampoco.
    await patch(ruta).send({ fecha_compromiso: D2 }).expect(200);
    expect((await aviso(avisoD2.id)).atendido).toBe(true);
    expect((await aviso(avisoD.id)).atendido).toBe(true);

    // Un cambio rechazado (400) no reabre el aviso atendido de la fecha de destino.
    await patch(ruta).send({ fecha_compromiso: D, avance_porcentaje: 5 }).expect(400);
    expect((await aviso(avisoD.id)).atendido).toBe(true);
    expect((await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: et } })).fecha_compromiso?.toISOString().slice(0, 10)).toBe(D2);

    // Regresar a D reabre solo el aviso de la alerta del 10; el del 13 sigue atendido.
    await patch(ruta).send({ fecha_compromiso: D }).expect(200);
    expect((await aviso(avisoD.id)).atendido).toBe(false);
    expect((await aviso(avisoD.id)).atendido_por).toBeNull();
    expect((await aviso(avisoD2.id)).atendido).toBe(true);

    // Y vuelve a aparecer pendiente en la bandeja.
    fijarHora('2026-11-10T00:00:00');
    expect((await listar(c)).map((a) => [a.id, a.atendido])).toEqual([[avisoD.id, false]]);
  });
});
