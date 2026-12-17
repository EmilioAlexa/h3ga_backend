import { randomUUID } from 'node:crypto';
import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { exigirBaseDePruebas } from './guarda-base-pruebas';
import { DocumentStorageService } from '../src/gestion/almacenamiento-documentos/document-storage.service';

jest.setTimeout(120_000);
const marca = `SC-DOC-${randomUUID().slice(0, 10)}`;
const PDF = Buffer.from('%PDF-1.4\n% archivo ficticio de prueba\n%%EOF\n');
const ruta = (solicitud: string, documento?: string, sufijo = '') => `/api/gestion/servicios-complementarios/solicitudes/${solicitud}/documentos${documento ? `/${documento}` : ''}${sufijo}`;

describe('RF-45/50: seguimiento y documentos con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let db: PrismaService;
  let storage: DocumentStorageService;
  let asesorA: string;
  let clienteA: string;
  let solicitudA: string;
  let tokenA: string;
  let tokenB: string;
  let roleCreated: number | undefined;
  let servicioId: number;
  const usuarios: string[] = [];
  const clientes: string[] = [];
  const solicitudes: string[] = [];
  const claves = new Set<string>();

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const obtenerClave = async (id: string) => (await db.documentos_clientes.findUniqueOrThrow({ where: { id }, select: { archivo_path: true } })).archivo_path;
  const existe = async (key: string) => { try { (await storage.get(key)).stream.destroy(); return true; } catch (e) { if (e instanceof NotFoundException) return false; throw e; } };

  beforeAll(async () => {
    exigirBaseDePruebas(); // las pruebas que escriben catálogos y contratos solo corren en bases "test" o "e2e"

    if (process.env.H3GA_SC_TEST_DATABASE_VERIFIED !== '1') throw new Error('La base de pruebas local no fue verificada');
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(PrismaService);
    storage = app.get(DocumentStorageService);
    const jwt = app.get(JwtService);
    let rol = await db.roles.findUnique({ where: { nombre: 'asesor' } });
    if (!rol) { rol = await db.roles.create({ data: { nombre: 'asesor', descripcion: `${marca} test` } }); roleCreated = rol.id; }
    const a = await db.usuarios.create({ data: { rol_id: rol.id, nombre: 'Asesor', apellido_paterno: marca, correo_electronico: `${marca}-a@example.test`.toLowerCase(), activo: true } });
    const b = await db.usuarios.create({ data: { rol_id: rol.id, nombre: 'Asesor', apellido_paterno: marca, correo_electronico: `${marca}-b@example.test`.toLowerCase(), activo: true } });
    asesorA = a.id; usuarios.push(a.id, b.id);
    tokenA = await jwt.signAsync({ sub: a.id }); tokenB = await jwt.signAsync({ sub: b.id });
    const ca = await db.clientes.create({ data: { nombre: 'Cliente', apellido_paterno: `${marca}-A`, asesor_id: a.id } });
    const cb = await db.clientes.create({ data: { nombre: 'Cliente', apellido_paterno: `${marca}-B`, asesor_id: b.id } });
    clienteA = ca.id; clientes.push(ca.id, cb.id);
    const estado = (await db.estatus_tramite.findMany()).find((e) => e.nombre.toLocaleLowerCase() === 'por iniciar');
    if (!estado) throw new Error('Falta Por iniciar en el catálogo de estados');
    const servicio = await db.servicios.create({ data: { nombre: `${marca} Servicio`, descripcion: 'Prueba documental' } });
    servicioId = servicio.id;
    const sa = await db.servicios_complementarios_tramite.create({ data: { cliente_id: ca.id, servicio_id: servicio.id, estatus_id: estado.id, avance_porcentaje: 10 } });
    const sb = await db.servicios_complementarios_tramite.create({ data: { cliente_id: cb.id, servicio_id: servicio.id, estatus_id: estado.id, avance_porcentaje: 10 } });
    solicitudA = sa.id; solicitudes.push(sa.id, sb.id);
  }, 60_000);

  afterAll(async () => {
    try {
      if (!db) return;
      for (const doc of await db.documentos_clientes.findMany({ where: { cliente_id: { in: clientes } }, select: { archivo_path: true } })) claves.add(doc.archivo_path);
      await db.servicios_complementarios_documentos.deleteMany({ where: { servicio_tramite_id: { in: solicitudes } } });
      await db.servicios_complementarios_historial.deleteMany({ where: { servicio_tramite_id: { in: solicitudes } } });
      await db.documentos_clientes.deleteMany({ where: { cliente_id: { in: clientes } } });
      await db.servicios_complementarios_tramite.deleteMany({ where: { id: { in: solicitudes } } });
      await db.clientes.deleteMany({ where: { id: { in: clientes } } });
      if (servicioId) await db.servicios.delete({ where: { id: servicioId } });
      await db.usuarios.deleteMany({ where: { id: { in: usuarios } } });
      if (roleCreated) await db.roles.delete({ where: { id: roleCreated } });
      for (const key of claves) await storage.removeStrict(key);
    } finally { await app?.close(); }
  }, 60_000);

  it('sube, lista, edita y elimina definitivamente el documento y el archivo', async () => {
    const catalogo = await request(app.getHttpServer()).get('/api/catalogos/tipos-documento').set(auth(tokenA)).expect(200);
    expect(catalogo.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: 1, nombre: 'Acta de nacimiento certificada', grupo: expect.any(String), orden: expect.any(Number) })]));
    const subida = await request(app.getHttpServer()).post(ruta(solicitudA, undefined, '/subir')).set(auth(tokenA))
      .field('tipo_documento_id', '1').field('cliente_id', clienteA)
      .attach('archivo', PDF, { filename: 'prueba.pdf', contentType: 'application/pdf' }).expect(201);
    const docId = subida.body.documento.id as string;
    const keyInicial = await obtenerClave(docId); claves.add(keyInicial);
    expect(subida.body).toMatchObject({ id: expect.any(String), documento: { id: docId, cliente_id: clienteA, tipo_documento_id: 1, nombre_archivo_original: 'prueba.pdf' } });
    expect(subida.body.documento).not.toHaveProperty('archivo_path');
    const listado = await request(app.getHttpServer()).get(ruta(solicitudA)).set(auth(tokenA)).expect(200);
    expect(listado.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: subida.body.id, documento: expect.objectContaining({ id: docId, tipo_documento: { nombre: 'Acta de nacimiento certificada' } }) })]));
    expect(JSON.stringify(listado.body)).not.toContain('archivo_path');
    await request(app.getHttpServer()).patch(ruta(solicitudA, docId)).set(auth(tokenA)).field('tipo_documento_id', '2').field('cliente_id', clienteA).expect(200);
    expect(await obtenerClave(docId)).toBe(keyInicial);
    await request(app.getHttpServer()).patch(ruta(solicitudA, docId)).set(auth(tokenA)).field('tipo_documento_id', '2').field('cliente_id', clienteA)
      .attach('archivo', PDF, { filename: 'nuevo.pdf', contentType: 'application/pdf' }).expect(200);
    const keyNuevo = await obtenerClave(docId); claves.add(keyNuevo);
    expect(keyNuevo).not.toBe(keyInicial);
    expect(await existe(keyInicial)).toBe(false);
    const descarga = await request(app.getHttpServer()).get(ruta(solicitudA, docId, '/descargar')).set(auth(tokenA)).expect(200);
    expect(descarga.headers['content-type']).toContain('application/pdf');
    expect(descarga.headers['content-disposition']).toContain('nuevo.pdf');
    expect(descarga.body).toEqual(PDF);
    await request(app.getHttpServer()).delete(ruta(solicitudA, docId, '/eliminar')).set(auth(tokenA)).send({ confirmar: false }).expect(400);
    await request(app.getHttpServer()).delete(ruta(solicitudA, docId, '/eliminar')).set(auth(tokenB)).send({ confirmar: true }).expect(404);
    await request(app.getHttpServer()).delete(ruta(solicitudA, docId, '/eliminar')).set(auth(tokenA)).send({ confirmar: true }).expect(204);
    expect(await db.documentos_clientes.findUnique({ where: { id: docId } })).toBeNull();
    expect(await db.servicios_complementarios_documentos.findFirst({ where: { documento_id: docId } })).toBeNull();
    expect(await existe(keyNuevo)).toBe(false);
  });

  it('desvincula sin borrar el documento ni el archivo físico', async () => {
    const key = await storage.save({ buffer: PDF, mimetype: 'application/pdf', originalname: 'vinculado.pdf', size: PDF.length } as Express.Multer.File);
    claves.add(key);
    const doc = await db.documentos_clientes.create({ data: { cliente_id: clienteA, tipo_documento_id: 1, archivo_path: key, nombre_archivo_original: 'vinculado.pdf', mime_type: 'application/pdf', subido_por: asesorA } });
    await request(app.getHttpServer()).post(ruta(solicitudA)).set(auth(tokenA)).send({ documento_id: doc.id }).expect(201);
    await request(app.getHttpServer()).delete(ruta(solicitudA, doc.id)).set(auth(tokenA)).expect(204);
    expect(await db.documentos_clientes.findUnique({ where: { id: doc.id } })).not.toBeNull();
    expect(await existe(key)).toBe(true);
  });

  it('guarda y recupera cada versión de observaciones sin duplicar eventos', async () => {
    const detalle = `/api/gestion/servicios-complementarios/solicitudes/${solicitudA}`;
    const seguimiento = `${detalle}/seguimiento`;
    await request(app.getHttpServer()).get(detalle).set(auth(tokenB)).expect(404);
    const inicial = await request(app.getHttpServer()).get(detalle).set(auth(tokenA)).expect(200);
    expect(inicial.body.historial).toEqual([]);
    await request(app.getHttpServer()).patch(seguimiento).set(auth(tokenA)).send({ observaciones: 'Primera nota ficticia' }).expect(200);
    const primera = await request(app.getHttpServer()).get(detalle).set(auth(tokenA)).expect(200);
    const primerEvento = primera.body.historial[0].id as string;
    await request(app.getHttpServer()).patch(seguimiento).set(auth(tokenA)).send({ observaciones: 'Primera nota ficticia' }).expect(200);
    const siguiente = (await db.estatus_tramite.findMany()).find(e => e.nombre.toLocaleLowerCase() === 'en proceso cliente');
    if (!siguiente) throw new Error('Falta En proceso cliente en el catálogo');
    await request(app.getHttpServer()).patch(seguimiento).set(auth(tokenA)).send({ estatus_id: siguiente.id }).expect(200);
    await request(app.getHttpServer()).patch(seguimiento).set(auth(tokenA)).send({ observaciones: 'Segunda nota ficticia' }).expect(200);
    const actual = await request(app.getHttpServer()).get(detalle).set(auth(tokenA)).expect(200);
    expect(actual.body.observaciones).toBe('Segunda nota ficticia');
    expect(actual.body.historial).toHaveLength(3);
    expect(actual.body.historial.filter((e: { observaciones: string }) => e.observaciones === 'Primera nota ficticia')).toHaveLength(2);
    expect(actual.body.historial.filter((e: { observaciones: string }) => e.observaciones === 'Segunda nota ficticia')).toHaveLength(1);
    expect(actual.body.historial.find((e: { id: string }) => e.id === primerEvento)).toMatchObject({ observaciones: 'Primera nota ficticia' });
    expect(actual.body.historial).toEqual(expect.arrayContaining([expect.objectContaining({ estatus_anterior_id: siguiente.id, estatus_nuevo_id: siguiente.id, observaciones: 'Segunda nota ficticia' })]));
    expect(await db.servicios_complementarios_historial.count({ where: { servicio_tramite_id: solicitudA } })).toBe(3);
  });
});
