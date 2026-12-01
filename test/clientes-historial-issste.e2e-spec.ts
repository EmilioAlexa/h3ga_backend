import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Historial laboral e información ISSSTE del cliente contra PostgreSQL de pruebas real. Crea sus propios datos y los
// borra. Portada de CP-21 (historial laboral 1:1 por cliente), CP-93 a CP-100 (ISSSTE: alta, reemplazo, 409 sin
// historial, roles) y de las pruebas de Isaac, más pausados, administrador financiero (403) y PUT simultáneos.
jest.setTimeout(120_000);

const prefix = `CLI-HIS-${randomUUID().slice(0, 10)}`;

describe('Historial laboral e información ISSSTE con PostgreSQL de pruebas', () => {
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

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'put', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const rutaH = (clienteId: string) => `/api/clientes/${clienteId}/historial-laboral`;
  const rutaI = (clienteId: string) => `/api/clientes/${clienteId}/historial-laboral/issste`;

  const historial = { semanas_issste: 520, salario_promedio: 18500.5, ultimo_patron: 'Patrón Ficticio S.A. de C.V.', vigencia_derechos: 'si' };
  const issste = { nss_issste: '12345678901', regimen_pensionario: 'Décimo transitorio', anios_laborados: 18.5 };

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
      const hist = await prisma.historial_laboral.findMany({ where: { cliente_id: { in: clienteIds } }, select: { id: true } });
      await prisma.informacion_issste.deleteMany({ where: { historial_laboral_id: { in: hist.map((h) => h.id) } } });
      await prisma.historial_laboral.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-21 historial laboral: sin historial el GET responde 200 vacío; el PUT crea y expone el salario como número', async () => {
    const c = await cliente(asesorA, 'cp21');
    const vacio = await pedir('get', rutaH(c), tA).expect(200);
    expect(vacio.text === '' || vacio.body === null || Object.keys(vacio.body).length === 0).toBe(true);

    const creado = (await pedir('put', rutaH(c), tA, historial).expect(200)).body;
    expect(creado).toMatchObject({ cliente_id: c, semanas_issste: 520, salario_promedio: 18500.5, vigencia_derechos: 'si', activo: true });
    expect(typeof creado.salario_promedio).toBe('number');
    expect((await pedir('get', rutaH(c), tA).expect(200)).body).toEqual(creado);
  });

  it('PUT del historial es un upsert: dos PUT dejan un solo registro con el mismo id y reemplazan los valores', async () => {
    const c = await cliente(asesorA, 'upsert-h');
    const a = (await pedir('put', rutaH(c), tA, historial).expect(200)).body;
    const b = (await pedir('put', rutaH(c), tA, { ...historial, semanas_issste: 600, activo: false }).expect(200)).body;
    expect(b.id).toBe(a.id);
    expect(b).toMatchObject({ semanas_issste: 600, activo: false });
    expect(await prisma.historial_laboral.count({ where: { cliente_id: c } })).toBe(1);
  });

  it('PUT simultáneos del historial dejan un solo registro y ningún 500', async () => {
    const c = await cliente(asesorA, 'conc-h');
    const r = await Promise.all(Array.from({ length: 6 }, (_, i) => pedir('put', rutaH(c), tA, { ...historial, semanas_issste: 100 + i })));
    expect(r.map((x) => x.status)).toEqual(Array(6).fill(200));
    expect(await prisma.historial_laboral.count({ where: { cliente_id: c } })).toBe(1);
  });

  it('roles del historial: asesor dueño y administrador leen; asesor ajeno 404; auxiliar (aun autorizado) y financiero 403; sin token 401', async () => {
    const c = await cliente(asesorA, 'roles-h');
    await autorizar(c, auxiliar, true);
    await pedir('put', rutaH(c), tA, historial).expect(200);
    await pedir('get', rutaH(c), tA).expect(200);
    await pedir('get', rutaH(c), tAdmin).expect(200);
    await pedir('get', rutaH(c), tB).expect(404);
    await pedir('get', rutaH(c), tAux).expect(403);
    await pedir('get', rutaH(c), tFin).expect(403);
    await pedir('get', rutaH(c)).expect(401);
    // Escritura: solo el asesor dueño.
    await pedir('put', rutaH(c), tAdmin, historial).expect(403);
    await pedir('put', rutaH(c), tAux, historial).expect(403);
    await pedir('put', rutaH(c), tFin, historial).expect(403);
    await pedir('put', rutaH(c), tB, historial).expect(404);
    await pedir('put', rutaH(c), undefined, historial).expect(401);
  });

  it('un id que no es UUID o un cliente inexistente dan 404', async () => {
    await pedir('get', rutaH('no-es-uuid'), tA).expect(404);
    await pedir('get', rutaH(randomUUID()), tA).expect(404);
    await pedir('put', rutaI(randomUUID()), tA, issste).expect(404);
  });

  it('cuerpo inválido del historial: 400 (campos faltantes, enteros y montos fuera de rango, vigencia fuera del catálogo, campos extra)', async () => {
    const c = await cliente(asesorA, 'val-h');
    const malos: object[] = [
      {},
      { ...historial, semanas_issste: 2147483648 },
      { ...historial, semanas_issste: -1 },
      { ...historial, semanas_issste: 1.5 },
      { ...historial, salario_promedio: 100000000 },
      { ...historial, salario_promedio: 1.234 },
      { ...historial, vigencia_derechos: 'otra' },
      { ...historial, ultimo_patron: undefined },
      { ...historial, cliente_id: randomUUID() },
    ];
    for (const cuerpo of malos) await pedir('put', rutaH(c), tA, cuerpo).expect(400);
    expect(await prisma.historial_laboral.count({ where: { cliente_id: c } })).toBe(0);
  });

  it('los límites válidos se aceptan sin 500', async () => {
    const c = await cliente(asesorA, 'lim-h');
    const r = await pedir('put', rutaH(c), tA, { ...historial, semanas_issste: 2147483647, salario_promedio: 99999999.99 }).expect(200);
    expect(r.body).toMatchObject({ semanas_issste: 2147483647, salario_promedio: 99999999.99 });
  });

  it('cliente pausado: el GET responde 200 y el PUT 409 sin escribir', async () => {
    const c = await cliente(asesorA, 'pausado', true);
    await pedir('get', rutaH(c), tA).expect(200);
    await pedir('get', rutaI(c), tA).expect(200);
    await pedir('put', rutaH(c), tA, historial).expect(409);
    await pedir('put', rutaI(c), tA, issste).expect(409);
    expect(await prisma.historial_laboral.count({ where: { cliente_id: c } })).toBe(0);
  });

  it('CP-93 ISSSTE sin historial laboral: GET 200 vacío y PUT 409 con el mensaje de Isaac', async () => {
    const c = await cliente(asesorA, 'cp93');
    const vacio = await pedir('get', rutaI(c), tA).expect(200);
    expect(vacio.text === '' || vacio.body === null || Object.keys(vacio.body).length === 0).toBe(true);
    const r = await pedir('put', rutaI(c), tA, issste).expect(409);
    expect(r.body.message).toBe('Primero registra el historial laboral del cliente.');
  });

  it('CP-94/95 ISSSTE: el PUT crea con historial; el GET devuelve la fila con años como número', async () => {
    const c = await cliente(asesorA, 'cp94');
    const h = (await pedir('put', rutaH(c), tA, historial).expect(200)).body;
    const creada = (await pedir('put', rutaI(c), tA, issste).expect(200)).body;
    expect(creada).toMatchObject({ historial_laboral_id: h.id, nss_issste: '12345678901', regimen_pensionario: 'Décimo transitorio', anios_laborados: 18.5, activo: true });
    expect(typeof creada.anios_laborados).toBe('number');
    expect((await pedir('get', rutaI(c), tA).expect(200)).body).toEqual(creada);
  });

  it('CP-96/97 ISSSTE es un upsert: dos PUT dejan una fila, conservan su id (el del cuerpo solo vale al crear) y limpian lo no enviado', async () => {
    const c = await cliente(asesorA, 'cp96');
    await pedir('put', rutaH(c), tA, historial).expect(200);
    const primera = (await pedir('put', rutaI(c), tA, { ...issste, id: randomUUID() }).expect(200)).body;
    const segunda = (await pedir('put', rutaI(c), tA, { nss_issste: '999', regimen_pensionario: 'Ley 73', id: randomUUID() }).expect(200)).body;
    expect(segunda.id).toBe(primera.id);
    expect(segunda).toMatchObject({ nss_issste: '999', regimen_pensionario: 'Ley 73', anios_laborados: null });
    expect(await prisma.informacion_issste.count({ where: { historial_laboral_id: primera.historial_laboral_id } })).toBe(1);
  });

  it('PUT simultáneos de ISSSTE dejan una sola fila y ningún 500', async () => {
    const c = await cliente(asesorA, 'conc-i');
    const h = (await pedir('put', rutaH(c), tA, historial).expect(200)).body;
    const r = await Promise.all(Array.from({ length: 6 }, (_, i) => pedir('put', rutaI(c), tA, { ...issste, nss_issste: `N${i}` })));
    expect(r.map((x) => x.status)).toEqual(Array(6).fill(200));
    expect(await prisma.informacion_issste.count({ where: { historial_laboral_id: h.id } })).toBe(1);
  });

  it('un id que ya es de otra información ISSSTE responde 409, no 500', async () => {
    const c1 = await cliente(asesorA, 'dup1');
    const c2 = await cliente(asesorA, 'dup2');
    await pedir('put', rutaH(c1), tA, historial).expect(200);
    await pedir('put', rutaH(c2), tA, historial).expect(200);
    const primera = (await pedir('put', rutaI(c1), tA, issste).expect(200)).body;
    const r = await pedir('put', rutaI(c2), tA, { ...issste, id: primera.id }).expect(409);
    expect(r.body.message).toBe('El id enviado ya pertenece a otra información ISSSTE.');
  });

  it('CP-98/99/100 roles de ISSSTE: asesor dueño y administrador leen; escribe solo el asesor dueño; auxiliar y financiero 403; asesor ajeno 404', async () => {
    const c = await cliente(asesorA, 'roles-i');
    await autorizar(c, auxiliar, true);
    await pedir('put', rutaH(c), tA, historial).expect(200);
    await pedir('put', rutaI(c), tA, issste).expect(200);
    await pedir('get', rutaI(c), tA).expect(200);
    await pedir('get', rutaI(c), tAdmin).expect(200);
    await pedir('get', rutaI(c), tB).expect(404);
    await pedir('get', rutaI(c), tAux).expect(403);
    await pedir('get', rutaI(c), tFin).expect(403);
    await pedir('put', rutaI(c), tAdmin, issste).expect(403);
    await pedir('put', rutaI(c), tAux, issste).expect(403);
    await pedir('put', rutaI(c), tFin, issste).expect(403);
    await pedir('put', rutaI(c), tB, issste).expect(404);
  });

  it('cuerpo inválido de ISSSTE: 400 (nss, régimen o años fuera de rango, id no UUID, historial_laboral_id en el cuerpo)', async () => {
    const c = await cliente(asesorA, 'val-i');
    await pedir('put', rutaH(c), tA, historial).expect(200);
    const malos: object[] = [
      {},
      { ...issste, nss_issste: '' },
      { ...issste, nss_issste: '1'.repeat(21) },
      { ...issste, regimen_pensionario: '' },
      { ...issste, anios_laborados: 1000 },
      { ...issste, anios_laborados: -1 },
      { ...issste, anios_laborados: 1.234 },
      { ...issste, id: 'no-uuid' },
      { ...issste, historial_laboral_id: randomUUID() },
    ];
    for (const cuerpo of malos) await pedir('put', rutaI(c), tA, cuerpo).expect(400);
    await pedir('put', rutaI(c), tA, { ...issste, anios_laborados: 999.99 }).expect(200);
  });
});
