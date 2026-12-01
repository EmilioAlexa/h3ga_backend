import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Reloj } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';
import { EtapasService } from '../src/gestion/etapas/etapas.service';

// Etapas contra PostgreSQL de pruebas real. Siembra sus datos (incluidas las 16 etapas_proceso si faltan) y solo
// borra lo que creó. Portada de CP-23, CP-28, CP-81 y las pruebas de historial, avance global y rollback (CP-25) del
// backend de Isaac, más asegurarEtapasDeCliente, pausados, administrador financiero (403) y catálogos. La
// reapertura de avisos por PATCH de etapas (CP-196 y CP-197) está en avisos-reapertura.e2e-spec.ts.
jest.setTimeout(120_000);

const prefix = `ETA2E-${randomUUID().slice(0, 12)}`;

const PASOS: Array<[number, string]> = [
  [0, 'Diagnóstico inicial'], [1, 'Diagnóstico especializado'], [2, 'Corrección de datos personales'], [3, 'Unificación de NSS'],
  [4, 'Aclaración/recuperación de semanas'], [5, 'Estrategia Modalidad 10'], [6, 'Estrategia Modalidad 40'], [7, 'Modalidad 40 retroactiva'],
  [8, 'IMSS-ISSSTE/doble pensión'], [9, 'Unificación AFORE/cuentas'], [10, 'SAR 92'], [11, 'Solicitud de pensión'],
  [12, 'Negativa de pensión/recuperación de recursos'], [13, 'Juicio/Jurisdicción'], [14, 'Cobranza Final'], [15, 'Finalización'],
];

interface Etapa {
  id: string;
  cliente_id: string;
  etapa_id: number;
  numero_paso: number;
  nombre: string;
  estatus_id: number;
  avance_porcentaje: number;
  accion_a_realizar: string | null;
  fecha_compromiso: string | null;
  fecha_completada: string | null;
  reactivado_en: string | null;
  motivo_rechazo: string | null;
}
interface Lista {
  avance_global: number;
  etapas: Etapa[];
}

describe('Etapas con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let reloj: Reloj;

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

  const estatus: Record<string, number> = {};
  const pasoId: Record<number, number> = {};
  const pasosCreados: number[] = [];
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'post' | 'patch', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const listar = async (token: string, clienteId: string) => (await pedir('get', `/api/clientes/${clienteId}/etapas`, token).expect(200)).body as Lista;
  const rutaEtapa = (clienteId: string, etapaId: string) => `/api/clientes/${clienteId}/etapas/${etapaId}`;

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
  // Un cliente con sus 16 etapas (como si ya se hubieran consultado) y la etapa del paso pedido en el estatus pedido.
  async function clienteConEtapas(asesor: string, sufijo: string, paso: number, estatusNombre: string, avance: number, pausado = false) {
    const id = await cliente(asesor, sufijo, pausado);
    await prisma.etapas_tramite.createMany({
      data: PASOS.map(([n]) => ({
        cliente_id: id,
        etapa_id: pasoId[n],
        estatus_id: n === paso ? estatus[estatusNombre] : estatus['Por iniciar'],
        avance_porcentaje: n === paso ? avance : 10,
      })),
    });
    const etapa = await prisma.etapas_tramite.findFirstOrThrow({ where: { cliente_id: id, etapa_id: pasoId[paso] } });
    return { clienteId: id, etapaId: etapa.id, ruta: rutaEtapa(id, etapa.id) };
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
    reloj = app.get(Reloj);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }

    for (const nombre of ['Por iniciar', 'En proceso cliente', 'En proceso asesor', 'En proceso Instituto', 'Finalizado', 'Bloqueado', 'No aplica']) {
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
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    auxiliar = await usuario(await rol('auxiliar administrativo'), 'auxiliar');
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tB, tAux, tAdmin, tFin] = await Promise.all([asesorA, asesorB, auxiliar, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS avie2e_falla ON etapas_tramite_historial');
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS avie2e_falla()');
      const etapas = await prisma.etapas_tramite.findMany({ where: { cliente_id: { in: clienteIds } }, select: { id: true } });
      const ids = etapas.map((e) => e.id);
      await prisma.avisos.deleteMany({ where: { etapa_tramite_id: { in: ids } } });
      await prisma.etapas_tramite_historial.deleteMany({ where: { etapa_tramite_id: { in: ids } } });
      await prisma.etapas_tramite.deleteMany({ where: { id: { in: ids } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.etapas_proceso.deleteMany({ where: { id: { in: pasosCreados } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('GET etapas crea las 16 la primera vez que se consulta un cliente sin etapas, en orden, con su nombre y el avance global; el ajeno recibe 404', async () => {
    const c = await cliente(asesorA, 'primera-consulta');
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: c } })).toBe(0);

    const lista = await listar(tA, c);
    expect(lista.etapas.map((e) => e.numero_paso)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(lista.etapas[0].nombre).toBe('Diagnóstico inicial');
    expect(lista.etapas.every((e) => e.estatus_id === estatus['Por iniciar'] && e.avance_porcentaje === 10 && e.cliente_id === c)).toBe(true);
    // etapa_id es el id del catálogo (no el número de paso).
    expect(lista.etapas.map((e) => e.etapa_id)).toEqual(PASOS.map(([n]) => pasoId[n]));
    expect(lista.avance_global).toBe(10);
    expect(lista.etapas[0]).toMatchObject({ fecha_compromiso: null, fecha_completada: null, reactivado_en: null, accion_a_realizar: null, motivo_rechazo: null });

    // El asesor marca a mano: la etapa 0 Finalizada (100) y la 1 No aplica (fuera del global).
    const por = (n: number) => lista.etapas.find((e) => e.numero_paso === n)!.id;
    await pedir('patch', rutaEtapa(c, por(0)), tA, { estatus_id: estatus['Finalizado'] }).expect(200);
    await pedir('patch', rutaEtapa(c, por(1)), tA, { estatus_id: estatus['No aplica'] }).expect(200);
    // (100 + 14 etapas de 10) / 15 = 16
    expect((await listar(tA, c)).avance_global).toBe(16);

    await pedir('get', `/api/clientes/${c}/etapas`, tB).expect(404);
    await pedir('get', `/api/clientes/${randomUUID()}/etapas`, tA).expect(404);
    await pedir('get', '/api/clientes/no-es-un-uuid/etapas', tA).expect(404);
    await pedir('get', `/api/clientes/${c}/etapas`).expect(401);
  });

  it('asegurarEtapasDeCliente es idempotente: consultas repetidas y en paralelo no duplican y solo se completan las que faltan', async () => {
    const c = await cliente(asesorA, 'idempotente');
    const respuestas = await Promise.all([listar(tA, c), listar(tA, c), listar(tAdmin, c), listar(tA, c)]);
    for (const r of respuestas) expect(r.etapas).toHaveLength(16);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: c } })).toBe(16);
    await listar(tA, c);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: c } })).toBe(16);

    // Un cliente que ya tiene alguna etapa no se completa solo con consultarlo (solo se crean las 16 si no hay ninguna).
    const parcial = await cliente(asesorA, 'parcial');
    await prisma.etapas_tramite.create({ data: { cliente_id: parcial, etapa_id: pasoId[3], estatus_id: estatus['En proceso asesor'], avance_porcentaje: 40 } });
    expect((await listar(tA, parcial)).etapas).toHaveLength(1);
    // La función directa sí completa las que faltan sin tocar la existente.
    const servicio = app.get(EtapasService);
    expect(await servicio.asegurarEtapasDeCliente(parcial)).toBe(15);
    expect(await servicio.asegurarEtapasDeCliente(parcial)).toBe(0);
    const lista = await listar(tA, parcial);
    expect(lista.etapas).toHaveLength(16);
    expect(lista.etapas.find((e) => e.numero_paso === 3)).toMatchObject({ estatus_id: estatus['En proceso asesor'], avance_porcentaje: 40 });
  });

  it('CP-23 Bloqueado sin motivo_rechazo responde 400; con motivo, el historial lo guarda', async () => {
    const { ruta, etapaId } = await clienteConEtapas(asesorA, 'cp23', 3, 'En proceso asesor', 40);
    await pedir('patch', ruta, tA, { estatus_id: estatus['Bloqueado'] }).expect(400);
    const vacio = await pedir('patch', ruta, tA, { estatus_id: estatus['Bloqueado'], motivo_rechazo: '   ' }).expect(400);
    expect(JSON.stringify(vacio.body.message)).toContain('motivo_rechazo');

    const con = await pedir('patch', ruta, tA, { estatus_id: estatus['Bloqueado'], motivo_rechazo: 'Error en el acta de nacimiento' }).expect(200);
    expect(con.body).toMatchObject({ estatus_id: estatus['Bloqueado'], avance_porcentaje: 40, motivo_rechazo: 'Error en el acta de nacimiento' });
    const filas = await prisma.etapas_tramite_historial.findMany({ where: { etapa_tramite_id: etapaId } });
    // El 400 no dejó rastro: solo hay el cambio válido.
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ motivo_rechazo: 'Error en el acta de nacimiento', estatus_anterior_id: estatus['En proceso asesor'], estatus_nuevo_id: estatus['Bloqueado'], cambiado_por: asesorA });
  });

  it('avance fuera de 20 a 90 en un estatus En proceso responde 400 y no cambia nada; un estatus inexistente también', async () => {
    const { ruta, etapaId } = await clienteConEtapas(asesorA, 'avance', 3, 'Por iniciar', 10);
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 95 }).expect(400);
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 10 }).expect(400);
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 50.5 }).expect(400);
    await pedir('patch', ruta, tA, { estatus_id: 999 }).expect(400);
    const sinCambios = await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: etapaId } });
    expect(sinCambios).toMatchObject({ estatus_id: estatus['Por iniciar'], avance_porcentaje: 10 });
    expect(await prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: etapaId } })).toBe(0);
    const ok = await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 50 }).expect(200);
    expect(ok.body).toMatchObject({ estatus_id: estatus['En proceso cliente'], avance_porcentaje: 50 });
  });

  it('Finalizado llena fecha_completada con la fecha de Cancún; salir de Bloqueado llena reactivado_en y parte del avance congelado', async () => {
    jest.spyOn(reloj, 'ahora').mockReturnValue(new Date('2026-11-11T04:30:00Z')); // 23:30 del 10 en Cancún
    const f = await clienteConEtapas(asesorA, 'finaliza', 3, 'En proceso asesor', 50);
    const fin = await pedir('patch', f.ruta, tA, { estatus_id: estatus['Finalizado'] }).expect(200);
    expect(fin.body.avance_porcentaje).toBe(100);
    expect(fin.body.fecha_completada).toBe('2026-11-10');

    const b = await clienteConEtapas(asesorA, 'reactiva', 3, 'En proceso asesor', 65);
    await pedir('patch', b.ruta, tA, { estatus_id: estatus['Bloqueado'], motivo_rechazo: 'Trámite detenido por el Instituto' }).expect(200);
    const reactivada = await pedir('patch', b.ruta, tA, { estatus_id: estatus['En proceso Instituto'] }).expect(200);
    expect(reactivada.body.avance_porcentaje).toBe(65);
    expect(reactivada.body.reactivado_en).not.toBeNull();
  });

  it('el historial se lista por GET, en orden, y una etapa de otro cliente en la misma URL no se alcanza', async () => {
    const { ruta, clienteId } = await clienteConEtapas(asesorA, 'historial', 3, 'Por iniciar', 10);
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 30 }).expect(200);
    await pedir('patch', ruta, tA, { avance_porcentaje: 35 }).expect(200); // solo avance: no genera historial
    await pedir('patch', ruta, tA, { estatus_id: estatus['Finalizado'] }).expect(200);
    const lista = await pedir('get', `${ruta}/historial`, tA).expect(200);
    expect((lista.body as Array<{ estatus_nuevo_id: number; cambiado_por: string }>).map((x) => x.estatus_nuevo_id)).toEqual([estatus['En proceso cliente'], estatus['Finalizado']]);
    expect((lista.body as Array<{ cambiado_por: string }>).every((x) => x.cambiado_por === asesorA)).toBe(true);

    const otra = await clienteConEtapas(asesorA, 'historial-otra', 3, 'Por iniciar', 10);
    await pedir('get', `/api/clientes/${otra.clienteId}/etapas/${ruta.split('/').pop()}/historial`, tA).expect(404);
    await pedir('get', `/api/clientes/${clienteId}/etapas/${randomUUID()}/historial`, tA).expect(404);
    await pedir('get', `/api/clientes/${clienteId}/etapas/no-es-uuid/historial`, tA).expect(400);
  });

  it('CP-25 si falla el insert del historial, la etapa conserva estatus y avance (rollback de toda la transacción)', async () => {
    const motivo = `${prefix}-FALLA`;
    // Un trigger de la prueba hace fallar el INSERT del historial solo para este motivo (no afecta a otras filas).
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION avie2e_falla() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.motivo_rechazo = '${motivo}' THEN RAISE EXCEPTION 'falla de prueba del historial'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS avie2e_falla ON etapas_tramite_historial');
    await prisma.$executeRawUnsafe('CREATE TRIGGER avie2e_falla BEFORE INSERT ON etapas_tramite_historial FOR EACH ROW EXECUTE FUNCTION avie2e_falla()');
    try {
      const { ruta, etapaId } = await clienteConEtapas(asesorA, 'cp25', 3, 'En proceso asesor', 40);
      const r = await pedir('patch', ruta, tA, { estatus_id: estatus['Bloqueado'], motivo_rechazo: motivo, accion_a_realizar: 'no debe quedar', fecha_compromiso: '2026-12-01' });
      expect(r.status).toBe(500);
      const etapa = await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: etapaId } });
      expect(etapa).toMatchObject({ estatus_id: estatus['En proceso asesor'], avance_porcentaje: 40, motivo_rechazo: null, accion_a_realizar: null, fecha_compromiso: null });
      expect(await prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: etapaId } })).toBe(0);
      // Con otro motivo el mismo PATCH sí funciona: la falla era solo del historial.
      await pedir('patch', ruta, tA, { estatus_id: estatus['Bloqueado'], motivo_rechazo: 'otro motivo' }).expect(200);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS avie2e_falla ON etapas_tramite_historial');
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS avie2e_falla()');
    }
  });

  it('CP-28 asesor ajeno recibe 404; auxiliar y administrador reciben 403 al escribir etapas; el propietario sí puede', async () => {
    const { clienteId, ruta } = await clienteConEtapas(asesorA, 'cp28', 3, 'Por iniciar', 10);
    const cuerpo = { estatus_id: estatus['En proceso asesor'], avance_porcentaje: 30 };
    await pedir('patch', ruta, tB, cuerpo).expect(404);
    await autorizar(clienteId, auxiliar, true);
    await pedir('patch', ruta, tAux, cuerpo).expect(403);
    await pedir('patch', ruta, tAdmin, cuerpo).expect(403);
    await pedir('patch', ruta, tFin, cuerpo).expect(403);
    await pedir('patch', ruta).expect(401);
    // El propietario sí puede, y los rechazos anteriores no cambiaron nada.
    await pedir('patch', ruta, tA, cuerpo).expect(200);
    await pedir('patch', rutaEtapa(clienteId, randomUUID()), tA, cuerpo).expect(404);
    await pedir('patch', rutaEtapa(clienteId, 'no-es-uuid'), tA, cuerpo).expect(400);
  });

  it('CP-81 el auxiliar con autorización activa lee las etapas y el historial; sin autorización o con autorización inactiva recibe 404; no escribe aunque esté autorizado', async () => {
    const { clienteId, etapaId, ruta } = await clienteConEtapas(asesorA, 'cp81', 3, 'Por iniciar', 10);
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 30 }).expect(200);
    const inactivo = await clienteConEtapas(asesorA, 'cp81-inactivo', 3, 'Por iniciar', 10);
    const sin = await clienteConEtapas(asesorA, 'cp81-sin', 3, 'Por iniciar', 10);
    await autorizar(clienteId, auxiliar, true);
    await autorizar(inactivo.clienteId, auxiliar, false);

    expect((await listar(tAux, clienteId)).etapas).toHaveLength(16);
    expect((await pedir('get', `${ruta}/historial`, tAux).expect(200)).body).toHaveLength(1);
    await pedir('get', `/api/clientes/${inactivo.clienteId}/etapas`, tAux).expect(404);
    await pedir('get', `${inactivo.ruta}/historial`, tAux).expect(404);
    await pedir('get', `/api/clientes/${sin.clienteId}/etapas`, tAux).expect(404);

    await pedir('patch', ruta, tAux, { estatus_id: estatus['Finalizado'] }).expect(403);
    await pedir('post', `/api/clientes/${clienteId}/etapas`, tAux, { etapa_id: pasoId[0], estatus_id: estatus['Por iniciar'] }).expect(403);
    expect((await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: etapaId } })).estatus_id).toBe(estatus['En proceso cliente']);
  });

  it('el administrador lee las etapas de cualquier cliente pero no escribe', async () => {
    const { clienteId, ruta } = await clienteConEtapas(asesorB, 'admin', 3, 'Por iniciar', 10);
    expect((await listar(tAdmin, clienteId)).etapas).toHaveLength(16);
    await pedir('get', `${ruta}/historial`, tAdmin).expect(200);
    await pedir('patch', ruta, tAdmin, { estatus_id: estatus['Finalizado'] }).expect(403);
  });

  it('clientes pausados: la lectura de etapas e historial sigue permitida (sin crearles etapas) y las escrituras responden 409', async () => {
    const { clienteId, etapaId, ruta } = await clienteConEtapas(asesorA, 'pausado', 3, 'Por iniciar', 10, true);
    await autorizar(clienteId, auxiliar, true);
    for (const token of [tA, tAux, tAdmin]) {
      expect((await listar(token, clienteId)).etapas).toHaveLength(16);
      await pedir('get', `${ruta}/historial`, token).expect(200);
    }
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 30 }).expect(409);
    await pedir('patch', ruta, tA, { fecha_compromiso: '2026-11-12' }).expect(409);
    expect(await prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: etapaId } })).toBe(0);
    expect((await prisma.etapas_tramite.findUniqueOrThrow({ where: { id: etapaId } })).estatus_id).toBe(estatus['Por iniciar']);

    // Un cliente pausado sin etapas se lee vacío y no se le crean al consultarlo.
    const vacio = await cliente(asesorA, 'pausado-vacio', true);
    expect((await listar(tA, vacio)).etapas).toEqual([]);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: vacio } })).toBe(0);

    await prisma.clientes.update({ where: { id: clienteId }, data: { pausado: false } });
    await pedir('patch', ruta, tA, { estatus_id: estatus['En proceso cliente'], avance_porcentaje: 30 }).expect(200);
    await prisma.clientes.update({ where: { id: vacio }, data: { pausado: false } });
    expect((await listar(tA, vacio)).etapas).toHaveLength(16);
  });

  it('el PATCH valida el cuerpo: fecha imposible, campos desconocidos (la etapa no cambia) y null borra fecha y acción', async () => {
    const { ruta, etapaId } = await clienteConEtapas(asesorA, 'validacion', 3, 'En proceso asesor', 40);
    await pedir('patch', ruta, tA, { fecha_compromiso: '2026-02-30' }).expect(400);
    await pedir('patch', ruta, tA, { etapa_id: 1 }).expect(400);
    await pedir('patch', ruta, tA, { estatus_id: 'tres' }).expect(400);
    const ok = await pedir('patch', ruta, tA, { fecha_compromiso: '2026-11-12', accion_a_realizar: 'Entregar constancia' }).expect(200);
    expect(ok.body).toMatchObject({ fecha_compromiso: '2026-11-12', accion_a_realizar: 'Entregar constancia', estatus_id: estatus['En proceso asesor'] });
    const borra = await pedir('patch', ruta, tA, { fecha_compromiso: null, accion_a_realizar: null }).expect(200);
    expect(borra.body).toMatchObject({ fecha_compromiso: null, accion_a_realizar: null });
    expect(await prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: etapaId } })).toBe(0);
  });

  it('POST de etapas responde 501 al asesor (403 a los demás) y GET /catalogos/etapas responde 501 a los tres roles', async () => {
    const c = await cliente(asesorA, 'stubs');
    const cuerpo = { etapa_id: pasoId[0], estatus_id: estatus['Por iniciar'] };
    await pedir('post', `/api/clientes/${c}/etapas`, tA, cuerpo).expect(501);
    await pedir('post', `/api/clientes/${c}/etapas`, tA, {}).expect(400);
    await pedir('post', `/api/clientes/${c}/etapas`, tB, cuerpo).expect(404);
    await pedir('post', `/api/clientes/${c}/etapas`, tAdmin, cuerpo).expect(403);
    await pedir('post', `/api/clientes/${c}/etapas`, tFin, cuerpo).expect(403);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: c } })).toBe(0);
    for (const token of [tA, tAux, tAdmin]) await pedir('get', '/api/catalogos/etapas', token).expect(501);
    await pedir('get', '/api/catalogos/etapas', tFin).expect(403);
    await pedir('get', '/api/catalogos/etapas').expect(401);
  });

  it('GET /catalogos/estatus lista los 9 estatus ordenados por id para los tres roles', async () => {
    for (const token of [tA, tAux, tAdmin]) {
      const lista = (await pedir('get', '/api/catalogos/estatus', token).expect(200)).body as Array<{ id: number; nombre: string; categoria: string }>;
      expect(lista.map((e) => e.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(lista[1]).toMatchObject({ nombre: 'Por iniciar', categoria: 'pendiente', avance_porcentaje_fijo: 10 });
    }
    await pedir('get', '/api/catalogos/estatus', tFin).expect(403);
    await pedir('get', '/api/catalogos/estatus').expect(401);
  });

  it('el administrador financiero recibe 403 en todas las rutas de etapas', async () => {
    const { clienteId, ruta } = await clienteConEtapas(asesorA, 'financiero', 3, 'Por iniciar', 10);
    await pedir('get', `/api/clientes/${clienteId}/etapas`, tFin).expect(403);
    await pedir('get', `${ruta}/historial`, tFin).expect(403);
    await pedir('patch', ruta, tFin, { avance_porcentaje: 30 }).expect(403);
    await pedir('post', `/api/clientes/${clienteId}/etapas`, tFin, { etapa_id: pasoId[0], estatus_id: estatus['Por iniciar'] }).expect(403);
  });

  // Brecha conocida: la regla D2 queda fuera de este port. Finalizar la etapa 2 no falla.
  it('finalizar la etapa 2 (corrección de datos personales) funciona y no falla aunque la regla D2 no esté', async () => {
    const { ruta, etapaId } = await clienteConEtapas(asesorA, 'etapa-2', 2, 'En proceso asesor', 50);
    const r = await pedir('patch', ruta, tA, { estatus_id: estatus['Finalizado'] }).expect(200);
    expect(r.body).toMatchObject({ estatus_id: estatus['Finalizado'], avance_porcentaje: 100 });
    expect(await prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: etapaId } })).toBe(1);
  });
  it.todo('D2: al finalizar la etapa 2 se copian las correcciones F2 (CURP, RFC, fecha de nacimiento, sexo, nombre) al expediente del cliente (pendiente: la regla D2 queda fuera de este port)');
});
