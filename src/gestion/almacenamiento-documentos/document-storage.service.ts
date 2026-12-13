import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { ALMACEN_DOCUMENTOS, ArchivoNoEncontradoError } from './storage/almacen-documentos';
import type { AlmacenDocumentos } from './storage/almacen-documentos';
import { crearAlmacen } from './storage/crear-almacen';

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png',
  'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

// Archivos documentales compartidos. Genera y valida las claves (`<uuid>.<ext>`) y delega el guardado en el almacenamiento
// elegido por DOCUMENT_STORAGE_PROVIDER: disco local (por omisión, `<LOCAL_STORAGE_PATH>/gestion-documental`) o DigitalOcean
// Spaces; ver storage/. La API que usan los demás módulos (save, get, remove) no cambia.
@Injectable()
export class DocumentStorageService {
  private readonly almacen: AlmacenDocumentos;
  constructor(config: ConfigService, @Optional() @Inject(ALMACEN_DOCUMENTOS) almacen?: AlmacenDocumentos) {
    // Con un almacenamiento inyectado (pruebas) no se lee nada del entorno.
    this.almacen = almacen ?? crearAlmacen(process.env, resolveLocal(config));
  }
  async save(file: Express.Multer.File) {
    const extension = EXTENSIONS[file.mimetype];
    if (!extension) throw new BadRequestException('Tipo de archivo no permitido');
    const key = `${randomUUID()}${extension}`;
    await this.almacen.guardar(key, file.buffer, file.mimetype);
    return key;
  }
  async get(key: string) {
    if (!/^[0-9a-f-]{36}\.(pdf|jpg|png|doc|docx)$/.test(key)) throw new BadRequestException('Clave de archivo inválida');
    try {
      const buffer = await this.almacen.leer(key);
      return { stream: Readable.from(buffer), buffer };
    } catch (error) {
      if (error instanceof ArchivoNoEncontradoError) throw new NotFoundException('Archivo no encontrado');
      throw error;
    }
  }
  async remove(key: string) { try { await this.almacen.borrar(key); } catch { /* no expose storage details */ } }
}

// Directorio local de siempre: `storage.localPath` (LOCAL_STORAGE_PATH) relativo al directorio de trabajo.
function resolveLocal(config: ConfigService): string {
  return resolve(process.cwd(), config.getOrThrow<string>('storage.localPath'));
}
