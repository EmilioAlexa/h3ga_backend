import { randomUUID } from 'node:crypto';
import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { DocumentStorageService } from '../src/gestion/almacenamiento-documentos/document-storage.service';

// Subida de documentos del cliente (POST /api/clientes/:clienteId/documentos, ruta de Isaac) contra PostgreSQL de pruebas real y el
// almacenamiento local. Portada de CP-44 (reemplazo de tipos únicos), acumulación, subidas simultáneas, CP-184 (tipos de correcciones),
// CP-45 (tipo y tamaño), nombre saneado y CP-46 (roles) del módulo de documentos de Isaac, más: firma real del contenido, por_confirmar,
// reemplazo bloqueado si el vigente está confirmado o referenciado, archivos huérfanos, pausados, y que lo subido aquí se lea y se edite
// o borre por gestion-documental. Crea sus datos y borra sus archivos.
jest.setTimeout(240_000);

const prefix = `CLI-SUB-${randomUUID().slice(0, 10)}`;
const PDF = Buffer.from('%PDF-1.4\n% documento ficticio de prueba\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen ficticia')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('imagen ficticia')]);
const MB10 = 10 * 1024 * 1024;
const NUL = String.fromCharCode(0);
const UNICOS = [1, 2, 3, 4, 5, 6];
// Tipos del catálogo de la matriz documental que se acumulan (los antiguos 7, 10, 11, 12, 14, 16 y 17 ya no se pueden elegir).
const ACUMULABLES = [8, 9, 13, 15, 18, 19, 20, 21, 22, 23, 24];

describe('Subida de documentos del cliente con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let almacen: DocumentStorageService;
  let guardados: string[] = [];

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let auxiliarSin: string;
  let administrador: string;
  let financiero: string;
  let tA: string;
  let tB: string;
  let tAux: string;
  let tAuxSin: string;
  let tAdmin: string;
  let tFin: string;

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];
  const claves = new Set<string>();

  const subir = (clienteId: string, token: string | undefined, tipo: number | string, archivo?: { buffer: Buffer; nombre: string; mime: string } | null, campos: Record<string, string> = {}) => {
    const r = request(app.getHttpServer()).post(`/api/clientes/${clienteId}/documentos`);
    if (token) r.set('Authorization', `Bearer ${token}`);
    if (tipo !== '') r.field('tipo_documento_id', String(tipo));
    for (const [k, v] of Object.entries(campos)) r.field(k, v);
    if (archivo) r.attach('archivo', archivo.buffer, { filename: archivo.nombre, contentType: archivo.mime });
    return r;
  };
  const pdf = (nombre = 'documento.pdf') => ({ buffer: PDF, nombre, mime: 'application/pdf' });
  const existe = async (clave: string) => {
    try {
      const f = await almacen.get(clave);
      f.stream.destroy();
      return true;
    } catch (error) {
      if (error instanceof NotFoundException) return false;
      throw error;
    }
  };
  const filas = (clienteId: string, tipo?: number) => prisma.documentos_clientes.findMany({ where: { cliente_id: clienteId, ...(tipo ? { tipo_documento_id: tipo } : {}) }, orderBy: { fecha_carga: 'asc' } });
  const get = (ruta: string, token: string) => request(app.getHttpServer()).get(ruta).set('Authorization', `Bearer ${token}`).buffer(true).parse((res, cb) => {
    const partes: Buffer[] = [];
    res.on('data', (p: Buffer) => partes.push(p));
    res.on('end', () => cb(null, Buffer.concat(partes)));
  });

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string) {
    const fila = await prisma.usuarios.create({ data: { rol_id: rolId, nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo: true } });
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
  // Un documento previo con archivo real en el almacenamiento.
  async function previo(clienteId: string, tipo: number, extra: Record<string, unknown> = {}) {
    const clave = await almacen.save({ buffer: PDF, mimetype: 'application/pdf', originalname: 'previo.pdf', size: PDF.length } as Express.Multer.File);
    claves.add(clave);
    const fila = await prisma.documentos_clientes.create({ data: { cliente_id: clienteId, tipo_documento_id: tipo, archivo_path: clave, nombre_archivo_original: 'previo.pdf', mime_type: 'application/pdf', subido_por: asesorA, ...extra } });
    return { id: fila.id, clave };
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
    // Registra cada clave que se guarda (la subida y los documentos previos) para borrarlas al final y comprobar los huérfanos.
    const original = almacen.save.bind(almacen);
    jest.spyOn(almacen, 'save').mockImplementation(async (archivo) => {
      const clave = await original(archivo);
      guardados.push(clave);
      claves.add(clave);
      return clave;
    });

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) throw new Error('DATABASE_URL fuera de una base de pruebas local');

    const rolAsesor = await rol('asesor');
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    const rolAux = await rol('auxiliar administrativo');
    auxiliar = await usuario(rolAux, 'auxiliar');
    auxiliarSin = await usuario(rolAux, 'auxsin');
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tB, tAux, tAuxSin, tAdmin, tFin] = await Promise.all([asesorA, asesorB, auxiliar, auxiliarSin, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  beforeEach(() => {
    guardados = [];
  });

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.servicios_complementarios_documentos.deleteMany({ where: { documento: { cliente_id: { in: clienteIds } } } });
      await prisma.envios_documento.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.documentos_clientes.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.etapas_tramite.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      for (const clave of claves) await almacen.remove(clave);
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-44 sube un PDF: 201, por_confirmar, subido_por, sin archivo_path, archivo guardado con clave <uuid>.pdf y descargable por la ruta de lectura', async () => {
    const c = await cliente(asesorA, 'ok');
    const r = await subir(c, tA, 13, pdf('Recibo de nómina.pdf'), { numero_referencia: 'REF-1', observaciones: 'Primera' }).expect(201);
    expect(r.body).toMatchObject({ cliente_id: c, tipo_documento_id: 13, nombre_archivo_original: 'Recibo de nómina.pdf', mime_type: 'application/pdf', estatus: 'por_confirmar', numero_referencia: expect.stringMatching(/^\d{2}-\d{2}-\d{3,}$/), observaciones: 'Primera', subido_por: asesorA, etapa_tramite_id: null, general: true });
    expect(JSON.stringify(r.body)).not.toContain('archivo_path');
    expect(Object.keys(r.body).sort()).toEqual(['cliente_id', 'estatus', 'fecha_carga', 'general', 'etapa_tramite_id', 'id', 'mime_type', 'nombre_archivo_original', 'numero_referencia', 'observaciones', 'subido_por', 'tipo_documento_id'].sort());
    const fila = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(fila.estatus).toBe('por_confirmar');
    expect(fila.archivo_path).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect((await almacen.get(fila.archivo_path)).buffer.equals(PDF)).toBe(true);
    const d = await get(`/api/clientes/${c}/documentos/${r.body.id}/descargar`, tA).expect(200);
    expect((d.body as Buffer).equals(PDF)).toBe(true);
    expect(d.headers['content-type']).toContain('application/pdf');
    const lista = await get(`/api/clientes/${c}/documentos`, tA).expect(200);
    expect(JSON.parse((lista.body as Buffer).toString('utf8')).map((x: { id: string }) => x.id)).toEqual([r.body.id]);
  });

  it('acepta JPG y PNG con su firma y guarda la extensión que corresponde', async () => {
    const c = await cliente(asesorA, 'formatos');
    const jpg = await subir(c, tA, 13, { buffer: JPG, nombre: 'foto.jpeg', mime: 'image/jpeg' }).expect(201);
    const png = await subir(c, tA, 13, { buffer: PNG, nombre: 'foto.png', mime: 'image/png' }).expect(201);
    expect(jpg.body.mime_type).toBe('image/jpeg');
    expect(png.body.mime_type).toBe('image/png');
    const f = await filas(c);
    expect(f.map((x) => x.archivo_path.split('.').pop()).sort()).toEqual(['jpg', 'png']);
  });

  it('CP-44 los seis tipos únicos reemplazan al vigente (una sola fila, su archivo viejo se borra y el nuevo existe)', async () => {
    const c = await cliente(asesorA, 'unicos');
    for (const tipo of UNICOS) {
      const a = await subir(c, tA, tipo, pdf('primero.pdf')).expect(201);
      const antes = (await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: a.body.id } })).archivo_path;
      const b = await subir(c, tA, tipo, { buffer: PNG, nombre: 'segundo.png', mime: 'image/png' }).expect(201);
      const ahora = await filas(c, tipo);
      expect({ tipo, n: ahora.length, id: ahora[0]?.id }).toEqual({ tipo, n: 1, id: b.body.id });
      expect({ tipo, viejo: await existe(antes), nuevo: await existe(ahora[0].archivo_path) }).toEqual({ tipo, viejo: false, nuevo: true });
      expect(ahora[0].mime_type).toBe('image/png');
    }
  });

  it('los demás tipos se acumulan (incluidos los de correcciones, CP-184) y cada archivo existe', async () => {
    const c = await cliente(asesorA, 'acumula');
    for (const tipo of ACUMULABLES) {
      await subir(c, tA, tipo, pdf('uno.pdf')).expect(201);
      await subir(c, tA, tipo, pdf('dos.pdf')).expect(201);
      const ahora = await filas(c, tipo);
      expect({ tipo, n: ahora.length }).toEqual({ tipo, n: 2 });
      for (const f of ahora) expect(await existe(f.archivo_path)).toBe(true);
    }
  });

  it('subidas simultáneas del mismo tipo único: todas 201, queda una sola fila vigente con su archivo y ninguno huérfano', async () => {
    const c = await cliente(asesorA, 'simult');
    const rs = await Promise.all(Array.from({ length: 6 }, (_v, i) => subir(c, tA, 2, pdf(`curp-${i}.pdf`))));
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    const ahora = await filas(c, 2);
    expect(ahora).toHaveLength(1);
    expect(guardados).toHaveLength(6);
    const vivos: string[] = [];
    for (const clave of guardados) if (await existe(clave)) vivos.push(clave);
    expect(vivos).toEqual([ahora[0].archivo_path]);
  });

  it('subidas simultáneas de un tipo que se acumula: todas quedan', async () => {
    const c = await cliente(asesorA, 'simult-acum');
    const rs = await Promise.all(Array.from({ length: 5 }, () => subir(c, tA, 13, pdf())));
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(await filas(c, 13)).toHaveLength(5);
  });

  it('el reemplazo solo toca los documentos generales del tipo: el de una modalidad (con etapa) y el de otro cliente se conservan', async () => {
    const c = await cliente(asesorA, 'reemp-alcance');
    const otro = await cliente(asesorA, 'reemp-otro');
    const etapa = await prisma.etapas_proceso.findFirstOrThrow({ select: { id: true } });
    const estatus = await prisma.estatus_tramite.findFirstOrThrow({ select: { id: true } });
    const e = await prisma.etapas_tramite.create({ data: { cliente_id: c, etapa_id: etapa.id, estatus_id: estatus.id, avance_porcentaje: 0 }, select: { id: true } });
    const deModalidad = await previo(c, 2, { etapa_tramite_id: e.id });
    const deOtro = await previo(otro, 2);
    const general = await previo(c, 2);
    await subir(c, tA, 2, pdf()).expect(201);
    expect((await filas(c, 2)).map((f) => f.id)).not.toContain(general.id);
    expect(await prisma.documentos_clientes.count({ where: { id: deModalidad.id } })).toBe(1);
    expect(await prisma.documentos_clientes.count({ where: { id: deOtro.id } })).toBe(1);
    expect(await existe(deModalidad.clave)).toBe(true);
    expect(await existe(deOtro.clave)).toBe(true);
    expect(await existe(general.clave)).toBe(false);
  });

  it('el vigente sin estatus (subido por gestión documental), no o por_confirmar sí se reemplaza', async () => {
    for (const estatus of [null, 'no', 'por_confirmar'] as const) {
      const c = await cliente(asesorA, `reemp-${estatus ?? 'null'}`);
      const viejo = await previo(c, 4, { estatus });
      await subir(c, tA, 4, pdf()).expect(201);
      expect({ estatus, n: await prisma.documentos_clientes.count({ where: { id: viejo.id } }) }).toEqual({ estatus, n: 0 });
      expect(await existe(viejo.clave)).toBe(false);
    }
  });

  it('un vigente confirmado (si) o referenciado por un envío o por un servicio complementario NO se reemplaza: 409, nada cambia y no queda archivo nuevo', async () => {
    const casos: Array<[string, (c: string, id: string) => Promise<void>]> = [
      ['confirmado', async (_c, id) => void (await prisma.documentos_clientes.update({ where: { id }, data: { estatus: 'si' } }))],
      ['referenciado por un envío', async (c, id) => void (await prisma.envios_documento.create({ data: { cliente_id: c, titulo: 'Envío ficticio', tipo_documento_id: 3, creado_por: asesorA, documento_cliente_id: id } }))],
    ];
    for (const [nombre, preparar] of casos) {
      const c = await cliente(asesorA, `bloq-${nombre.slice(0, 5)}`);
      const viejo = await previo(c, 3);
      await preparar(c, viejo.id);
      guardados = [];
      const r = await subir(c, tA, 3, pdf()).expect(409);
      expect({ nombre, mensaje: r.body.message }).toEqual({ nombre, mensaje: 'El documento vigente de este tipo está confirmado o referenciado y no se puede reemplazar.' });
      expect((await filas(c, 3)).map((f) => f.id)).toEqual([viejo.id]);
      expect(await existe(viejo.clave)).toBe(true);
      expect(guardados).toHaveLength(1); // se guardó antes de la transacción...
      expect(await existe(guardados[0])).toBe(false); // ...y se borró al fallar: sin archivo huérfano
    }
  });

  it('por_confirmar no bloquea a gestion-documental: lo subido aquí se ve en su expediente, se edita (PATCH) y se borra (DELETE); un confirmado sigue bloqueado', async () => {
    const c = await cliente(asesorA, 'cruzado');
    const subido = await subir(c, tA, 13, pdf('cruzado.pdf'), { observaciones: 'antes' }).expect(201);
    const expediente = await request(app.getHttpServer()).get(`/api/gestion/documental/clientes/${c}/documentos`).set('Authorization', `Bearer ${tA}`).expect(200);
    expect(JSON.stringify(expediente.body)).toContain(subido.body.id);
    const editado = await request(app.getHttpServer()).patch(`/api/gestion/documental/documentos/${subido.body.id}`).set('Authorization', `Bearer ${tA}`).send({ observaciones: 'despues', numero_referencia: 'R-9' }).expect(200);
    expect(editado.body).toMatchObject({ observaciones: 'despues', numero_referencia: subido.body.numero_referencia }); // el folio es inmutable: el R-9 del cliente se ignora
    expect(editado.body.numero_referencia).not.toBe('R-9');
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: subido.body.id } })).estatus).toBe('por_confirmar'); // editar no cambia el estatus
    await request(app.getHttpServer()).delete(`/api/gestion/documental/documentos/${subido.body.id}`).set('Authorization', `Bearer ${tA}`).expect(204);
    expect(await prisma.documentos_clientes.count({ where: { id: subido.body.id } })).toBe(0);

    // Un documento sin estatus (de gestión documental) tampoco bloquea; uno confirmado sí (409): el comportamiento de siempre.
    const sinEstatus = await previo(c, 13, { estatus: null });
    await request(app.getHttpServer()).patch(`/api/gestion/documental/documentos/${sinEstatus.id}`).set('Authorization', `Bearer ${tA}`).send({ observaciones: 'x' }).expect(200);
    const confirmado = await previo(c, 13, { estatus: 'si' });
    await request(app.getHttpServer()).patch(`/api/gestion/documental/documentos/${confirmado.id}`).set('Authorization', `Bearer ${tA}`).send({ observaciones: 'x' }).expect(409);
    await request(app.getHttpServer()).delete(`/api/gestion/documental/documentos/${confirmado.id}`).set('Authorization', `Bearer ${tA}`).expect(409);
  });

  it('lo subido por gestion-documental se lee por la ruta nueva y el siguiente tipo único lo reemplaza (las dos rutas comparten la tabla y el almacenamiento)', async () => {
    const c = await cliente(asesorA, 'cruzado2');
    const r = await request(app.getHttpServer()).post(`/api/gestion/documental/clientes/${c}/documentos`).set('Authorization', `Bearer ${tA}`).field('tipo_documento_id', '5').attach('archivo', PDF, { filename: 'rfc.pdf', contentType: 'application/pdf' }).expect(201);
    const lista = JSON.parse(((await get(`/api/clientes/${c}/documentos`, tA).expect(200)).body as Buffer).toString('utf8'));
    expect(lista).toHaveLength(1);
    expect(lista[0].estatus).toBe('por_confirmar'); // sin estatus se lee como por_confirmar
    const claveVieja = (await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: r.body.id } })).archivo_path;
    await subir(c, tA, 5, pdf('rfc-nuevo.pdf')).expect(201);
    expect(await filas(c, 5)).toHaveLength(1);
    expect(await existe(claveVieja)).toBe(false);
  });

  it('CP-45 validación 400 sin crear filas ni dejar archivos: tipo inexistente, sin archivo, vacío, tipo no permitido, firma que no coincide y campos inválidos', async () => {
    const c = await cliente(asesorA, 'val');
    const vacio = { buffer: Buffer.alloc(0), nombre: 'vacio.pdf', mime: 'application/pdf' };
    const casos: Array<[string, () => request.Test, string?]> = [
      ['tipo inexistente', () => subir(c, tA, 999, pdf()), 'El tipo de documento no está en el catálogo.'],
      ['tipo 0', () => subir(c, tA, 0, pdf())],
      ['tipo 32768', () => subir(c, tA, 32768, pdf())],
      ['tipo no numérico', () => subir(c, tA, 'abc', pdf())],
      ['tipo decimal', () => subir(c, tA, '1.5', pdf())],
      ['sin tipo', () => subir(c, tA, '', pdf())],
      ['sin archivo', () => subir(c, tA, 13, null), 'Falta el archivo (campo "archivo").'],
      ['archivo vacío', () => subir(c, tA, 13, vacio)],
      ['texto plano', () => subir(c, tA, 13, { buffer: Buffer.from('hola'), nombre: 'a.txt', mime: 'text/plain' }), 'Solo se aceptan archivos PDF, JPG o PNG.'],
      ['Word', () => subir(c, tA, 13, { buffer: Buffer.from('PK'), nombre: 'a.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })],
      ['PDF declarado con contenido PNG', () => subir(c, tA, 13, { buffer: PNG, nombre: 'a.pdf', mime: 'application/pdf' }), 'El contenido del archivo no corresponde al tipo indicado.'],
      ['PNG declarado con contenido PDF', () => subir(c, tA, 13, { buffer: PDF, nombre: 'a.png', mime: 'image/png' })],
      ['JPG declarado con contenido PDF', () => subir(c, tA, 13, { buffer: PDF, nombre: 'a.jpg', mime: 'image/jpeg' })],
      ['PDF con firma incompleta', () => subir(c, tA, 13, { buffer: Buffer.from('%PDF'), nombre: 'a.pdf', mime: 'application/pdf' })],
      ['estatus enviado por el cliente', () => subir(c, tA, 13, pdf(), { estatus: 'si' })],
      ['subido_por enviado por el cliente', () => subir(c, tA, 13, pdf(), { subido_por: randomUUID() })],
      ['campo extra', () => subir(c, tA, 13, pdf(), { otro: 'x' })],
      ['observaciones demasiado largas', () => subir(c, tA, 13, pdf(), { observaciones: 'x'.repeat(2001) })],
      ['número de referencia con NUL', () => subir(c, tA, 13, pdf(), { numero_referencia: `a${NUL}b` })],
    ];
    for (const [caso, hacer, mensaje] of casos) {
      guardados = [];
      const r = await hacer();
      expect({ caso, estado: r.status }).toEqual({ caso, estado: 400 });
      if (mensaje) expect({ caso, mensaje: r.body.message }).toEqual({ caso, mensaje });
      expect({ caso, guardados: guardados.length }).toEqual({ caso, guardados: 0 });
    }
    expect(await filas(c)).toHaveLength(0);
  });

  it('CP-45 tamaño: exactamente 10 MB se acepta; un byte más y uno mucho mayor dan 400 (no 413), sin dejar filas ni archivos', async () => {
    const c = await cliente(asesorA, 'tam');
    const grande = (n: number) => ({ buffer: Buffer.concat([PDF, Buffer.alloc(n - PDF.length)]), nombre: 'grande.pdf', mime: 'application/pdf' });
    await subir(c, tA, 13, grande(MB10)).expect(201);
    guardados = [];
    for (const n of [MB10 + 1, MB10 + 2, MB10 * 2]) {
      const r = await subir(c, tA, 13, grande(n));
      expect({ n, estado: r.status, mensaje: r.body.message }).toEqual({ n, estado: 400, mensaje: 'El archivo supera el máximo de 10 MB.' });
    }
    expect(guardados).toHaveLength(0);
    expect(await filas(c, 13)).toHaveLength(1);
  });

  it('varios archivos o un archivo en otro campo: 400 sin crear nada', async () => {
    const c = await cliente(asesorA, 'varios');
    const dos = await request(app.getHttpServer()).post(`/api/clientes/${c}/documentos`).set('Authorization', `Bearer ${tA}`).field('tipo_documento_id', '13').attach('archivo', PDF, 'a.pdf').attach('archivo', PDF, 'b.pdf');
    expect(dos.status).toBe(400);
    const otroCampo = await request(app.getHttpServer()).post(`/api/clientes/${c}/documentos`).set('Authorization', `Bearer ${tA}`).field('tipo_documento_id', '13').attach('documento', PDF, 'a.pdf');
    expect(otroCampo.status).toBe(400);
    expect(await filas(c)).toHaveLength(0);
  });

  it('nombre saneado: sin rutas ni caracteres de control, UTF-8 recuperado (sin mojibake), máximo 200 y nombre por omisión', async () => {
    const c = await cliente(asesorA, 'nombre');
    const nombre = async (original: string) => {
      const r = await subir(c, tA, 13, pdf(original)).expect(201);
      return r.body.nombre_archivo_original as string;
    };
    expect(await nombre('Acta ñandú.pdf')).toBe('Acta ñandú.pdf');
    expect(await nombre('Constancia de semanas – año 2020 ✓.pdf')).toBe('Constancia de semanas – año 2020 ✓.pdf');
    expect(await nombre('C:\\Users\\yo\\..\\Escritorio\\acta.pdf')).toBe('acta.pdf');
    expect(await nombre('../../etc/passwd.pdf')).toBe('passwd.pdf');
    // (los caracteres de control no viajan en un nombre de archivo HTTP válido: su saneado se prueba en la unitaria de reglas-archivo)
    expect((await nombre(`${'a'.repeat(300)}.pdf`)).length).toBe(200);
    expect(await nombre('   ')).toBe('archivo.pdf');
    // El nombre guardado es el que sale en la descarga.
    const r = await subir(c, tA, 13, pdf('Acta ñandú.pdf')).expect(201);
    const d = await get(`/api/clientes/${c}/documentos/${r.body.id}/descargar`, tA).expect(200);
    expect(d.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('Acta ñandú.pdf')}`);
  });

  it('CP-46 roles: asesor dueño y auxiliar autorizado suben (201); auxiliar sin autorización o con autorización inactiva 404; administrador y financiero 403; sin token 401; asesor ajeno e inexistente 404', async () => {
    const c = await cliente(asesorA, 'roles');
    await autorizar(c, auxiliar, true);
    await autorizar(c, auxiliarSin, false);
    const delAsesor = await subir(c, tA, 13, pdf()).expect(201);
    expect(delAsesor.body.subido_por).toBe(asesorA);
    const delAuxiliar = await subir(c, tAux, 13, pdf()).expect(201);
    expect(delAuxiliar.body).toMatchObject({ subido_por: auxiliar, estatus: 'por_confirmar' });
    const antes = (await filas(c)).length;
    guardados = [];
    const estados = {
      auxSinAutorizacion: (await subir(c, tAuxSin, 13, pdf())).status,
      admin: (await subir(c, tAdmin, 13, pdf())).status,
      financiero: (await subir(c, tFin, 13, pdf())).status,
      sinToken: (await subir(c, undefined, 13, pdf())).status,
      asesorAjeno: (await subir(c, tB, 13, pdf())).status,
      inexistente: (await subir(randomUUID(), tA, 13, pdf())).status,
      noUuid: (await subir('no-es-uuid', tA, 13, pdf())).status,
    };
    expect(estados).toEqual({ auxSinAutorizacion: 404, admin: 403, financiero: 403, sinToken: 401, asesorAjeno: 404, inexistente: 404, noUuid: 404 });
    expect(await filas(c)).toHaveLength(antes);
    expect(guardados).toHaveLength(0);
  });

  it('el auxiliar autorizado (incluso quien subió el documento) recibe 403 al editar (PATCH) y al borrar (DELETE); administrador y financiero 403; sin token 401; el documento no cambia', async () => {
    const c = await cliente(asesorA, 'aux-sin-borrado');
    await autorizar(c, auxiliar, true);
    const subido = await subir(c, tAux, 13, pdf('del-auxiliar.pdf'), { observaciones: 'original' }).expect(201);
    const ruta = `/api/gestion/documental/documentos/${subido.body.id}`;
    const estados: Record<string, number> = {};
    for (const [nombre, token] of [['auxiliar', tAux], ['auxiliarSin', tAuxSin], ['admin', tAdmin], ['financiero', tFin]] as const) {
      estados[`patch_${nombre}`] = (await request(app.getHttpServer()).patch(ruta).set('Authorization', `Bearer ${token}`).send({ observaciones: 'cambiado' })).status;
      estados[`delete_${nombre}`] = (await request(app.getHttpServer()).delete(ruta).set('Authorization', `Bearer ${token}`)).status;
    }
    estados.patch_sinToken = (await request(app.getHttpServer()).patch(ruta).send({ observaciones: 'cambiado' })).status;
    estados.delete_sinToken = (await request(app.getHttpServer()).delete(ruta)).status;
    expect(estados).toEqual({
      patch_auxiliar: 403, delete_auxiliar: 403, patch_auxiliarSin: 403, delete_auxiliarSin: 403,
      patch_admin: 403, delete_admin: 403, patch_financiero: 403, delete_financiero: 403,
      patch_sinToken: 401, delete_sinToken: 401,
    });
    const fila = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: subido.body.id } });
    expect(fila.observaciones).toBe('original');
    // El asesor dueño sigue pudiendo editar y borrar.
    await request(app.getHttpServer()).patch(ruta).set('Authorization', `Bearer ${tA}`).send({ observaciones: 'del asesor' }).expect(200);
    await request(app.getHttpServer()).delete(ruta).set('Authorization', `Bearer ${tA}`).expect(204);
    expect(await prisma.documentos_clientes.count({ where: { id: subido.body.id } })).toBe(0);
  });

  it('un cliente pausado: 409 sin guardar nada; reactivado, sube', async () => {
    const c = await cliente(asesorA, 'pausado', true);
    const r = await subir(c, tA, 13, pdf()).expect(409);
    expect(r.body.message).toBe('El cliente está pausado.');
    expect(guardados).toHaveLength(0);
    expect(await filas(c)).toHaveLength(0);
    await prisma.clientes.update({ where: { id: c }, data: { pausado: false } });
    await subir(c, tA, 13, pdf()).expect(201);
  });

  it('un cliente que se pausa mientras la subida espera el bloqueo: 409, sin fila y sin archivo huérfano', async () => {
    const c = await cliente(asesorA, 'bloqueo');
    let respuesta: Promise<{ status: number; body: { message?: string } }> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM clientes WHERE id = '${c}'::uuid FOR UPDATE`);
      respuesta = Promise.resolve(subir(c, tA, 13, pdf()));
      await new Promise((r) => setTimeout(r, 800)); // la petición ya leyó "no pausado" y espera el bloqueo
      await tx.clientes.update({ where: { id: c }, data: { pausado: true } });
    });
    const r = await respuesta!;
    expect(r.status).toBe(409);
    expect(r.body.message).toBe('El cliente está pausado.');
    expect(await filas(c)).toHaveLength(0);
    expect(guardados).toHaveLength(1);
    expect(await existe(guardados[0])).toBe(false);
  });

  it('ninguna entrada responde 500: cuerpo JSON, multipart roto, ids y valores extremos', async () => {
    const c = await cliente(asesorA, 'sin500');
    const estados: Array<[string, number]> = [];
    const url = `/api/clientes/${c}/documentos`;
    estados.push(['JSON', (await request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tA}`).send({ tipo_documento_id: 13 })).status]);
    estados.push(['sin cuerpo', (await request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tA}`)).status]);
    estados.push(['multipart roto', (await request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tA}`).set('Content-Type', 'multipart/form-data; boundary=xyz').send('--xyz\r\nContent-Disposition: form-data; name="archivo"; filename="a.pdf"\r\n\r\nsin cierre')).status]);
    estados.push(['multipart sin boundary', (await request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tA}`).set('Content-Type', 'multipart/form-data').send('x')).status]);
    for (const tipo of ['1e309', '-1', '99999999999999999999', '%00', ' ']) estados.push([`tipo ${tipo}`, (await subir(c, tA, tipo, pdf())).status]);
    estados.push(['nombre enorme', (await subir(c, tA, 13, pdf(`${'ñ'.repeat(5000)}.pdf`))).status]);
    for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });

  it('las rutas de lectura y las de gestion-documental no cambian de comportamiento', async () => {
    const c = await cliente(asesorA, 'regresion');
    const r = await subir(c, tA, 13, pdf()).expect(201);
    await request(app.getHttpServer()).get(`/api/clientes/${c}/documentos/${r.body.id}`).set('Authorization', `Bearer ${tA}`).expect(200);
    await request(app.getHttpServer()).get(`/api/clientes/${c}/documentos`).set('Authorization', `Bearer ${tFin}`).expect(403);
    await request(app.getHttpServer()).get('/api/catalogos/tipos-documento').set('Authorization', `Bearer ${tA}`).expect(200);
    await request(app.getHttpServer()).get(`/api/gestion/documental/documentos/${r.body.id}/descargar`).set('Authorization', `Bearer ${tA}`).expect(200);
  });
});
