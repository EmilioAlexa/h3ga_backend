// Almacenamiento de los archivos documentales compartidos, intercambiable por variable de entorno: disco local (por omisión)
// o DigitalOcean Spaces (compatible con S3). Es la interfaz que usa DocumentStorageService; cada adaptador solo sabe guardar,
// leer y borrar por clave (la clave la genera y valida DocumentStorageService). No tiene relación con el almacenamiento de
// evidencias y contratos de Finanzas.
export interface AlmacenDocumentos {
  // Guarda el contenido bajo la clave. Falla si la clave ya existe en el almacenamiento local (nunca se pisa un archivo).
  guardar(clave: string, contenido: Buffer, tipoMime: string): Promise<void>;
  // Contenido completo. Lanza ArchivoNoEncontradoError si la clave no existe; cualquier otro fallo es un error de almacenamiento.
  leer(clave: string): Promise<Buffer>;
  // Idempotente: borrar una clave que no existe no es un error.
  borrar(clave: string): Promise<void>;
}

// Token de inyección opcional de un almacenamiento ya construido (pruebas); sin él, DocumentStorageService lo crea del entorno.
export const ALMACEN_DOCUMENTOS = 'ALMACEN_DOCUMENTOS';

export class ArchivoNoEncontradoError extends Error {
  constructor(clave: string) {
    super(`No existe el archivo ${clave}.`);
    this.name = 'ArchivoNoEncontradoError';
  }
}
