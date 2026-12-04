import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { fechaLocal } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';
import { EtapasService } from '../src/gestion/etapas/etapas.service';

// Alta del F0 (POST /api/ruta/clientes) contra PostgreSQL de pruebas real. Portada de CP-15 (asesor_id del token),
// CP-15b (16 etapas en Por iniciar con avance 10), CP-15c (rollback si fallan las etapas) y CP-16 (CURP inválida 400 y
// repetida 409) de Isaac, más: CURP simultánea, claves foráneas inexistentes, campos faltantes, fecha de ingreso por
// omisión, roles, y que el POST /api/clientes mínimo de Emilio siga igual. Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `CLI-ALT-${randomUUID().slice(0, 10)}`;
const LETRAS = 'ABCDEFGHIJKLMNPQRSTUVWXYZ';
const azar = (n: number) => Array.from({ length: n }, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join('');
// CURP ficticia con el formato de Emilio (CURP_FORMATO): 4 letras, fecha válida, sexo, 5 letras, homoclave y dígito.
const curpFicticia = () => `${azar(4)}900515H${azar(5)}A${Math.floor(Math.random() * 10)}`;

describe('Alta del F0 con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let etapas: EtapasService;

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let administrador: string;
  let financiero: string;
  let tA: string;
  let tAux: string;
  let tAdmin: string;
  let tFin: string;
  let catalogo: { regimen_id: number; ley_probable_id: number; afore_id: number };

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const server = () => app.getHttpServer();
  const alta = (token: string | undefined, cuerpo: object) => {
    const r = request(server()).post('/api/ruta/clientes');
    return (token ? r.set('Authorization', `Bearer ${token}`) : r).send(cuerpo);
  };
  const cuerpo = (extra: object = {}): Record<string, unknown> => ({
    nombre: 'Rosa',
    apellido_paterno: prefix,
    apellido_materno: 'Ficticia',
    referido_por: 'Una amiga',
    telefono: '9990000000',
    fecha_ingreso: '2026-11-01',
    correo_electronico: `${prefix}.${randomUUID().slice(0, 8)}@example.test`.toLowerCase(),
    fecha_nacimiento: '1970-05-17',
    estado_civil: 'casado',
    dependientes_economicos: 2,
    ...catalogo,
    semanas_imss_reconocidas: 500,
    tiene_issste: 'no',
    observaciones_generales: 'Dato ficticio de prueba.',
    requiere_contadora: 'no',
    sexo: 'mujer',
    domicilio: 'Calle Ficticia 1',
    estado: 'Quintana Roo',
    subdelegacion_imss_probable: 'Subdelegación ficticia',
    cambio_afore: 'no',
    objetivo_cliente: 'pensionarse_asap',
    ...extra,
  });
  const contarPrefijo = () => prisma.clientes.count({ where: { apellido_paterno: prefix } });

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
    etapas = app.get(EtapasService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }

    const [regimen, ley, afore] = await Promise.all([
      prisma.regimen_principal.findFirstOrThrow({ orderBy: { id: 'asc' } }),
      prisma.ley_probable.findFirstOrThrow({ orderBy: { id: 'asc' } }),
      prisma.afore.findFirstOrThrow({ orderBy: { id: 'asc' } }),
    ]);
    catalogo = { regimen_id: regimen.id, ley_probable_id: ley.id, afore_id: afore.id };

    const rolAsesor = await rol('asesor');
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    auxiliar = await usuario(await rol('auxiliar administrativo'), 'auxiliar');
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tAux, tAdmin, tFin] = await Promise.all([asesorA, auxiliar, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      const ids = (await prisma.clientes.findMany({ where: { apellido_paterno: prefix }, select: { id: true } })).map((c) => c.id);
      await prisma.etapas_tramite.deleteMany({ where: { cliente_id: { in: ids } } });
      await prisma.clientes.deleteMany({ where: { id: { in: ids } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-15 el alta fija asesor_id = sub (e ignora el asesor_id enviado) y responde con las fechas AAAA-MM-DD', async () => {
    const r = await alta(tA, cuerpo({ asesor_id: asesorB })).expect(201);
    expect(r.body.asesor_id).toBe(asesorA);
    expect(r.body).toMatchObject({ pausado: false, fecha_ingreso: '2026-11-01', fecha_nacimiento: '1970-05-17', estado_civil: 'casado', sexo: 'mujer', referido_por: 'Una amiga' });
    expect(r.body).not.toHaveProperty('referido_por_cliente_id');
    const fila = await prisma.clientes.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(fila.asesor_id).toBe(asesorA);
    expect(fila.referido_por_cliente_id).toBeNull();
  });

  it('CP-15b el alta deja las 16 etapas, una por paso, en Por iniciar con avance 10', async () => {
    const r = await alta(tA, cuerpo()).expect(201);
    const porIniciar = await prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: 'Por iniciar' } });
    const filas = await prisma.etapas_tramite.findMany({
      where: { cliente_id: r.body.id },
      include: { etapas_proceso: { select: { numero_paso: true } } },
    });
    expect(filas.map((f) => f.etapas_proceso.numero_paso).sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(filas.every((f) => f.estatus_id === porIniciar.id && f.avance_porcentaje === 10)).toBe(true);
  });

  it('CP-15c si falla la creación de las etapas no queda el cliente (rollback de la misma transacción)', async () => {
    const correo = `rollback-${randomUUID()}@example.test`;
    const espia = jest.spyOn(etapas, 'asegurarEtapasDeCliente').mockRejectedValueOnce(new Error('fallo simulado'));
    try {
      await alta(tA, cuerpo({ correo_electronico: correo, curp: curpFicticia() })).expect(500);
      expect(espia).toHaveBeenCalledTimes(1);
      // Se llamó con la transacción: sin ella el cliente no se podría revertir.
      expect(espia.mock.calls[0][1]).toBeDefined();
    } finally {
      espia.mockRestore();
    }
    expect(await prisma.clientes.count({ where: { correo_electronico: correo } })).toBe(0);
  });

  it('CP-16 CURP con formato inválido 400; repetida 409 (aun en minúsculas); un cliente sin CURP no choca con otro', async () => {
    await alta(tA, cuerpo({ curp: 'CURP-INVALIDA' })).expect(400);
    const curp = curpFicticia();
    await alta(tA, cuerpo({ curp })).expect(201);
    const repetida = await alta(tA, cuerpo({ curp })).expect(409);
    expect(repetida.body.message).toBe('Ya existe un cliente con esa CURP.');
    await alta(tA, cuerpo({ curp: curp.toLowerCase() })).expect(409);
    await alta(tA, cuerpo()).expect(201);
    await alta(tA, cuerpo()).expect(201);
    expect(await prisma.clientes.count({ where: { curp } })).toBe(1);
  });

  it('un 409 por CURP repetida no deja etapas sueltas ni un segundo cliente', async () => {
    const curp = curpFicticia();
    const primera = await alta(tA, cuerpo({ curp })).expect(201);
    const antes = await prisma.etapas_tramite.count();
    await alta(tA, cuerpo({ curp })).expect(409);
    expect(await prisma.etapas_tramite.count()).toBe(antes);
    expect(await prisma.clientes.count({ where: { curp } })).toBe(1);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: primera.body.id } })).toBe(16);
  });

  it('altas simultáneas con la misma CURP: exactamente una responde 201, las demás 409, ningún 500 y un solo cliente', async () => {
    const curp = curpFicticia();
    const r = await Promise.all(Array.from({ length: 8 }, () => alta(tA, cuerpo({ curp }))));
    const estados = r.map((x) => x.status).sort();
    expect(estados).toEqual([201, ...Array(7).fill(409)]);
    expect(await prisma.clientes.count({ where: { curp } })).toBe(1);
  });

  it('un régimen, ley probable o AFORE inexistentes responden 400 y no dejan cliente ni etapas', async () => {
    for (const campo of ['regimen_id', 'ley_probable_id', 'afore_id']) {
      const correo = `fk-${campo}-${randomUUID()}@example.test`;
      const r = await alta(tA, cuerpo({ correo_electronico: correo, [campo]: 32000 })).expect(400);
      expect(r.body.message).toBe('El régimen, la ley probable o la AFORE indicados no existen.');
      expect(await prisma.clientes.count({ where: { correo_electronico: correo } })).toBe(0);
    }
  });

  it('cada campo obligatorio del F0 faltante da 400 y no crea nada (22 campos; fecha_ingreso es opcional)', async () => {
    const completo = cuerpo();
    const obligatorios = Object.keys(completo).filter((k) => k !== 'fecha_ingreso');
    expect(obligatorios).toHaveLength(22);
    const antes = await contarPrefijo();
    for (const campo of obligatorios) {
      const { [campo]: _quitado, ...sin } = completo;
      await alta(tA, sin).expect(400);
    }
    expect(await contarPrefijo()).toBe(antes);
  });

  it('cuerpos inválidos: valores fuera de catálogo, rangos de INTEGER y SMALLINT, fechas imposibles o futuras, campos desconocidos', async () => {
    const malos: object[] = [
      { estado_civil: 'otro' },
      { sexo: 'x' },
      { tiene_issste: 'tal vez' },
      { objetivo_cliente: 'nada' },
      { dependientes_economicos: -1 },
      { dependientes_economicos: 2147483648 },
      { semanas_imss_reconocidas: 1.5 },
      { regimen_id: 32768 },
      { regimen_id: 0 },
      { fecha_nacimiento: '2026-02-31' },
      { fecha_nacimiento: '2999-01-01' },
      { fecha_ingreso: '01/11/2026' },
      { rfc: 'X'.repeat(14) },
      { nss: '1'.repeat(12) },
      { ine: 'X'.repeat(19) },
      { referido_por_cliente_id: randomUUID() },
      { grupo_principal_id: 1 },
      { pausado: true },
    ];
    const antes = await contarPrefijo();
    for (const extra of malos) await alta(tA, cuerpo(extra)).expect(400);
    expect(await contarPrefijo()).toBe(antes);
  });

  it('referido_por es solo texto y los campos opcionales (curp, rfc, nss, semanas_a_recuperar, ocupacion, ine) se guardan', async () => {
    const curp = curpFicticia();
    const r = await alta(tA, cuerpo({ curp, rfc: 'PEPJ700517AB1', nss: '12345678901', semanas_a_recuperar: 30, ocupacion: 'Docente', ine: 'ABC123' })).expect(201);
    expect(r.body).toMatchObject({ curp, rfc: 'PEPJ700517AB1', nss: '12345678901', semanas_a_recuperar: 30, ocupacion: 'Docente', ine: 'ABC123', referido_por: 'Una amiga' });
    expect(await prisma.historial_referidor_cliente.count({ where: { cliente_id: r.body.id } })).toBe(0);
  });

  it('sin fecha_ingreso el servidor pone la de hoy en Cancún', async () => {
    const { fecha_ingreso: _f, ...sin } = cuerpo();
    const antes = fechaLocal(new Date());
    const r = await alta(tA, sin).expect(201);
    const despues = fechaLocal(new Date());
    expect([antes, despues]).toContain(r.body.fecha_ingreso);
  });

  it('solo el asesor da de alta: administrador, auxiliar y administrador financiero reciben 403; sin token 401', async () => {
    const antes = await contarPrefijo();
    await alta(tAdmin, cuerpo()).expect(403);
    await alta(tAux, cuerpo()).expect(403);
    await alta(tFin, cuerpo()).expect(403);
    await alta(undefined, cuerpo()).expect(401);
    expect(await contarPrefijo()).toBe(antes);
  });

  it('POST /api/clientes (alta mínima de Emilio) sigue igual: 201, 11 campos y sin etapas; la lista de Emilio ve al cliente', async () => {
    const r = await request(server())
      .post('/api/clientes')
      .set('Authorization', `Bearer ${tA}`)
      .send({ nombre: 'Minimo', apellido_paterno: prefix, correo_electronico: `${prefix}.min@example.test` })
      .expect(201);
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id: r.body.id } })).asesor_id).toBe(asesorA);
    expect(await prisma.etapas_tramite.count({ where: { cliente_id: r.body.id } })).toBe(0);
    const lista = await request(server()).get('/api/clientes').query({ q: prefix, limit: 100 }).set('Authorization', `Bearer ${tAdmin}`).expect(200);
    expect(JSON.stringify(lista.body)).toContain(r.body.id);
  });

  it('un cliente de la ruta F0 también es visible por el GET /api/clientes de Emilio y por las etapas de gestión', async () => {
    const r = await alta(tA, cuerpo()).expect(201);
    await request(server()).get(`/api/clientes/${r.body.id}`).set('Authorization', `Bearer ${tA}`).expect(200);
    const e = await request(server()).get(`/api/clientes/${r.body.id}/etapas`).set('Authorization', `Bearer ${tA}`).expect(200);
    expect(e.body.etapas).toHaveLength(16);
  });
});
