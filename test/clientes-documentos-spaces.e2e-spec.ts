import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Gestión documental con DOCUMENT_STORAGE_PROVIDER=spaces: la aplicación completa (AppModule y PostgreSQL de pruebas) guardando
// los archivos en un almacenamiento compatible con S3 simulado en local (MinIO o LocalStack en Docker), no en disco. Solo corre
// si se define H3GA_S3_SIMULADO_ENDPOINT (p. ej. http://localhost:4566); sin ella se omite.
const ENDPOINT = process.env.H3GA_S3_SIMULADO_ENDPOINT;
const describeSimulado = ENDPOINT ? describe : describe.skip;
jest.setTimeout(120_000);

const prefix = `CLI-DSP-${randomUUID().slice(0, 10)}`;
const PDF = Buffer.from('%PDF-1.4\n% documento ficticio de prueba en Spaces simulado\n%%EOF\n');

describeSimulado('Gestión documental con almacenamiento Spaces (S3 simulado)', () => {
  const bucket = `h3ga-doc-${randomUUID().slice(0, 12)}`;
  const s3 = new S3Client({ endpoint: ENDPOINT, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'llave-ficticia', secretAccessKey: 'secreto-ficticio' } });
  const entornoOriginal = { ...process.env };
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let asesor: string;
  let clienteId: string;
  const roleIds: number[] = [];
  const documentoIds: string[] = [];

  beforeAll(async () => {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    Object.assign(process.env, {
      DOCUMENT_STORAGE_PROVIDER: 'spaces',
      SPACES_KEY: 'llave-ficticia',
      SPACES_SECRET: 'secreto-ficticio',
      SPACES_REGION: 'us-east-1',
      SPACES_ENDPOINT: ENDPOINT,
      SPACES_BUCKET: bucket,
      SPACES_FORCE_PATH_STYLE: 'true',
    });
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }
    let rol = await prisma.roles.findUnique({ where: { nombre: 'asesor' } });
    if (!rol) {
      rol = await prisma.roles.create({ data: { nombre: 'asesor', descripcion: `${prefix} test` } });
      roleIds.push(rol.id);
    }
    const u = await prisma.usuarios.create({ data: { rol_id: rol.id, nombre: 'Prueba', apellido_paterno: prefix, correo_electronico: `${prefix}@example.test`.toLowerCase(), activo: true } });
    asesor = u.id;
    token = await app.get(JwtService).signAsync({ sub: asesor });
    clienteId = (await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: prefix, asesor_id: asesor }, select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    try {
      process.env = entornoOriginal;
      if (prisma) {
        await prisma.documentos_clientes.deleteMany({ where: { cliente_id: clienteId } });
        await prisma.clientes.deleteMany({ where: { id: clienteId } });
        await prisma.usuarios.deleteMany({ where: { id: asesor } });
        await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
      }
      const listado = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
      for (const o of listado.Contents ?? []) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.Key }));
      await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('subir por gestión documental guarda el archivo en el bucket (con prefijo) y no en el disco local; descargar lo devuelve íntegro', async () => {
    const subido = await request(app.getHttpServer())
      .post(`/api/gestion/documental/clientes/${clienteId}/documentos`)
      .set('Authorization', `Bearer ${token}`)
      .field('tipo_documento_id', '1')
      .attach('archivo', PDF, { filename: 'Acta.pdf', contentType: 'application/pdf' })
      .expect(201);
    documentoIds.push(subido.body.id);
    expect(JSON.stringify(subido.body)).not.toContain('archivo_path');

    const fila = await prisma.documentos_clientes.findUniqueOrThrow({ where: { id: subido.body.id } });
    expect(fila.archivo_path).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    const objetos = (await s3.send(new ListObjectsV2Command({ Bucket: bucket }))).Contents ?? [];
    expect(objetos.map((o) => o.Key)).toContain(`gestion-documental/${fila.archivo_path}`);
    expect(existsSync(join(resolve(process.cwd(), process.env.LOCAL_STORAGE_PATH ?? './storage/evidencias'), 'gestion-documental', fila.archivo_path))).toBe(false);

    const descarga = await request(app.getHttpServer())
      .get(`/api/gestion/documental/documentos/${subido.body.id}/descargar`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect(descarga.headers['content-type']).toContain('application/pdf');
    expect((descarga.body as Buffer).equals(PDF)).toBe(true);
  });

  it('un documento cuyo archivo no está en el bucket responde 404 al descargar', async () => {
    const fila = await prisma.documentos_clientes.create({
      data: { cliente_id: clienteId, tipo_documento_id: 1, archivo_path: `${randomUUID()}.pdf`, nombre_archivo_original: 'falta.pdf', mime_type: 'application/pdf', subido_por: asesor },
    });
    documentoIds.push(fila.id);
    await request(app.getHttpServer()).get(`/api/gestion/documental/documentos/${fila.id}/descargar`).set('Authorization', `Bearer ${token}`).expect(404);
  });
});
