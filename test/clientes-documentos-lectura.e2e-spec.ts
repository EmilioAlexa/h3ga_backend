import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { CATALOGO_TIPOS_DOCUMENTO, ETIQUETA_GRUPO } from '../src/gestion/documentos-cliente/catalogo-tipos-documento';
import { PrismaService } from '../src/database/prisma.service';
import { DocumentStorageService } from '../src/gestion/almacenamiento-documentos/document-storage.service';

// Lectura de los documentos del cliente y catálogo de tipos de documento (rutas de Isaac) contra PostgreSQL de pruebas real
// y el almacenamiento local. Portada de CP-48 (descargar el documento de un cliente ajeno 404) y de "listar y obtener
// respetan el alcance" del módulo de documentos de Isaac, más administrador financiero (403), pausados, encabezados de
// descarga, archivo faltante, y que lo que sube gestión documental (/gestion/documental) se lea por estas rutas. Crea sus
// datos y borra sus archivos.
jest.setTimeout(120_000);

const prefix = `CLI-DOC-${randomUUID().slice(0, 10)}`;
const PDF = Buffer.from('%PDF-1.4\n% documento ficticio de prueba\n%%EOF\n');

describe('Documentos del cliente (lectura) con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let almacen: DocumentStorageService;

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
  const documentoIds: string[] = [];
  const claves: string[] = [];
  const etapaIds: string[] = [];

  const server = () => app.getHttpServer();
  const pedir = (ruta: string, token?: string) => {
    const r = request(server()).get(ruta).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const json = (r: { body: unknown }) => JSON.parse((r.body as Buffer).toString('utf8'));
  const rutaD = (c: string, d?: string, extra = '') => `/api/clientes/${c}/documentos${d ? `/${d}` : ''}${extra}`;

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
    const fila = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, pausado }, select: { id: true } });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function autorizar(clienteId: string, auxiliarId: string, activo: boolean) {
    const fila = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo } });
    autorizacionIds.push(fila.id);
  }
  // Documento con archivo real en el almacenamiento local.
  async function documento(clienteId: string, extra: Record<string, unknown> = {}, conArchivo = true) {
    let clave = 'inexistente.pdf';
    if (conArchivo) {
      clave = await almacen.save({ buffer: PDF, mimetype: 'application/pdf', originalname: 'x.pdf', size: PDF.length } as Express.Multer.File);
      claves.push(clave);
    }
    const fila = await prisma.documentos_clientes.create({
      data: { cliente_id: clienteId, tipo_documento_id: 1, archivo_path: clave, nombre_archivo_original: 'Acta de nacimiento ñ.pdf', mime_type: 'application/pdf', subido_por: asesorA, ...extra },
    });
    documentoIds.push(fila.id);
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
    almacen = app.get(DocumentStorageService);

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
      await prisma.documentos_clientes.deleteMany({ where: { OR: [{ id: { in: documentoIds } }, { cliente_id: { in: clienteIds } }] } });
      await prisma.etapas_tramite.deleteMany({ where: { id: { in: etapaIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      for (const clave of claves) await almacen.remove(clave);
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('listar: asesor dueño, auxiliar autorizado y administrador leen (arreglo plano ordenado, sin archivo_path); estatus nulo = por_confirmar', async () => {
    const c = await cliente(asesorA, 'lista');
    await autorizar(c, auxiliar, true);
    const d1 = await documento(c, { fecha_carga: new Date('2026-11-01T10:00:00Z'), estatus: 'si', numero_referencia: 'N-1' });
    const d2 = await documento(c, { fecha_carga: new Date('2026-11-02T10:00:00Z'), estatus: null });
    const d3 = await documento(c, { fecha_carga: new Date('2026-11-01T10:00:00Z'), estatus: 'no', observaciones: 'Ilegible' });
    const esperado = [d1, d3].sort().concat(d2);
    for (const t of [tA, tAux, tAdmin]) {
      const r = await pedir(rutaD(c), t).expect(200);
      const lista = json(r) as Array<Record<string, unknown>>;
      expect(Array.isArray(lista)).toBe(true);
      expect(lista.map((d) => d.id)).toEqual(esperado);
      expect(r.text ?? (r.body as Buffer).toString()).not.toContain('archivo_path');
      expect(lista.find((d) => d.id === d1)).toMatchObject({ cliente_id: c, tipo_documento_id: 1, estatus: 'si', numero_referencia: 'N-1', general: true, etapa_tramite_id: null, subido_por: asesorA });
      expect(lista.find((d) => d.id === d2)?.estatus).toBe('por_confirmar');
      expect(lista.find((d) => d.id === d3)).toMatchObject({ estatus: 'no', observaciones: 'Ilegible' });
    }
  });

  it('un cliente sin documentos responde 200 con una lista vacía', async () => {
    const c = await cliente(asesorA, 'vacio');
    expect(json(await pedir(rutaD(c), tA).expect(200))).toEqual([]);
  });

  it('el alcance: asesor ajeno 404, auxiliar sin autorización o con la autorización inactiva 404, financiero 403, sin token 401, id inválido o inexistente 404', async () => {
    const c = await cliente(asesorA, 'alcance');
    const d = await documento(c);
    const inactivo = await cliente(asesorA, 'inactivo');
    await autorizar(inactivo, auxiliar, false);
    for (const ruta of [rutaD(c), rutaD(c, d), rutaD(c, d, '/descargar')]) {
      await pedir(ruta, tB).expect(404);
      await pedir(ruta, tAux).expect(404);
      await pedir(ruta, tFin).expect(403);
      await pedir(ruta).expect(401);
    }
    await pedir(rutaD(inactivo), tAux).expect(404);
    await pedir(rutaD('no-es-uuid'), tA).expect(404);
    await pedir(rutaD(randomUUID()), tA).expect(404);
    await pedir(rutaD(randomUUID()), tAdmin).expect(404);
  });

  it('obtener: 200 con los datos; el documento de otro cliente, inexistente o con id inválido responde 404 (inexistente) o 400 (no UUID)', async () => {
    const c1 = await cliente(asesorA, 'obt1');
    const c2 = await cliente(asesorA, 'obt2');
    const d = await documento(c1);
    const r = json(await pedir(rutaD(c1, d), tA).expect(200));
    expect(r).toMatchObject({ id: d, cliente_id: c1, mime_type: 'application/pdf', nombre_archivo_original: 'Acta de nacimiento ñ.pdf' });
    expect(r).not.toHaveProperty('archivo_path');
    await pedir(rutaD(c2, d), tA).expect(404);
    await pedir(rutaD(c1, randomUUID()), tA).expect(404);
    await pedir(rutaD(c1, 'no-es-uuid'), tA).expect(400);
  });

  it('un documento de una etapa de trámite sale con su etapa y general = false', async () => {
    const c = await cliente(asesorA, 'etapa');
    const paso = await prisma.etapas_proceso.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const estatus = await prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: 'Por iniciar' } });
    const etapa = await prisma.etapas_tramite.create({ data: { cliente_id: c, etapa_id: paso.id, estatus_id: estatus.id, avance_porcentaje: 10 } });
    etapaIds.push(etapa.id);
    const d = await documento(c, { etapa_tramite_id: etapa.id });
    expect(json(await pedir(rutaD(c, d), tA).expect(200))).toMatchObject({ etapa_tramite_id: etapa.id, general: false });
  });

  it('un cliente pausado se lee: lista, obtener y descargar responden 200', async () => {
    const c = await cliente(asesorA, 'pausado', true);
    const d = await documento(c);
    expect(json(await pedir(rutaD(c), tA).expect(200))).toHaveLength(1);
    await pedir(rutaD(c, d), tA).expect(200);
    await pedir(rutaD(c, d, '/descargar'), tA).expect(200);
  });

  it('descargar: el archivo íntegro con Content-Type guardado, adjunto con el nombre original codificado, nosniff y sin caché', async () => {
    const c = await cliente(asesorA, 'descarga');
    await autorizar(c, auxiliar, true);
    const d = await documento(c);
    for (const t of [tA, tAux, tAdmin]) {
      const r = await pedir(rutaD(c, d, '/descargar'), t).expect(200);
      expect(r.headers['content-type']).toContain('application/pdf');
      expect(r.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''Acta%20de%20nacimiento%20%C3%B1.pdf`);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['cache-control']).toBe('private, no-store');
      expect(Number(r.headers['content-length'])).toBe(PDF.length);
      expect((r.body as Buffer).equals(PDF)).toBe(true);
    }
  });

  it('CP-48 descargar el documento de un cliente ajeno responde 404 y no llega a leer el archivo', async () => {
    const c = await cliente(asesorA, 'cp48');
    const d = await documento(c);
    const leer = jest.spyOn(almacen, 'get');
    try {
      await pedir(rutaD(c, d, '/descargar'), tB).expect(404);
      await pedir(rutaD(c, d, '/descargar'), tAux).expect(404);
      await pedir(rutaD(c, d, '/descargar'), tFin).expect(403);
      expect(leer).not.toHaveBeenCalled();
    } finally {
      leer.mockRestore();
    }
  });

  it('un archivo que falta en el almacenamiento, o una clave que no es de este almacenamiento, responde 404 con su mensaje', async () => {
    const c = await cliente(asesorA, 'faltante');
    const falta = await documento(c, { archivo_path: `${randomUUID()}.pdf` }, false);
    const ajena = await documento(c, { archivo_path: 'clientes/x/1-123.pdf' }, false);
    for (const d of [falta, ajena]) {
      const r = await pedir(rutaD(c, d, '/descargar'), tA).expect(404);
      expect(json(r).message).toBe('El archivo del documento no está disponible.');
    }
  });

  it('catálogo de tipos de documento: asesor, auxiliar y administrador reciben los 47 de la matriz documental por grupo y en el orden del Excel (sin los tipos antiguos ocultos); financiero 403; sin token 401', async () => {
    const enTabla = await prisma.tipo_documento.findMany({ orderBy: { id: 'asc' } });
    const idPorNombre = new Map(enTabla.map((f) => [f.nombre, f.id]));
    const esperado = CATALOGO_TIPOS_DOCUMENTO.map((t, i) => ({ id: idPorNombre.get(t.nombre), nombre: t.nombre, grupo: ETIQUETA_GRUPO[t.grupo], orden: i + 1 }));
    expect(esperado).toHaveLength(47);
    expect(esperado.every((e) => e.id !== undefined)).toBe(true);
    for (const t of [tA, tAux, tAdmin]) {
      const r = json(await pedir('/api/catalogos/tipos-documento', t).expect(200)) as Array<{ id: number; nombre: string }>;
      expect(r).toEqual(esperado);
      // Los antiguos fuera de la matriz siguen en la tabla pero no salen.
      for (const oculto of [7, 10, 11, 12, 14, 16, 17]) expect(r.some((x) => x.id === oculto)).toBe(false);
    }
    await pedir('/api/catalogos/tipos-documento', tFin).expect(403);
    await pedir('/api/catalogos/tipos-documento').expect(401);
  });

  it('los documentos que sube gestión documental (/gestion/documental) se leen y se descargan por las rutas de Isaac (estatus por_confirmar)', async () => {
    const c = await cliente(asesorA, 'cruzado');
    const subido = await request(server())
      .post(`/api/gestion/documental/clientes/${c}/documentos`)
      .set('Authorization', `Bearer ${tA}`)
      .field('tipo_documento_id', '1')
      .attach('archivo', PDF, { filename: 'Subido por gestion.pdf', contentType: 'application/pdf' })
      .expect(201);
    documentoIds.push(subido.body.id);
    const fila = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: subido.body.id } });
    claves.push(fila.archivo_path);
    const lista = json(await pedir(rutaD(c), tA).expect(200)) as Array<Record<string, unknown>>;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id: subido.body.id, estatus: 'por_confirmar', nombre_archivo_original: 'Subido por gestion.pdf' });
    const r = await pedir(rutaD(c, subido.body.id, '/descargar'), tA).expect(200);
    expect((r.body as Buffer).equals(PDF)).toBe(true);
    // y la ruta de gestión documental sigue igual
    await request(server()).get(`/api/gestion/documental/clientes/${c}/documentos`).set('Authorization', `Bearer ${tA}`).expect(200);
  });

  it('la revisión (PATCH) existe desde el #91 pero respeta el alcance: el asesor dueño revisa (200), el ajeno 404, el financiero 403, sin token 401; el borrado no existe (404)', async () => {
    const c = await cliente(asesorA, 'revision');
    const d = await documento(c);
    // el asesor de otro cliente no puede revisar: 404 y el documento no cambia
    await request(server()).patch(rutaD(c, d)).set('Authorization', `Bearer ${tB}`).send({ estatus: 'si' }).expect(404);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: d } })).estatus).toBeNull();
    // el rol financiero no tiene la ruta: 403; sin token: 401
    await request(server()).patch(rutaD(c, d)).set('Authorization', `Bearer ${tFin}`).send({ estatus: 'si' }).expect(403);
    await request(server()).patch(rutaD(c, d)).send({ estatus: 'si' }).expect(401);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: d } })).estatus).toBeNull();
    // el asesor dueño sí revisa
    await request(server()).patch(rutaD(c, d)).set('Authorization', `Bearer ${tA}`).send({ estatus: 'si' }).expect(200);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: d } })).estatus).toBe('si');
    // no hay ruta de borrado
    await request(server()).delete(rutaD(c, d)).set('Authorization', `Bearer ${tA}`).expect(404);
    expect(await prisma.documentos_clientes.count({ where: { id: d } })).toBe(1);
  });
});
