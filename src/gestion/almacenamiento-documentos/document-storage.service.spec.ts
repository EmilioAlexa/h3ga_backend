import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentStorageService } from './document-storage.service';
import { AlmacenDocumentos, ArchivoNoEncontradoError } from './storage/almacen-documentos';
import { AlmacenLocal } from './storage/almacen-local';

const PDF = Buffer.from('%PDF-1.4\nficticio\n%%EOF');
const archivo = (mimetype: string, buffer = PDF) => ({ buffer, mimetype, originalname: 'x', size: buffer.length }) as Express.Multer.File;

// Almacenamiento en memoria (como si fuera Spaces) y el de disco: el servicio se comporta igual con los dos.
class Memoria implements AlmacenDocumentos {
  readonly objetos = new Map<string, { cuerpo: Buffer; tipo: string }>();
  async guardar(clave: string, contenido: Buffer, tipo: string) {
    this.objetos.set(clave, { cuerpo: contenido, tipo });
  }
  async leer(clave: string) {
    const o = this.objetos.get(clave);
    if (!o) throw new ArchivoNoEncontradoError(clave);
    return o.cuerpo;
  }
  async borrar(clave: string) {
    this.objetos.delete(clave);
  }
}

describe.each([
  ['memoria (como Spaces)', async () => ({ almacen: new Memoria() as AlmacenDocumentos, limpiar: async () => undefined })],
  [
    'disco local',
    async () => {
      const raiz = await mkdtemp(join(tmpdir(), 'h3ga-doc-'));
      return { almacen: new AlmacenLocal(raiz) as AlmacenDocumentos, limpiar: () => rm(raiz, { recursive: true, force: true }) };
    },
  ],
])('DocumentStorageService con %s', (_nombre, crear) => {
  let servicio: DocumentStorageService;
  let limpiar: () => Promise<unknown>;
  beforeEach(async () => {
    const r = await crear();
    limpiar = r.limpiar;
    servicio = new DocumentStorageService({ getOrThrow: () => '/no-se-usa' } as unknown as ConfigService, r.almacen);
  });
  afterEach(() => limpiar());

  it('save devuelve una clave <uuid>.<ext> según el tipo y get devuelve el mismo contenido (buffer y flujo)', async () => {
    for (const [mime, ext] of [['application/pdf', '.pdf'], ['image/jpeg', '.jpg'], ['image/png', '.png'], ['application/msword', '.doc'], ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx']]) {
      const clave = await servicio.save(archivo(mime));
      expect(clave).toMatch(new RegExp(`^[0-9a-f-]{36}\\${ext}$`));
      const leido = await servicio.get(clave);
      expect(leido.buffer.equals(PDF)).toBe(true);
      const partes: Buffer[] = [];
      for await (const p of leido.stream) partes.push(Buffer.from(p));
      expect(Buffer.concat(partes).equals(PDF)).toBe(true);
    }
  });

  it('save rechaza un tipo no permitido sin guardar nada', async () => {
    await expect(servicio.save(archivo('text/html'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('get valida la clave (400) y distingue la que no existe (404)', async () => {
    for (const clave of ['../x.pdf', 'clientes/x/1-1.pdf', 'x.pdf', '', `${'a'.repeat(36)}.exe`]) {
      await expect(servicio.get(clave)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(servicio.get('11111111-1111-4111-8111-111111111111.pdf')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('remove borra el archivo y nunca lanza (ni con una clave que no existe)', async () => {
    const clave = await servicio.save(archivo('application/pdf'));
    await servicio.remove(clave);
    await expect(servicio.get(clave)).rejects.toBeInstanceOf(NotFoundException);
    await expect(servicio.remove(clave)).resolves.toBeUndefined();
    await expect(servicio.remove('clave-invalida')).resolves.toBeUndefined();
  });

  it('dos save del mismo contenido generan claves distintas', async () => {
    expect(await servicio.save(archivo('application/pdf'))).not.toBe(await servicio.save(archivo('application/pdf')));
  });
});

describe('DocumentStorageService: errores del almacenamiento', () => {
  it('remove no expone ni propaga el fallo del almacenamiento', async () => {
    const roto: AlmacenDocumentos = { guardar: jest.fn(), leer: jest.fn(), borrar: jest.fn().mockRejectedValue(new Error('secreto')) };
    const servicio = new DocumentStorageService({ getOrThrow: () => '/x' } as unknown as ConfigService, roto);
    await expect(servicio.remove('a')).resolves.toBeUndefined();
    await expect(servicio.removeStrict('a')).rejects.toMatchObject({ status: 503 });
    await expect(servicio.removeStrict('a')).rejects.not.toThrow('secreto');
  });

  it('save compensa una escritura ambigua y no deja un objeto huérfano', async () => {
    const objetos = new Map<string, Buffer>();
    const ambiguo: AlmacenDocumentos = {
      guardar: jest.fn(async (clave: string, contenido: Buffer) => { objetos.set(clave, contenido); throw new Error('secreto'); }),
      leer: jest.fn(async (clave: string) => { if (!objetos.has(clave)) throw new ArchivoNoEncontradoError(clave); return objetos.get(clave)!; }),
      borrar: jest.fn(async (clave: string) => { objetos.delete(clave); }),
    };
    const servicio = new DocumentStorageService({ getOrThrow: () => '/x' } as unknown as ConfigService, ambiguo);
    await expect(servicio.save(archivo('application/pdf'))).rejects.toMatchObject({ status: 503 });
    expect(objetos.size).toBe(0);
  });

  it('get propaga un fallo de almacenamiento que no es "no existe" (no lo disfraza de 404)', async () => {
    const roto: AlmacenDocumentos = { guardar: jest.fn(), leer: jest.fn().mockRejectedValue(new Error('caído')), borrar: jest.fn() };
    const servicio = new DocumentStorageService({ getOrThrow: () => '/x' } as unknown as ConfigService, roto);
    await expect(servicio.get('11111111-1111-4111-8111-111111111111.pdf')).rejects.toThrow('caído');
  });
});

describe('DocumentStorageService: elección por entorno', () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env = { ...original };
  });

  it('sin DOCUMENT_STORAGE_PROVIDER usa disco local bajo <ruta>/gestion-documental (como siempre)', async () => {
    const raiz = await mkdtemp(join(tmpdir(), 'h3ga-doc-'));
    delete process.env.DOCUMENT_STORAGE_PROVIDER;
    try {
      const servicio = new DocumentStorageService({ getOrThrow: () => raiz } as unknown as ConfigService);
      const clave = await servicio.save(archivo('application/pdf'));
      expect(await new AlmacenLocal(join(raiz, 'gestion-documental')).leer(clave)).toEqual(PDF);
    } finally {
      await rm(raiz, { recursive: true, force: true });
    }
  });

  it('con DOCUMENT_STORAGE_PROVIDER=spaces y variables incompletas la construcción falla nombrando las que faltan', () => {
    process.env.DOCUMENT_STORAGE_PROVIDER = 'spaces';
    for (const v of ['SPACES_KEY', 'SPACES_SECRET', 'SPACES_REGION', 'SPACES_ENDPOINT', 'SPACES_BUCKET']) delete process.env[v];
    expect(() => new DocumentStorageService({ getOrThrow: () => '/x' } as unknown as ConfigService)).toThrow(/SPACES_KEY, SPACES_SECRET, SPACES_REGION, SPACES_ENDPOINT, SPACES_BUCKET/);
  });
});
