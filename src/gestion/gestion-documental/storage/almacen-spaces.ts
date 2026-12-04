import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { AlmacenDocumentos, ArchivoNoEncontradoError } from './almacen-documentos';

// Lo único que se usa del cliente S3 (permite probar con un doble en memoria sin red).
export interface ClienteS3 {
  send(comando: unknown): Promise<unknown>;
}

export const MENSAJE_ALMACEN_NO_DISPONIBLE = 'El almacenamiento de documentos no está disponible.';

// DigitalOcean Spaces (o cualquier almacenamiento compatible con S3) en un bucket privado. Todas las claves llevan el prefijo
// configurado (`gestion-documental/` por omisión). Los errores del almacenamiento nunca se devuelven ni se registran con su
// mensaje (podría incluir el endpoint, el bucket o credenciales): solo el tipo de operación y el nombre del error.
export class AlmacenSpaces implements AlmacenDocumentos {
  private readonly log = new Logger(AlmacenSpaces.name);

  constructor(
    private readonly cliente: ClienteS3,
    private readonly bucket: string,
    private readonly prefijo = '',
  ) {}

  async guardar(clave: string, contenido: Buffer, tipoMime: string): Promise<void> {
    const Key = this.claveDe(clave);
    try {
      await this.cliente.send(
        new PutObjectCommand({ Bucket: this.bucket, Key, Body: contenido, ContentType: tipoMime, ACL: 'private', CacheControl: 'private, no-store' }),
      );
    } catch (error) {
      this.fallar('guardar', error);
    }
  }

  async leer(clave: string): Promise<Buffer> {
    const Key = this.claveDe(clave);
    try {
      const respuesta = (await this.cliente.send(new GetObjectCommand({ Bucket: this.bucket, Key }))) as {
        Body?: { transformToByteArray(): Promise<Uint8Array> };
      };
      if (!respuesta.Body) throw new ArchivoNoEncontradoError(clave);
      return Buffer.from(await respuesta.Body.transformToByteArray());
    } catch (error) {
      if (error instanceof ArchivoNoEncontradoError) throw error;
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) throw new ArchivoNoEncontradoError(clave);
      return this.fallar('leer', error);
    }
  }

  async borrar(clave: string): Promise<void> {
    const Key = this.claveDe(clave);
    try {
      await this.cliente.send(new DeleteObjectCommand({ Bucket: this.bucket, Key }));
    } catch (error) {
      this.fallar('borrar', error);
    }
  }

  private claveDe(clave: string): string {
    if (clave === '' || clave.startsWith('/') || clave.includes('\\') || clave.includes('\0') || clave.split('/').some((s) => s === '' || s === '.' || s === '..')) {
      throw new Error('Clave de almacenamiento inválida.');
    }
    return `${this.prefijo}${clave}`;
  }

  private fallar(operacion: string, error: unknown): never {
    this.log.error(`Falló ${operacion} en el almacenamiento de documentos (${(error as { name?: string })?.name ?? 'error'}).`);
    throw new ServiceUnavailableException(MENSAJE_ALMACEN_NO_DISPONIBLE);
  }
}

export interface ConfiguracionSpaces {
  SPACES_KEY: string;
  SPACES_SECRET: string;
  SPACES_REGION: string;
  SPACES_ENDPOINT: string;
  SPACES_BUCKET: string;
  SPACES_PREFIX?: string;
  SPACES_FORCE_PATH_STYLE?: string;
}

// Crea el cliente S3 (no hace ninguna llamada de red). `forcePathStyle` es para simuladores locales (MinIO, LocalStack); Spaces
// usa el estilo por defecto.
export function crearClienteS3(config: ConfiguracionSpaces): S3Client {
  return new S3Client({
    endpoint: config.SPACES_ENDPOINT,
    region: config.SPACES_REGION,
    credentials: { accessKeyId: config.SPACES_KEY, secretAccessKey: config.SPACES_SECRET },
    forcePathStyle: config.SPACES_FORCE_PATH_STYLE === 'true',
  });
}
