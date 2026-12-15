import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { extname } from 'node:path';

export const LIMITE_DOCUMENTO_MODALIDAD = 10 * 1024 * 1024;
const FORMATOS: Record<string, { extensiones: string[]; firma: number[] }> = {
  'application/pdf': { extensiones: ['.pdf'], firma: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  'image/jpeg': { extensiones: ['.jpg', '.jpeg'], firma: [0xff, 0xd8, 0xff] },
  'image/png': { extensiones: ['.png'], firma: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  'application/msword': { extensiones: ['.doc'], firma: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { extensiones: ['.docx'], firma: [0x50, 0x4b, 0x03, 0x04] },
};

export function validarArchivoModalidad(file: Express.Multer.File | undefined): asserts file is Express.Multer.File {
  if (!file?.buffer?.length) throw new BadRequestException('Se requiere un archivo no vacío');
  if (file.buffer.length > LIMITE_DOCUMENTO_MODALIDAD || file.size > LIMITE_DOCUMENTO_MODALIDAD) throw new PayloadTooLargeException('El archivo supera 10 MiB');
  const formato = FORMATOS[file.mimetype];
  if (!formato?.extensiones.includes(extname(file.originalname).toLowerCase()) ||
      !formato.firma.every((byte, index) => file.buffer[index] === byte)) {
    throw new BadRequestException('Formato, MIME o contenido de archivo inválido');
  }
}

export function validarNombreDocumentoModalidad(nombre: string, mime: string | null): string {
  const limpio = nombre.trim();
  const formato = mime ? FORMATOS[mime] : undefined;
  if (!limpio || limpio.length > 255 || /[\\/\\\\<>:"|?*]/.test(limpio) ||
      Array.from(limpio).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
      limpio === '.' || limpio === '..' || limpio.endsWith('.') ||
      !formato?.extensiones.includes(extname(limpio).toLowerCase())) {
    throw new BadRequestException('Nombre visible o extensión incompatible con el archivo');
  }
  return limpio;
}
