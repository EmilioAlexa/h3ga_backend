import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ArchivoNoEncontradoError } from './almacen-documentos';
import { AlmacenSpaces, ClienteS3, MENSAJE_ALMACEN_NO_DISPONIBLE } from './almacen-spaces';

// Doble en memoria de un cliente S3: guarda los objetos por (bucket, clave) y registra los comandos recibidos.
class S3Simulado implements ClienteS3 {
  readonly objetos = new Map<string, { cuerpo: Buffer; entrada: Record<string, unknown> }>();
  readonly comandos: unknown[] = [];
  fallo: Error | null = null;
  async send(comando: unknown): Promise<unknown> {
    this.comandos.push(comando);
    if (this.fallo) throw this.fallo;
    const { input } = comando as { input: Record<string, unknown> };
    const id = `${input.Bucket}/${input.Key}`;
    if (comando instanceof PutObjectCommand) {
      this.objetos.set(id, { cuerpo: Buffer.from(input.Body as Buffer), entrada: input });
      return {};
    }
    if (comando instanceof GetObjectCommand) {
      const objeto = this.objetos.get(id);
      if (!objeto) throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
      return { Body: { transformToByteArray: async () => new Uint8Array(objeto.cuerpo) } };
    }
    if (comando instanceof DeleteObjectCommand) {
      this.objetos.delete(id);
      return {};
    }
    throw new Error('comando no soportado');
  }
}

const SECRETO = 'secreto-ficticio-que-nunca-debe-salir';

describe('AlmacenSpaces', () => {
  let cliente: S3Simulado;
  let almacen: AlmacenSpaces;
  beforeEach(() => {
    cliente = new S3Simulado();
    almacen = new AlmacenSpaces(cliente, 'mi-bucket', 'gestion-documental/');
  });

  it('guarda en el bucket y con el prefijo configurado, privado, con su tipo y sin caché', async () => {
    await almacen.guardar('abc.pdf', Buffer.from('%PDF-1'), 'application/pdf');
    const [comando] = cliente.comandos as PutObjectCommand[];
    expect(comando).toBeInstanceOf(PutObjectCommand);
    expect(comando.input).toMatchObject({ Bucket: 'mi-bucket', Key: 'gestion-documental/abc.pdf', ContentType: 'application/pdf', ACL: 'private', CacheControl: 'private, no-store' });
    expect([...cliente.objetos.keys()]).toEqual(['mi-bucket/gestion-documental/abc.pdf']);
  });

  it('lee el mismo contenido binario que guardó', async () => {
    const contenido = Buffer.from([0, 255, 1, 254, 37, 80, 68, 70]);
    await almacen.guardar('abc.pdf', contenido, 'application/pdf');
    expect((await almacen.leer('abc.pdf')).equals(contenido)).toBe(true);
    expect((cliente.comandos[1] as GetObjectCommand).input).toEqual({ Bucket: 'mi-bucket', Key: 'gestion-documental/abc.pdf' });
  });

  it('leer una clave que no existe (NoSuchKey o 404) lanza ArchivoNoEncontradoError', async () => {
    await expect(almacen.leer('nada.pdf')).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
    cliente.fallo = Object.assign(new Error('x'), { name: 'Otro', $metadata: { httpStatusCode: 404 } });
    await expect(almacen.leer('nada.pdf')).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
  });

  it('borrar elimina el objeto y es idempotente', async () => {
    await almacen.guardar('abc.pdf', Buffer.from('x'), 'application/pdf');
    await almacen.borrar('abc.pdf');
    expect(cliente.objetos.size).toBe(0);
    await expect(almacen.borrar('abc.pdf')).resolves.toBeUndefined();
    expect((cliente.comandos.at(-1) as DeleteObjectCommand).input).toEqual({ Bucket: 'mi-bucket', Key: 'gestion-documental/abc.pdf' });
  });

  it('sin prefijo usa la clave tal cual', async () => {
    await new AlmacenSpaces(cliente, 'b').guardar('abc.pdf', Buffer.from('x'), 'application/pdf');
    expect([...cliente.objetos.keys()]).toEqual(['b/abc.pdf']);
  });

  it('rechaza claves inválidas sin llamar al almacenamiento', async () => {
    for (const clave of ['', '/abs.pdf', '../x.pdf', 'a/../b.pdf', 'a//b.pdf', 'a\\b.pdf', 'a\0b.pdf']) {
      await expect(almacen.guardar(clave, Buffer.from('x'), 'application/pdf')).rejects.toThrow('Clave de almacenamiento inválida.');
      await expect(almacen.leer(clave)).rejects.toThrow('Clave de almacenamiento inválida.');
    }
    expect(cliente.comandos).toHaveLength(0);
  });

  describe('errores del almacenamiento: nunca exponen credenciales, endpoint ni bucket', () => {
    let registro: jest.SpyInstance;
    beforeEach(() => {
      registro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      cliente.fallo = Object.assign(new Error(`AccessDenied para https://mi-bucket.nyc3.digitaloceanspaces.com con ${SECRETO}`), { name: 'AccessDenied' });
    });
    afterEach(() => registro.mockRestore());

    it('guardar, leer y borrar responden 503 con un mensaje genérico', async () => {
      for (const operacion of [
        () => almacen.guardar('a.pdf', Buffer.from('x'), 'application/pdf'),
        () => almacen.leer('a.pdf'),
        () => almacen.borrar('a.pdf'),
      ]) {
        const error = await operacion().catch((e: Error) => e);
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect((error as Error).message).toBe(MENSAJE_ALMACEN_NO_DISPONIBLE);
        expect(JSON.stringify(error)).not.toContain(SECRETO);
        expect(JSON.stringify(error)).not.toContain('digitaloceanspaces');
      }
    });

    it('el registro solo lleva la operación y el nombre del error, no el mensaje', async () => {
      await almacen.guardar('a.pdf', Buffer.from('x'), 'application/pdf').catch(() => undefined);
      const texto = registro.mock.calls.map((c) => String(c[0])).join(' ');
      expect(texto).toContain('guardar');
      expect(texto).toContain('AccessDenied');
      expect(texto).not.toContain(SECRETO);
      expect(texto).not.toContain('digitaloceanspaces');
    });
  });
});
