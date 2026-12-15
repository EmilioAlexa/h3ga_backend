import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DocumentStorageService } from '../document-storage.service';
import { AlmacenDocumentos, ArchivoNoEncontradoError } from './almacen-documentos';
import { crearAlmacen } from './crear-almacen';

// Prueba el adaptador de Spaces con el cliente S3 REAL contra un almacenamiento compatible con S3 simulado en local (por
// ejemplo MinIO o LocalStack en Docker). Solo corre si se define H3GA_S3_SIMULADO_ENDPOINT (p. ej. http://localhost:4566); sin
// ella se omite. Crea su propio bucket y lo borra.
//   docker run -d -p 4566:4566 -e SERVICES=s3 localstack/localstack:3.8
//   H3GA_S3_SIMULADO_ENDPOINT=http://localhost:4566 pnpm test src/gestion/almacenamiento-documentos/storage/almacen-spaces.simulado
const ENDPOINT = process.env.H3GA_S3_SIMULADO_ENDPOINT;
const describeSimulado = ENDPOINT ? describe : describe.skip;
jest.setTimeout(60_000);

describeSimulado('AlmacenSpaces contra un S3 simulado (cliente S3 real)', () => {
  const bucket = `h3ga-doc-${randomUUID().slice(0, 12)}`;
  const env = {
    DOCUMENT_STORAGE_PROVIDER: 'spaces',
    SPACES_KEY: 'llave-ficticia',
    SPACES_SECRET: 'secreto-ficticio',
    SPACES_REGION: 'us-east-1',
    SPACES_ENDPOINT: ENDPOINT ?? '',
    SPACES_BUCKET: bucket,
    SPACES_FORCE_PATH_STYLE: 'true',
  };
  // Se crean en beforeAll: el cuerpo del describe se ejecuta aunque la suite se omita (sin ENDPOINT las variables no son válidas).
  let s3: S3Client;
  let almacen: AlmacenDocumentos;
  const claves: string[] = [];

  beforeAll(async () => {
    s3 = new S3Client({ endpoint: ENDPOINT, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'llave-ficticia', secretAccessKey: 'secreto-ficticio' } });
    almacen = crearAlmacen(env, '/no-se-usa');
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  });
  afterAll(async () => {
    const listado = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
    for (const o of listado.Contents ?? []) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.Key }));
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  });

  it('guarda y lee el mismo contenido binario; el objeto queda bajo el prefijo con su Content-Type', async () => {
    const contenido = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256));
    const clave = `${randomUUID()}.pdf`;
    claves.push(clave);
    await almacen.guardar(clave, contenido, 'application/pdf');
    expect((await almacen.leer(clave)).equals(contenido)).toBe(true);
    const cabecera = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: `gestion-documental/${clave}` }));
    expect(cabecera.ContentType).toBe('application/pdf');
    expect(cabecera.ContentLength).toBe(contenido.length);
    expect(cabecera.CacheControl).toBe('private, no-store');
  });

  it('un archivo de 10 MB se guarda y se lee íntegro', async () => {
    const grande = Buffer.alloc(10 * 1024 * 1024, 7);
    const clave = `${randomUUID()}.pdf`;
    await almacen.guardar(clave, grande, 'application/pdf');
    expect((await almacen.leer(clave)).equals(grande)).toBe(true);
    await almacen.borrar(clave);
  });

  it('leer una clave que no existe lanza ArchivoNoEncontradoError', async () => {
    await expect(almacen.leer(`${randomUUID()}.pdf`)).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
  });

  it('borrar elimina el objeto y es idempotente', async () => {
    const clave = `${randomUUID()}.pdf`;
    await almacen.guardar(clave, Buffer.from('x'), 'application/pdf');
    await almacen.borrar(clave);
    await expect(almacen.leer(clave)).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
    await expect(almacen.borrar(clave)).resolves.toBeUndefined();
  });

  it('guardados simultáneos no se mezclan', async () => {
    const lotes = Array.from({ length: 8 }, (_, i) => ({ clave: `${randomUUID()}.pdf`, cuerpo: Buffer.from(`contenido-${i}`.repeat(100)) }));
    await Promise.all(lotes.map((l) => almacen.guardar(l.clave, l.cuerpo, 'application/pdf')));
    for (const l of lotes) expect((await almacen.leer(l.clave)).equals(l.cuerpo)).toBe(true);
  });

  it('un bucket que no existe responde 503 con un mensaje genérico (sin endpoint, bucket ni credenciales)', async () => {
    const roto = crearAlmacen({ ...env, SPACES_BUCKET: `no-existe-${randomUUID().slice(0, 8)}` }, '/no-se-usa');
    const error = await roto.guardar(`${randomUUID()}.pdf`, Buffer.from('x'), 'application/pdf').catch((e: Error) => e);
    expect((error as Error).message).toBe('El almacenamiento de documentos no está disponible.');
    expect(JSON.stringify(error)).not.toMatch(/secreto-ficticio|llave-ficticia|no-existe-/);
  });

  it('un endpoint inalcanzable responde 503 sin exponer el endpoint', async () => {
    const roto = crearAlmacen({ ...env, SPACES_ENDPOINT: 'http://127.0.0.1:1' }, '/no-se-usa');
    const error = await roto.leer(`${randomUUID()}.pdf`).catch((e: Error) => e);
    expect((error as Error).message).toBe('El almacenamiento de documentos no está disponible.');
  });

  it('SPACES_PREFIX distinto: los objetos van bajo ese prefijo y no se ven desde el prefijo por omisión', async () => {
    const otro = crearAlmacen({ ...env, SPACES_PREFIX: 'otra/carpeta' }, '/no-se-usa');
    const clave = `${randomUUID()}.pdf`;
    await otro.guardar(clave, Buffer.from('x'), 'application/pdf');
    await expect(almacen.leer(clave)).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: `otra/carpeta/${clave}` }));
  });

  it('DocumentStorageService con DOCUMENT_STORAGE_PROVIDER=spaces: save, get y remove de punta a punta', async () => {
    const original = { ...process.env };
    Object.assign(process.env, env);
    try {
      const servicio = new DocumentStorageService({ getOrThrow: () => '/no-se-usa' } as unknown as ConfigService);
      const pdf = Buffer.from('%PDF-1.4\nficticio\n%%EOF');
      const clave = await servicio.save({ buffer: pdf, mimetype: 'application/pdf', originalname: 'x.pdf', size: pdf.length } as Express.Multer.File);
      expect(clave).toMatch(/^[0-9a-f-]{36}\.pdf$/);
      expect((await servicio.get(clave)).buffer.equals(pdf)).toBe(true);
      await servicio.remove(clave);
      await expect(servicio.get(clave)).rejects.toMatchObject({ status: 404 });
    } finally {
      process.env = original;
    }
  });
});
