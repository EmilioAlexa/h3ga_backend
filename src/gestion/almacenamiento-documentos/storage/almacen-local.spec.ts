import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArchivoNoEncontradoError } from './almacen-documentos';
import { AlmacenLocal } from './almacen-local';

describe('AlmacenLocal', () => {
  let raiz: string;
  let almacen: AlmacenLocal;
  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'h3ga-almacen-'));
    almacen = new AlmacenLocal(raiz);
  });
  afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  it('guarda y lee el mismo contenido (binario), creando los subdirectorios de la clave', async () => {
    const contenido = Buffer.from([0, 255, 1, 254, 37, 80, 68, 70]);
    await almacen.guardar('a/b/c.pdf', contenido, 'application/pdf');
    expect((await almacen.leer('a/b/c.pdf')).equals(contenido)).toBe(true);
    expect((await readFile(join(raiz, 'a', 'b', 'c.pdf'))).equals(contenido)).toBe(true);
  });

  it('no pisa un archivo existente (wx): guardar dos veces la misma clave falla y conserva el primero', async () => {
    await almacen.guardar('k.pdf', Buffer.from('uno'), 'application/pdf');
    await expect(almacen.guardar('k.pdf', Buffer.from('dos'), 'application/pdf')).rejects.toMatchObject({ code: 'EEXIST' });
    expect((await almacen.leer('k.pdf')).toString()).toBe('uno');
  });

  it('leer una clave que no existe lanza ArchivoNoEncontradoError', async () => {
    await expect(almacen.leer('no-existe.pdf')).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
  });

  it('borrar elimina el archivo y es idempotente', async () => {
    await almacen.guardar('k.pdf', Buffer.from('x'), 'application/pdf');
    await almacen.borrar('k.pdf');
    await expect(almacen.leer('k.pdf')).rejects.toBeInstanceOf(ArchivoNoEncontradoError);
    await expect(almacen.borrar('k.pdf')).resolves.toBeUndefined();
  });

  it('rechaza claves que salgan del directorio base o sean inválidas', async () => {
    for (const clave of ['', '/abs.pdf', '../fuera.pdf', 'a/../../fuera.pdf', 'a//b.pdf', './x.pdf', 'a\\b.pdf', 'a\0b.pdf']) {
      await expect(almacen.guardar(clave, Buffer.from('x'), 'application/pdf')).rejects.toThrow('Clave de almacenamiento inválida.');
      await expect(almacen.leer(clave)).rejects.toThrow('Clave de almacenamiento inválida.');
      await expect(almacen.borrar(clave)).rejects.toThrow('Clave de almacenamiento inválida.');
    }
  });

  it('el archivo queda con permisos restringidos fuera de Windows (0600)', async () => {
    if (process.platform === 'win32') return;
    await almacen.guardar('p.pdf', Buffer.from('x'), 'application/pdf');
    expect((await stat(join(raiz, 'p.pdf'))).mode & 0o777).toBe(0o600);
  });
});
