import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { AlmacenDocumentos, ArchivoNoEncontradoError } from './almacen-documentos';

// Disco local bajo un directorio base (el de siempre: `<LOCAL_STORAGE_PATH>/gestion-documental`). Carpetas 0700 y archivos 0600;
// `wx` impide pisar un archivo existente.
export class AlmacenLocal implements AlmacenDocumentos {
  private readonly base: string;

  constructor(directorioBase: string) {
    this.base = resolve(directorioBase);
  }

  async guardar(clave: string, contenido: Buffer, _tipoMime?: string): Promise<void> {
    const ruta = this.rutaDe(clave);
    await mkdir(dirname(ruta), { recursive: true, mode: 0o700 });
    await writeFile(ruta, contenido, { mode: 0o600, flag: 'wx' });
  }

  async leer(clave: string): Promise<Buffer> {
    try {
      return await readFile(this.rutaDe(clave));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ArchivoNoEncontradoError(clave);
      throw error;
    }
  }

  async borrar(clave: string): Promise<void> {
    try {
      await unlink(this.rutaDe(clave));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  // La clave nunca puede salir del directorio base.
  private rutaDe(clave: string): string {
    const segmentos = clave.split('/');
    const invalida = clave === '' || clave.startsWith('/') || clave.includes('\\') || clave.includes('\0') || segmentos.some((s) => s === '' || s === '.' || s === '..');
    const ruta = join(this.base, ...segmentos);
    if (invalida || !ruta.startsWith(this.base + sep)) throw new Error('Clave de almacenamiento inválida.');
    return ruta;
  }
}
