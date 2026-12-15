import { randomUUID } from 'node:crypto';
import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Reloj } from '../src/common/fechas';
import { PrismaService } from '../src/database/prisma.service';
import { DocumentStorageService } from '../src/gestion/almacenamiento-documentos/document-storage.service';

// Folio AA-MM-NNN de los documentos nuevos del expediente y catálogo de la matriz documental, contra PostgreSQL de pruebas real.
// El reloj se fija con jest.spyOn(reloj, 'ahora') en años futuros (2040 a 2043) para no chocar con los folios reales ni con otras
// suites que corren a la vez; la suite borra los documentos, clientes y archivos que creó.
jest.setTimeout(240_000);

const prefix = `DOC-FOLIO-${randomUUID().slice(0, 10)}`;
const PDF = Buffer.from('%PDF-1.4\n% documento ficticio de prueba\n%%EOF\n');
const enCancun = (fechaHora: string) => new Date(`${fechaHora}-05:00`);
const ACUMULABLE = 20; // Actas de nacimiento de beneficiarios (se acumula)

describe('Folio de documentos y catálogo con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let almacen: DocumentStorageService;
  let reloj: Reloj;
  let asesor: string;
  let tAsesor: string;
  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const claves = new Set<string>();

  const fijar = (fechaHora: string) => jest.spyOn(reloj, 'ahora').mockReturnValue(enCancun(fechaHora));
  const subir = (clienteId: string, tipo: number | string, campos: Record<string, string> = {}, token = tAsesor) => {
    const r = request(app.getHttpServer()).post(`/api/clientes/${clienteId}/documentos`).set('Authorization', `Bearer ${token}`).field('tipo_documento_id', String(tipo));
    for (const [k, v] of Object.entries(campos)) r.field(k, v);
    return r.attach('archivo', PDF, { filename: 'doc.pdf', contentType: 'application/pdf' });
  };
  async function cliente(sufijo: string) {
    const fila = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor }, select: { id: true } });
    clienteIds.push(fila.id);
    return fila.id;
  }
  const folios = async (anio: string) =>
    (await prisma.documentos_clientes.findMany({ where: { cliente_id: { in: clienteIds }, numero_referencia: { startsWith: `${anio}-` } }, select: { numero_referencia: true } })).map((d) => d.numero_referencia as string).sort();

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
    almacen = app.get(DocumentStorageService);
    reloj = app.get(Reloj);
    const original = almacen.save.bind(almacen);
    jest.spyOn(almacen, 'save').mockImplementation(async (archivo) => {
      const clave = await original(archivo);
      claves.add(clave);
      return clave;
    });
    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) throw new Error('DATABASE_URL fuera de una base de pruebas local');

    let rol = await prisma.roles.findUnique({ where: { nombre: 'asesor' } });
    if (!rol) {
      rol = await prisma.roles.create({ data: { nombre: 'asesor', descripcion: `${prefix} test` } });
      roleIds.push(rol.id);
    }
    const u = await prisma.usuarios.create({ data: { rol_id: rol.id, nombre: 'Prueba', apellido_paterno: `${prefix}-asesor`, correo_electronico: `${prefix}.asesor@example.test`.toLowerCase(), activo: true } });
    userIds.push(u.id);
    asesor = u.id;
    tAsesor = await app.get(JwtService).signAsync({ sub: asesor });
  }, 60_000);

  afterEach(() => { reloj.ahora = Reloj.prototype.ahora; });

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.documentos_clientes.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      for (const clave of claves) {
        try {
          await almacen.remove(clave);
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
        }
      }
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('alta con folio AA-MM-NNN con la hora local de Cancún; el numero_referencia que manda el cliente se ignora', async () => {
    fijar('2040-03-05T10:00:00');
    const c = await cliente('alta');
    const r = await subir(c, ACUMULABLE, { numero_referencia: 'MIO-1' }).expect(201);
    expect(r.body.numero_referencia).toBe('40-03-001');
    expect(r.body.numero_referencia).not.toBe('MIO-1');
    const fila = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(fila.numero_referencia).toBe('40-03-001');
    // Sin mandarlo: el siguiente consecutivo, aunque cambie el mes (el consecutivo es del año, no del mes).
    fijar('2040-11-20T09:00:00');
    const r2 = await subir(c, ACUMULABLE).expect(201);
    expect(r2.body.numero_referencia).toBe('40-11-002');
  });

  it('con la hora real el folio lleva el año y mes locales y un consecutivo de al menos 3 dígitos', async () => {
    const c = await cliente('real');
    const r = await subir(c, ACUMULABLE).expect(201);
    expect(r.body.numero_referencia).toMatch(/^\d{2}-(0[1-9]|1[0-2])-\d{3,}$/);
  });

  it('reinicio de año con reloj simulado: el 1 de enero local (aunque en UTC ya sea otro día) vuelve a 001 y no se mezcla con el año anterior', async () => {
    const c = await cliente('anio');
    fijar('2041-12-31T23:30:00'); // 04:30 UTC del 1 de enero de 2042
    const a = await subir(c, ACUMULABLE).expect(201);
    expect(a.body.numero_referencia).toBe('41-12-001');
    fijar('2042-01-01T00:30:00');
    const b = await subir(c, ACUMULABLE).expect(201);
    expect(b.body.numero_referencia).toBe('42-01-001');
    fijar('2041-12-31T23:59:00');
    const d = await subir(c, ACUMULABLE).expect(201);
    expect(d.body.numero_referencia).toBe('41-12-002');
    fijar('2042-02-10T12:00:00');
    const e = await subir(c, ACUMULABLE).expect(201);
    expect(e.body.numero_referencia).toBe('42-02-002');
  });

  it('pasa de 999 sin truncar: 999 -> 1000 -> 1001', async () => {
    const c = await cliente('mil');
    await prisma.documentos_clientes.create({ data: { cliente_id: c, tipo_documento_id: ACUMULABLE, archivo_path: 'no-existe.pdf', numero_referencia: '43-05-999', subido_por: asesor } });
    fijar('2043-06-01T10:00:00');
    expect((await subir(c, ACUMULABLE).expect(201)).body.numero_referencia).toBe('43-06-1000');
    expect((await subir(c, ACUMULABLE).expect(201)).body.numero_referencia).toBe('43-06-1001');
  });

  it('20 altas simultáneas de 20 clientes distintos: 20 folios distintos y consecutivos, sin duplicados', async () => {
    const lote = await Promise.all(Array.from({ length: 20 }, (_v, i) => cliente(`simult-${i}`)));
    fijar('2044-04-15T10:00:00');
    const rs = await Promise.all(lote.map((c) => subir(c, ACUMULABLE)));
    expect(rs.map((r) => r.status)).toEqual(Array(20).fill(201));
    const recibidos = rs.map((r) => r.body.numero_referencia as string).sort();
    expect(new Set(recibidos).size).toBe(20);
    expect(recibidos).toEqual(Array.from({ length: 20 }, (_v, i) => `44-04-${String(i + 1).padStart(3, '0')}`));
    expect(await folios('44')).toEqual(recibidos);
  });

  it('un folio con formato distinto escrito a mano antes no altera el consecutivo', async () => {
    const c = await cliente('manual');
    await prisma.documentos_clientes.create({ data: { cliente_id: c, tipo_documento_id: ACUMULABLE, archivo_path: 'no-existe.pdf', numero_referencia: '45-01-ABC', subido_por: asesor } });
    await prisma.documentos_clientes.create({ data: { cliente_id: c, tipo_documento_id: ACUMULABLE, archivo_path: 'no-existe-2.pdf', numero_referencia: '45-13-050', subido_por: asesor } });
    fijar('2045-02-01T10:00:00');
    expect((await subir(c, ACUMULABLE).expect(201)).body.numero_referencia).toBe('45-02-001');
  });

  it('tipo fuera del catálogo: 400 (un tipo antiguo oculto, uno inexistente), sin crear nada y sin dejar archivo', async () => {
    const c = await cliente('fuera');
    for (const tipo of [7, 10, 11, 12, 14, 16, 17, 999]) {
      const r = await subir(c, tipo).expect(400);
      expect({ tipo, mensaje: r.body.message }).toEqual({ tipo, mensaje: 'El tipo de documento no está en el catálogo.' });
    }
    expect(await prisma.documentos_clientes.count({ where: { cliente_id: c } })).toBe(0);
    // Por la ruta de gestión documental del expediente también.
    const g = await request(app.getHttpServer())
      .post(`/api/gestion/documental/clientes/${c}/documentos`)
      .set('Authorization', `Bearer ${tAsesor}`)
      .field('tipo_documento_id', '7')
      .attach('archivo', PDF, { filename: 'doc.pdf', contentType: 'application/pdf' });
    expect(g.status).toBe(400);
    expect(await prisma.documentos_clientes.count({ where: { cliente_id: c } })).toBe(0);
  });

  it('la ruta de gestión documental también asigna folio del servidor e ignora el del cliente', async () => {
    fijar('2046-07-07T10:00:00');
    const c = await cliente('gd');
    const g = await request(app.getHttpServer())
      .post(`/api/gestion/documental/clientes/${c}/documentos`)
      .set('Authorization', `Bearer ${tAsesor}`)
      .field('tipo_documento_id', String(ACUMULABLE))
      .field('numero_referencia', 'MIO-9')
      .attach('archivo', PDF, { filename: 'doc.pdf', contentType: 'application/pdf' })
      .expect(201);
    expect(g.body.numero_referencia).toBe('46-07-001');
  });

  it('el folio es inmutable: editar con otro numero_referencia (solo, junto a otros campos o null) no lo cambia, por las dos rutas de edición', async () => {
    fijar('2047-08-08T10:00:00');
    const c = await cliente('inmutable');
    const subido = await subir(c, ACUMULABLE).expect(201);
    const id = subido.body.id as string;
    expect(subido.body.numero_referencia).toBe('47-08-001');
    const folioBd = async () => (await prisma.documentos_clientes.findUniqueOrThrow({ where: { id }, select: { numero_referencia: true } })).numero_referencia;
    const rutas = [`/api/clientes/${c}/documentos/${id}`, `/api/gestion/documental/documentos/${id}`];
    let n = 0;
    for (const ruta of rutas) {
      for (const cuerpo of [{ numero_referencia: 'HACK-1' }, { numero_referencia: null }, { numero_referencia: '' }, { numero_referencia: 'HACK-2', observaciones: `obs ${++n}` }]) {
        const r = await request(app.getHttpServer()).patch(ruta).set('Authorization', `Bearer ${tAsesor}`).send(cuerpo).expect(200);
        expect(r.body.numero_referencia).toBe('47-08-001');
        expect(await folioBd()).toBe('47-08-001');
        if ('observaciones' in cuerpo) expect(r.body.observaciones).toBe(cuerpo.observaciones); // lo demás sí se edita
      }
    }
    // el contrato del DTO se conserva: sigue aceptándose el campo, pero uno que no es texto sigue siendo 400
    await request(app.getHttpServer()).patch(rutas[0]).set('Authorization', `Bearer ${tAsesor}`).send({ numero_referencia: 5 }).expect(400);
    expect(await folioBd()).toBe('47-08-001');
  });

  it('los documentos ya subidos de un tipo oculto conservan su tipo y su folio y siguen saliendo en la lista del cliente', async () => {
    const c = await cliente('viejo');
    const d = await prisma.documentos_clientes.create({ data: { cliente_id: c, tipo_documento_id: 7, archivo_path: 'viejo.pdf', numero_referencia: 'R-77', subido_por: asesor } });
    const r = await request(app.getHttpServer()).get(`/api/clientes/${c}/documentos`).set('Authorization', `Bearer ${tAsesor}`).expect(200);
    expect(r.body).toEqual([expect.objectContaining({ id: d.id, tipo_documento_id: 7, numero_referencia: 'R-77' })]);
  });
});
