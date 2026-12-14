import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { DocumentStorageService } from '../src/gestion/almacenamiento-documentos/document-storage.service';
import { REEMPLAZO_BLOQUEADO } from '../src/gestion/documentos-cliente/documentos-subir.service';
import { DOCUMENTO_CONFIRMADO_REVISION } from '../src/gestion/documentos-cliente/documentos-revisar.service';

// Pruebas funcionales de Gestión Documental contra PostgreSQL real y el almacenamiento local:
// envíos con y sin tarea, validación del asesor, incorporación al expediente reutilizando el archivo de la
// versión, historial de versiones, protección de duplicados de tipos únicos y la revisión parcial del
// documento que consume el frontend (PATCH /clientes/:clienteId/documentos/:documentoId).
//
// No se ejecuta por omisión: exige H3GA_GESTION_E2E=1 y una base local de pruebas. Crea sus propios
// usuarios, clientes, asignaciones, tareas, envíos y archivos, y los elimina al final.
const describeFuncional = process.env.H3GA_GESTION_E2E === '1' ? describe : describe.skip;

const prefix = `GEST-DOC-${randomUUID().slice(0, 10)}`;
const PDF_A = Buffer.from('%PDF-1.4\n% Estado de cuenta ficticio\n%%EOF\n');
const PDF_B = Buffer.from('%PDF-1.4\n% Identificación ficticia\n%%EOF\n');
const PDF_C = Buffer.from('%PDF-1.4\n% Copia actualizada ficticia\n%%EOF\n');
const PDF_D = Buffer.from('%PDF-1.4\n% Recibo de nómina ficticio\n%%EOF\n');
const TIPO_UNICO = 3; // INE
const TIPO_ACUMULABLE = 8; // Estado de Cuenta AFORE
const TIPO_CORRECCION = 9; // Historial Laboral / Reporte Detallado IMSS
const TIPO_RECIBO = 13; // Recibos de Nómina / Constancias Laborales

type Token = string;

describeFuncional('Gestión Documental funcional contra PostgreSQL real', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let almacen: DocumentStorageService;

  let asesorId: string;
  let auxiliarId: string;
  let administradorId: string;
  let asesor: Token;
  let auxiliar: Token;
  let administrador: Token;

  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const tareaIds: string[] = [];
  const envioIds: string[] = [];
  const evidencia: Record<string, unknown> = {};

  let cTarea: string;
  let cSinTarea: string;
  let cCorreccion: string;
  let cDuplicado: string;
  let cRevision: string;
  let cPausado: string;
  let cAjeno: string;

  const api = () => request(app.getHttpServer());
  const auth = (r: request.Test, token: Token) => r.set('Authorization', `Bearer ${token}`);
  const getJson = (token: Token, ruta: string) => auth(api().get(ruta), token).expect('Content-Type', /json/);
  const post = (token: Token, ruta: string, body: object) => auth(api().post(ruta), token).send(body);
  const patch = (token: Token, ruta: string, body: object) => auth(api().patch(ruta), token).send(body);
  const subir = (token: Token, clienteId: string, tipo: number, contenido: Buffer, nombre: string) =>
    auth(api().post(`/api/clientes/${clienteId}/documentos`), token)
      .field('tipo_documento_id', String(tipo))
      .attach('archivo', contenido, { filename: nombre, contentType: 'application/pdf' });
  const nuevaVersion = (token: Token, envioId: string, contenido: Buffer, nombre: string) =>
    auth(api().post(`/api/gestion/documental/envios/${envioId}/versiones`), token)
      .attach('archivo', contenido, { filename: nombre, contentType: 'application/pdf' });
  const revisarEnvio = (envioId: string, body: object) => patch(asesor, `/api/gestion/auxiliares/envios/${envioId}/revision`, body);
  const revisarDocumento = (token: Token, clienteId: string, documentoId: string, body: object) =>
    patch(token, `/api/clientes/${clienteId}/documentos/${documentoId}`, body);

  const existeClave = async (clave: string) => {
    try {
      const archivo = await almacen.get(clave);
      archivo.stream.destroy();
      return true;
    } catch (error) {
      if (error instanceof NotFoundException) return false;
      throw error;
    }
  };

  async function crearUsuario(rol: string, sufijo: string, nombre: string, apellido: string) {
    const filaRol = await prisma.roles.findUniqueOrThrow({ where: { nombre: rol } });
    const fila = await prisma.usuarios.create({
      data: {
        rol_id: filaRol.id,
        nombre,
        apellido_paterno: apellido,
        apellido_materno: 'Pruebas',
        correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(),
        activo: true,
      },
    });
    userIds.push(fila.id);
    return fila.id;
  }

  async function crearCliente(asesorIdLocal: string, sufijo: string, nombre: string, apellido: string, pausado = false) {
    const fila = await prisma.clientes.create({
      data: { nombre, apellido_paterno: apellido, apellido_materno: 'Funcional', asesor_id: asesorIdLocal, pausado },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }

  async function asignar(clienteId: string) {
    await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorId, activo: true } });
  }

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test') throw new Error('La prueba funcional exige NODE_ENV=test');
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.port !== '5433' || !/test|prueba/i.test(url.pathname)) {
      throw new Error('DATABASE_URL debe apuntar a una base local de pruebas en localhost:5433');
    }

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

    asesorId = await crearUsuario('asesor', 'asesor', 'Aurelio', 'Cárdenas');
    auxiliarId = await crearUsuario('auxiliar administrativo', 'auxiliar', 'Mariana', 'Robles');
    administradorId = await crearUsuario('administrador', 'admin', 'Héctor', 'Salinas');
    [asesor, auxiliar, administrador] = await Promise.all([asesorId, auxiliarId, administradorId].map((id) => jwt.signAsync({ sub: id })));

    cTarea = await crearCliente(asesorId, 'tarea', 'Josefina', 'Herrera');
    cSinTarea = await crearCliente(asesorId, 'sintarea', 'Ricardo', 'Molina');
    cCorreccion = await crearCliente(asesorId, 'correccion', 'Adela', 'Fuentes');
    cDuplicado = await crearCliente(asesorId, 'duplicado', 'Ernesto', 'Vargas');
    cRevision = await crearCliente(asesorId, 'revision', 'Lucía', 'Montenegro');
    cPausado = await crearCliente(asesorId, 'pausado', 'Gabriel', 'Ordóñez');
    cAjeno = await crearCliente(asesorId, 'ajeno', 'Renata', 'Cisneros');
    for (const clienteId of [cTarea, cSinTarea, cCorreccion, cDuplicado, cRevision, cPausado, cAjeno]) await asignar(clienteId);
  }, 120_000);

  afterAll(async () => {
    try {
      if (!prisma || clienteIds.length === 0) return;
      await prisma.servicios_complementarios_documentos.deleteMany({ where: { documento: { cliente_id: { in: clienteIds } } } });
      await prisma.versiones_documento.deleteMany({ where: { envios_documento: { cliente_id: { in: clienteIds } } } });
      await prisma.envios_documento.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.tareas_auxiliar.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.documentos_clientes.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { cliente_id: { in: clienteIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await app?.close();
      await rm(process.env.LOCAL_STORAGE_PATH ?? '', { recursive: true, force: true }).catch(() => undefined);
    }
  }, 120_000);

  it('valida un envío con tarea, incorpora la versión al expediente con estatus "si" y cierra la tarea sin duplicar', async () => {
    const tarea = await post(asesor, '/api/gestion/auxiliares/tareas', {
      cliente_id: cTarea,
      auxiliar_id: auxiliarId,
      titulo: 'Integración del expediente para solicitud de pensión',
      instrucciones: 'Reúne el estado de cuenta AFORE actualizado y verifica que corresponda al periodo solicitado.',
    }).expect(201);
    tareaIds.push(tarea.body.id);

    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      tarea_id: tarea.body.id,
      titulo: 'Estado de cuenta AFORE del periodo vigente',
      tipo_documento_id: TIPO_ACUMULABLE,
    }).expect(201);
    envioIds.push(envio.body.id);
    expect(envio.body).toMatchObject({ cliente_id: cTarea, tarea_id: tarea.body.id, tipo_documento_id: TIPO_ACUMULABLE });

    const version = await nuevaVersion(auxiliar, envio.body.id, PDF_A, 'estado-cuenta-afore.pdf').expect(201);
    expect(version.body).toMatchObject({ envio_id: envio.body.id, numero_version: 1, mime_type: 'application/pdf' });

    const tareaEnRevision = await prisma.tareas_auxiliar.findUniqueOrThrow({ where: { id: tarea.body.id } });
    expect(tareaEnRevision.estatus).toBe('en_revision');

    const bandejaAntes = await getJson(asesor, `/api/gestion/auxiliares/tareas/${tarea.body.id}/envios`).expect(200);
    expect(bandejaAntes.body.map((e: { id: string }) => e.id)).toContain(envio.body.id);

    const revision = await revisarEnvio(envio.body.id, {
      resultado: 'validado',
      comentario: 'El estado de cuenta corresponde al periodo solicitado y es legible.',
    }).expect(200);
    expect(revision.body).toMatchObject({ id: tarea.body.id, estatus: 'validada', validado_por: asesorId });

    const guardado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id }, include: { versiones_documento: true } });
    expect(guardado.estatus_id).toBe(3);
    expect(guardado.cerrado_en).not.toBeNull();
    expect(guardado.documento_cliente_id).toBeTruthy();
    expect(guardado.versiones_documento[0]).toMatchObject({ numero_version: 1, resultado: 'validado', revisor_id: asesorId, comentario: 'El estado de cuenta corresponde al periodo solicitado y es legible.' });

    const documento = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: guardado.documento_cliente_id! } });
    expect(documento).toMatchObject({ cliente_id: cTarea, tipo_documento_id: TIPO_ACUMULABLE, estatus: 'si', archivo_path: version.body.archivo_path, subido_por: auxiliarId });
    expect(await existeClave(documento.archivo_path)).toBe(true);
    expect((await almacen.get(documento.archivo_path)).buffer.equals(PDF_A)).toBe(true);

    const tareaValidada = await prisma.tareas_auxiliar.findUniqueOrThrow({ where: { id: tarea.body.id } });
    expect(tareaValidada).toMatchObject({ estatus: 'validada', validado_por: asesorId });
    expect(tareaValidada.validado_en).not.toBeNull();
    expect(tareaValidada.completado_en).not.toBeNull();

    const expediente = await getJson(asesor, `/api/gestion/documental/clientes/${cTarea}/expediente`).expect(200);
    expect(expediente.body.documentos_clientes.find((d: { id: string }) => d.id === documento.id)).toMatchObject({ estatus: 'si' });

    const documentosFrontend = await getJson(auxiliar, `/api/clientes/${cTarea}/documentos`).expect(200);
    expect(documentosFrontend.body.find((d: { id: string }) => d.id === documento.id)).toMatchObject({ estatus: 'si', general: true });

    const enviosCliente = await getJson(asesor, `/api/gestion/documental/clientes/${cTarea}/envios`).expect(200);
    const envioListado = enviosCliente.body.find((e: { id: string }) => e.id === envio.body.id);
    expect(envioListado.estatus_envio_documento).toMatchObject({ nombre: 'Validado', es_final: true });
    expect(envioListado.versiones_documento[0]).toMatchObject({ numero_version: 1, resultado: 'validado' });

    const bandejaDespues = await getJson(asesor, `/api/gestion/auxiliares/tareas/${tarea.body.id}/envios`).expect(200);
    expect(bandejaDespues.body).toHaveLength(0);

    // Idempotencia: otra validación no crea un segundo documento y no permite degradar el envío.
    const repetida = await revisarEnvio(envio.body.id, { resultado: 'validado' }).expect(200);
    expect(repetida.body).toMatchObject({ id: tarea.body.id, estatus: 'validada' });
    expect(await prisma.documentos_clientes.count({ where: { cliente_id: cTarea, tipo_documento_id: TIPO_ACUMULABLE } })).toBe(1);
    await revisarEnvio(envio.body.id, { resultado: 'no_validado', comentario: 'Intento posterior' }).expect(409);

    evidencia.envioConTarea = {
      clienteId: cTarea,
      tareaId: tarea.body.id,
      envioId: envio.body.id,
      versionId: version.body.id,
      archivoPath: version.body.archivo_path,
      documentoClienteId: documento.id,
      documentoEstatus: documento.estatus,
      tareaEstatus: tareaValidada.estatus,
      bandejaRevisor: bandejaDespues.body.length,
      documentosDelTipo: 1,
    };
  }, 60_000);

  it('valida un envío sin tarea sin crear ni tocar tareas, y lo deja consultable en el expediente', async () => {
    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      cliente_id: cSinTarea,
      titulo: 'Estado de cuenta AFORE para revisión del asesor',
      tipo_documento_id: TIPO_ACUMULABLE,
    }).expect(201);
    envioIds.push(envio.body.id);
    expect(envio.body).toMatchObject({ cliente_id: cSinTarea, tarea_id: null });

    const version = await nuevaVersion(auxiliar, envio.body.id, PDF_A, 'estado-cuenta-sin-tarea.pdf').expect(201);
    const revision = await revisarEnvio(envio.body.id, {
      resultado: 'validado',
      comentario: 'Documento completo; se incorpora al expediente sin tarea asociada.',
    }).expect(200);
    expect(revision.body.id).toBe(envio.body.id);

    const guardado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id } });
    expect(guardado).toMatchObject({ tarea_id: null, estatus_id: 3, cliente_id: cSinTarea });
    expect(guardado.documento_cliente_id).toBeTruthy();
    expect(await prisma.tareas_auxiliar.count({ where: { cliente_id: cSinTarea } })).toBe(0);

    const documento = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: guardado.documento_cliente_id! } });
    expect(documento).toMatchObject({ cliente_id: cSinTarea, tipo_documento_id: TIPO_ACUMULABLE, estatus: 'si', archivo_path: version.body.archivo_path });

    const documentos = await getJson(auxiliar, `/api/clientes/${cSinTarea}/documentos`).expect(200);
    expect(documentos.body.find((d: { id: string }) => d.id === documento.id)).toMatchObject({ estatus: 'si' });
    const envios = await getJson(auxiliar, `/api/gestion/documental/clientes/${cSinTarea}/envios`).expect(200);
    expect(envios.body.find((e: { id: string }) => e.id === envio.body.id)).toMatchObject({ tarea_id: null, estatus_envio_documento: { nombre: 'Validado' } });

    evidencia.envioSinTarea = {
      clienteId: cSinTarea,
      envioId: envio.body.id,
      versionId: version.body.id,
      archivoPath: version.body.archivo_path,
      documentoClienteId: documento.id,
      documentoEstatus: documento.estatus,
      tareasDelCliente: 0,
      envioTareaId: guardado.tarea_id,
    };
  }, 60_000);

  it('registra una corrección, conserva el historial y solo incorpora la versión finalmente validada', async () => {
    const tarea = await post(asesor, '/api/gestion/auxiliares/tareas', {
      cliente_id: cCorreccion,
      auxiliar_id: auxiliarId,
      titulo: 'Corrección del historial laboral para aclaración de semanas',
      instrucciones: 'Verifica que el reporte incluya los periodos con diferencias ante el IMSS.',
    }).expect(201);
    tareaIds.push(tarea.body.id);

    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      tarea_id: tarea.body.id,
      titulo: 'Historial laboral para aclaración de semanas',
      tipo_documento_id: TIPO_CORRECCION,
    }).expect(201);
    envioIds.push(envio.body.id);

    const v1 = await nuevaVersion(auxiliar, envio.body.id, PDF_A, 'historial-laboral-v1.pdf').expect(201);
    const rechazo = await revisarEnvio(envio.body.id, {
      resultado: 'no_validado',
      comentario: 'El reporte no incluye el periodo de 2019 a 2021; solicita una versión completa.',
    }).expect(200);
    expect(rechazo.body).toMatchObject({ id: tarea.body.id, estatus: 'correcciones' });

    expect(await prisma.documentos_clientes.count({ where: { cliente_id: cCorreccion } })).toBe(0);
    const envioRechazado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id }, include: { versiones_documento: true } });
    expect(envioRechazado).toMatchObject({ estatus_id: 2, documento_cliente_id: null });
    expect(envioRechazado.versiones_documento[0]).toMatchObject({ id: v1.body.id, resultado: 'no_validado', revisor_id: asesorId });

    const expedienteRechazado = await getJson(asesor, `/api/gestion/documental/clientes/${cCorreccion}/expediente`).expect(200);
    expect(expedienteRechazado.body.documentos_clientes).toHaveLength(0);

    const v2 = await nuevaVersion(auxiliar, envio.body.id, PDF_B, 'historial-laboral-v2.pdf').expect(201);
    expect(v2.body.numero_version).toBe(2);

    const aprobacion = await revisarEnvio(envio.body.id, {
      resultado: 'validado',
      comentario: 'La segunda versión contiene los periodos faltantes y queda incorporada.',
    }).expect(200);
    expect(aprobacion.body).toMatchObject({ id: tarea.body.id, estatus: 'validada' });

    const historial = await getJson(asesor, `/api/gestion/documental/envios/${envio.body.id}/versiones`).expect(200);
    expect(historial.body.map((v: { numero_version: number; resultado: string }) => ({ numero_version: v.numero_version, resultado: v.resultado }))).toEqual([
      { numero_version: 2, resultado: 'validado' },
      { numero_version: 1, resultado: 'no_validado' },
    ]);

    const validado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id } });
    const documentos = await prisma.documentos_clientes.findMany({ where: { cliente_id: cCorreccion } });
    expect(documentos).toHaveLength(1);
    expect(documentos[0]).toMatchObject({ estatus: 'si', archivo_path: v2.body.archivo_path });
    expect(validado.documento_cliente_id).toBe(documentos[0].id);

    await nuevaVersion(auxiliar, envio.body.id, PDF_C, 'historial-laboral-v3.pdf').expect(409);
    const bandeja = await getJson(asesor, `/api/gestion/auxiliares/tareas/${tarea.body.id}/envios`).expect(200);
    expect(bandeja.body).toHaveLength(0);

    evidencia.correccion = {
      clienteId: cCorreccion,
      tareaId: tarea.body.id,
      envioId: envio.body.id,
      versiones: [
        { id: v1.body.id, numero: v1.body.numero_version, archivoPath: v1.body.archivo_path, resultado: 'no_validado' },
        { id: v2.body.id, numero: v2.body.numero_version, archivoPath: v2.body.archivo_path, resultado: 'validado' },
      ],
      documentoClienteId: documentos[0].id,
      documentoEstatus: documentos[0].estatus,
      documentosDelCliente: documentos.length,
    };
  }, 60_000);

  it('reemplaza el borrador del mismo tipo único y bloquea un segundo documento válido del mismo tipo', async () => {
    const pendiente = await subir(asesor, cDuplicado, TIPO_UNICO, PDF_A, 'ine-anterior.pdf').expect(201);
    const anterior = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: pendiente.body.id } });
    expect(anterior).toMatchObject({ cliente_id: cDuplicado, tipo_documento_id: TIPO_UNICO, estatus: 'por_confirmar' });
    expect(await existeClave(anterior.archivo_path)).toBe(true);

    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      cliente_id: cDuplicado,
      titulo: 'Identificación oficial vigente',
      tipo_documento_id: TIPO_UNICO,
    }).expect(201);
    envioIds.push(envio.body.id);
    const version = await nuevaVersion(auxiliar, envio.body.id, PDF_B, 'ine-vigente.pdf').expect(201);
    await revisarEnvio(envio.body.id, {
      resultado: 'validado',
      comentario: 'Identificación vigente y coincidente con los datos del cliente.',
    }).expect(200);

    const vigentes = await prisma.documentos_clientes.findMany({ where: { cliente_id: cDuplicado, tipo_documento_id: TIPO_UNICO } });
    expect(vigentes).toHaveLength(1);
    expect(vigentes[0]).toMatchObject({ estatus: 'si', archivo_path: version.body.archivo_path });
    expect(vigentes[0].id).not.toBe(pendiente.body.id);
    expect(await existeClave(anterior.archivo_path)).toBe(false);
    expect(await existeClave(vigentes[0].archivo_path)).toBe(true);

    // El documento ya aprobado no se degrada desde la ruta de revisión.
    await revisarDocumento(asesor, cDuplicado, vigentes[0].id, { estatus: 'no', observaciones: 'Intento de corrección posterior' }).expect(409);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: vigentes[0].id } })).estatus).toBe('si');

    // Un segundo tipo único ya confirmado no se sobrescribe: 409 y el envío queda pendiente.
    const segundo = await post(auxiliar, '/api/gestion/documental/envios', {
      cliente_id: cDuplicado,
      titulo: 'Segunda identificación oficial',
      tipo_documento_id: TIPO_UNICO,
    }).expect(201);
    envioIds.push(segundo.body.id);
    await nuevaVersion(auxiliar, segundo.body.id, PDF_C, 'ine-duplicada.pdf').expect(201);
    const conflicto = await revisarEnvio(segundo.body.id, {
      resultado: 'validado',
      comentario: 'Intento de validar una segunda identificación del mismo tipo.',
    }).expect(409);
    expect(conflicto.body.message).toBe(REEMPLAZO_BLOQUEADO);

    expect(await prisma.documentos_clientes.count({ where: { cliente_id: cDuplicado, tipo_documento_id: TIPO_UNICO } })).toBe(1);
    const segundoGuardado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: segundo.body.id }, include: { versiones_documento: true } });
    expect(segundoGuardado).toMatchObject({ estatus_id: 1, documento_cliente_id: null });
    expect(segundoGuardado.versiones_documento[0].resultado).toBeNull();

    evidencia.duplicados = {
      clienteId: cDuplicado,
      tipoDocumentoId: TIPO_UNICO,
      borradorReemplazadoId: pendiente.body.id,
      borradorArchivoEliminado: !(await existeClave(anterior.archivo_path)),
      documentoVigenteId: vigentes[0].id,
      documentoVigenteEstatus: vigentes[0].estatus,
      documentoVigenteArchivoPath: vigentes[0].archivo_path,
      segundoEnvioId: segundo.body.id,
      segundoEnvioEstatusId: segundoGuardado.estatus_id,
      segundoEnvioRechazadoCon: conflicto.body.message,
      documentosDelTipo: 1,
    };
  }, 60_000);

  it('revisa el documento con la ruta del frontend: estatus, observaciones y número de referencia, con permisos y bloqueos', async () => {
    const subido = await subir(asesor, cRevision, TIPO_RECIBO, PDF_D, 'recibo-nomina.pdf').expect(201);
    const documentoId = subido.body.id;

    const conObservacion = await revisarDocumento(asesor, cRevision, documentoId, {
      estatus: 'no',
      observaciones: '  La imagen está borrosa; se requiere una copia legible del recibo.  ',
    }).expect(200);
    expect(conObservacion.body).toMatchObject({
      id: documentoId,
      cliente_id: cRevision,
      tipo_documento_id: TIPO_RECIBO,
      estatus: 'no',
      observaciones: 'La imagen está borrosa; se requiere una copia legible del recibo.',
      general: true,
    });
    expect(conObservacion.body).not.toHaveProperty('archivo_path');

    const aprobado = await revisarDocumento(auxiliar, cRevision, documentoId, {
      estatus: 'si',
      numero_referencia: 'ACUSE-2026-014',
    }).expect(200);
    expect(aprobado.body).toMatchObject({
      estatus: 'si',
      numero_referencia: 'ACUSE-2026-014',
      observaciones: 'La imagen está borrosa; se requiere una copia legible del recibo.',
    });
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: documentoId } })).estatus).toBe('si');

    const descarga = await auth(api().get(`/api/clientes/${cRevision}/documentos/${documentoId}/descargar`), asesor)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (parte: Buffer) => partes.push(parte));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect((descarga.body as Buffer).equals(PDF_D)).toBe(true);

    const degradacion = await revisarDocumento(asesor, cRevision, documentoId, { estatus: 'por_confirmar' }).expect(409);
    expect(degradacion.body.message).toBe(DOCUMENTO_CONFIRMADO_REVISION);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: documentoId } })).estatus).toBe('si');

    const sinObservacion = await subir(asesor, cRevision, TIPO_RECIBO, PDF_D, 'recibo-sin-observacion.pdf').expect(201);
    await revisarDocumento(asesor, cRevision, sinObservacion.body.id, { estatus: 'no' }).expect(400);
    await revisarDocumento(asesor, cRevision, sinObservacion.body.id, {}).expect(400);
    await revisarDocumento(asesor, cRevision, sinObservacion.body.id, { estatus: null }).expect(400);
    await revisarDocumento(administrador, cRevision, sinObservacion.body.id, { estatus: 'si' }).expect(403);

    // Aislamiento horizontal: el documento de otro cliente no se modifica.
    const ajeno = await subir(asesor, cAjeno, TIPO_RECIBO, PDF_D, 'recibo-ajeno.pdf').expect(201);
    await revisarDocumento(asesor, cRevision, ajeno.body.id, { estatus: 'si' }).expect(404);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: ajeno.body.id } })).estatus).toBe('por_confirmar');

    // Cliente pausado: la revisión se bloquea antes de tocar el documento.
    const pausado = await subir(asesor, cPausado, TIPO_RECIBO, PDF_D, 'recibo-pausado.pdf').expect(201);
    await prisma.clientes.update({ where: { id: cPausado }, data: { pausado: true } });
    const bloqueado = await revisarDocumento(asesor, cPausado, pausado.body.id, { estatus: 'si' }).expect(409);
    expect(bloqueado.body.message).toMatch(/pausado/i);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: pausado.body.id } })).estatus).toBe('por_confirmar');

    // La observación obligatoria también puede provenir de una observación ya guardada.
    const tercero = await subir(asesor, cRevision, TIPO_RECIBO, PDF_D, 'recibo-observado.pdf').expect(201);
    await revisarDocumento(asesor, cRevision, tercero.body.id, { observaciones: 'Falta el sello de la empresa.' }).expect(200);
    await revisarDocumento(asesor, cRevision, tercero.body.id, { estatus: 'no' }).expect(200);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: tercero.body.id } })).estatus).toBe('no');

    evidencia.revisionDocumento = {
      clienteId: cRevision,
      documentoId,
      estatusFinal: 'si',
      numeroReferencia: 'ACUSE-2026-014',
      observacionConservada: 'La imagen está borrosa; se requiere una copia legible del recibo.',
      descargaBytes: (descarga.body as Buffer).length,
      rechazoDegradarValidado: 409,
      rechazoRolAdministrador: 403,
      aislamientoCliente: 404,
      clientePausado: 409,
      documentoObservadoId: tercero.body.id,
    };
  }, 60_000);

  it('mantiene el estatus "si" y el vínculo del envío al consultar el expediente después de la validación', async () => {
    const envio = await prisma.envios_documento.findFirstOrThrow({ where: { cliente_id: cTarea, tipo_documento_id: TIPO_ACUMULABLE, documento_cliente_id: { not: null } } });
    const documento = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: envio.documento_cliente_id! } });
    expect(documento.estatus).toBe('si');

    const expediente = await getJson(asesor, `/api/gestion/documental/clientes/${cTarea}/expediente`).expect(200);
    const listado = expediente.body.documentos_clientes.find((d: { id: string }) => d.id === documento.id);
    expect(listado.estatus).toBe('si');

    // El intento de la ruta de metadatos de gestión documental tampoco degrada un documento confirmado.
    await patch(asesor, `/api/gestion/documental/documentos/${documento.id}`, { observaciones: 'Intento de edición posterior' }).expect(409);
    expect((await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: documento.id } })).estatus).toBe('si');
  });

  it('cancela después de observaciones y una corrección, conservando tarea, versiones y archivos', async () => {
    const clienteId = await crearCliente(asesorId, 'cancelacion', 'Elena', 'Mora');
    await asignar(clienteId);
    const tarea = await post(asesor, '/api/gestion/auxiliares/tareas', {
      cliente_id: clienteId, auxiliar_id: auxiliarId,
      titulo: 'Revisar constancia corregida', instrucciones: 'Comprueba la constancia antes de incorporarla.',
    }).expect(201);
    tareaIds.push(tarea.body.id);
    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      tarea_id: tarea.body.id, titulo: 'Constancia corregida', tipo_documento_id: TIPO_ACUMULABLE,
    }).expect(201);
    envioIds.push(envio.body.id);
    const original = await nuevaVersion(auxiliar, envio.body.id, PDF_A, 'constancia-original.pdf').expect(201);
    await patch(asesor, `/api/gestion/auxiliares/envios/${envio.body.id}/observaciones`, {
      comentario: 'Falta la firma en la primera versión',
    }).expect(200);
    const corregida = await nuevaVersion(auxiliar, envio.body.id, PDF_B, 'constancia-corregida.pdf').expect(201);
    const tareaAntes = await prisma.tareas_auxiliar.findUniqueOrThrow({ where: { id: tarea.body.id } });
    const versionesAntes = await prisma.versiones_documento.findMany({ where: { envio_id: envio.body.id }, orderBy: { numero_version: 'asc' } });

    const cancelacion = await revisarEnvio(envio.body.id, { resultado: 'cancelado' }).expect(200);
    expect(cancelacion.body).toMatchObject({ id: envio.body.id, estatus: 'Cancelado' });
    const guardado = await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id }, include: { estatus_envio_documento: true } });
    expect(guardado.estatus_envio_documento.nombre).toBe('Cancelado');
    expect(guardado.cerrado_en).not.toBeNull();
    expect(guardado.documento_cliente_id).toBeNull();
    expect(await prisma.tareas_auxiliar.findUniqueOrThrow({ where: { id: tarea.body.id } })).toEqual(tareaAntes);
    expect(await prisma.versiones_documento.findMany({ where: { envio_id: envio.body.id }, orderBy: { numero_version: 'asc' } })).toEqual(versionesAntes);
    expect(versionesAntes.map((v) => v.id)).toEqual([original.body.id, corregida.body.id]);
    expect(versionesAntes[0].comentario).toBe('Falta la firma en la primera versión');
    expect(await existeClave(original.body.archivo_path)).toBe(true);
    expect(await existeClave(corregida.body.archivo_path)).toBe(true);
    const historial = await getJson(auxiliar, `/api/gestion/documental/envios/${envio.body.id}/versiones`).expect(200);
    expect(historial.body).toHaveLength(2);
    await auth(api().get(`/api/gestion/documental/versiones/${original.body.id}/descargar`), auxiliar).expect(200);
    await auth(api().get(`/api/gestion/documental/versiones/${corregida.body.id}/descargar`), auxiliar).expect(200);
    await revisarEnvio(envio.body.id, { resultado: 'cancelado' }).expect(409);
    await nuevaVersion(auxiliar, envio.body.id, PDF_C, 'intento-tercera-version.pdf').expect(409);
    await patch(auxiliar, `/api/gestion/documental/envios/${envio.body.id}`, { titulo: 'Intento de edición' }).expect(409);
  }, 60_000);

  it('mantiene la compatibilidad del contrato de revisión con los errores esperados', async () => {
    // Sin JWT: 401.
    await api().patch(`/api/clientes/${cRevision}/documentos/${randomUUID()}`).send({ estatus: 'si' }).expect(401);
    // UUID inválido: 400 antes de llegar al servicio.
    await revisarDocumento(asesor, cRevision, 'no-es-un-uuid', { estatus: 'si' }).expect(400);
    // Envío inexistente: 404.
    await revisarEnvio(randomUUID(), { resultado: 'validado' }).expect(404);
    // Rechazar una versión sin comentario: 400.
    const envio = await post(auxiliar, '/api/gestion/documental/envios', {
      cliente_id: cAjeno,
      titulo: 'Documento para verificar el contrato de revisión',
      tipo_documento_id: TIPO_ACUMULABLE,
    }).expect(201);
    envioIds.push(envio.body.id);
    await nuevaVersion(auxiliar, envio.body.id, PDF_A, 'contrato-revision.pdf').expect(201);
    await revisarEnvio(envio.body.id, { resultado: 'no_validado' }).expect(400);
    expect(await prisma.documentos_clientes.count({ where: { cliente_id: cAjeno, tipo_documento_id: TIPO_ACUMULABLE } })).toBe(0);
    expect((await prisma.envios_documento.findUniqueOrThrow({ where: { id: envio.body.id } })).documento_cliente_id).toBeNull();
    expect(DOCUMENTO_CONFIRMADO_REVISION.length).toBeGreaterThan(0);
    expect(tareaIds.length).toBeGreaterThan(0);

    // Deja a la vista el identificador y el estatus final de cada registro creado por la prueba.
    console.log(`EVIDENCIA GESTION DOCUMENTAL ${JSON.stringify({ usuarios: { asesorId, auxiliarId, administradorId }, clientes: clienteIds, tareas: tareaIds, envios: envioIds, ...evidencia }, null, 2)}`);
  });
});
