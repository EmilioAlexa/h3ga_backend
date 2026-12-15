import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import { clienteAccesible, UsuarioClientes } from '../clientes/acceso-cliente';
import { CATALOGO_TIPOS_DOCUMENTO, ETIQUETA_GRUPO, NOMBRES_CATALOGO } from './catalogo-tipos-documento';
import { DocumentoClienteRespuesta, TipoDocumentoRespuesta } from './dto/documento-cliente-respuesta.dto';

export const DOCUMENTO_NO_ENCONTRADO = 'Documento no encontrado.';
export const ARCHIVO_NO_DISPONIBLE = 'El archivo del documento no está disponible.';

// Columnas públicas del documento: archivo_path no está (es la clave interna del almacenamiento).
export const SELECT_PUBLICO = {
  id: true,
  cliente_id: true,
  tipo_documento_id: true,
  nombre_archivo_original: true,
  mime_type: true,
  estatus: true,
  numero_referencia: true,
  fecha_carga: true,
  subido_por: true,
  observaciones: true,
  etapa_tramite_id: true,
} as const;

type FilaDocumento = {
  id: string;
  cliente_id: string;
  tipo_documento_id: number;
  nombre_archivo_original: string | null;
  mime_type: string | null;
  estatus: 'si' | 'no' | 'por_confirmar' | null;
  numero_referencia: string | null;
  fecha_carga: Date;
  subido_por: string | null;
  observaciones: string | null;
  etapa_tramite_id: string | null;
};

export const aRespuesta = (fila: FilaDocumento): DocumentoClienteRespuesta => ({
  ...fila,
  estatus: fila.estatus ?? 'por_confirmar',
  general: fila.etapa_tramite_id === null,
});

@Injectable()
export class DocumentosClienteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
  ) {}

  // Todos los documentos del cliente (generales y de modalidad), de más antiguo a más reciente. El acceso se comprueba antes
  // de leer nada: asesor dueño, auxiliar con autorización activa o administrador; si no, 404 con el mismo mensaje. Un cliente
  // pausado se lee.
  async listar(usuario: UsuarioClientes, clienteId: string): Promise<DocumentoClienteRespuesta[]> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const filas = await this.prisma.documentos_clientes.findMany({
      where: { cliente_id: cliente.id, eliminado_en: null },
      select: SELECT_PUBLICO,
      orderBy: [{ fecha_carga: 'asc' }, { id: 'asc' }],
    });
    return filas.map(aRespuesta);
  }

  // El documento debe ser de ESE cliente (404 si es de otro).
  async obtener(usuario: UsuarioClientes, clienteId: string, documentoId: string): Promise<DocumentoClienteRespuesta> {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const fila = await this.prisma.documentos_clientes.findFirst({ where: { id: documentoId, cliente_id: cliente.id, eliminado_en: null }, select: SELECT_PUBLICO });
    if (!fila) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);
    return aRespuesta(fila);
  }

  // Metadatos y contenido. El alcance se comprueba antes de tocar el almacenamiento. Si el archivo falta (o su clave no es de
  // este almacenamiento), 404 con un mensaje propio.
  async descargar(usuario: UsuarioClientes, clienteId: string, documentoId: string) {
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    const fila = await this.prisma.documentos_clientes.findFirst({
      where: { id: documentoId, cliente_id: cliente.id, eliminado_en: null },
      select: { archivo_path: true, nombre_archivo_original: true, mime_type: true },
    });
    if (!fila) throw new NotFoundException(DOCUMENTO_NO_ENCONTRADO);
    let archivo: { stream: NodeJS.ReadableStream; buffer: Buffer };
    try {
      archivo = await this.storage.get(fila.archivo_path);
    } catch {
      throw new NotFoundException(ARCHIVO_NO_DISPONIBLE);
    }
    return {
      archivo,
      nombre: fila.nombre_archivo_original ?? 'documento',
      tipo: fila.mime_type ?? 'application/octet-stream',
    };
  }

  // Catálogo seleccionable al añadir un documento: exactamente los de la matriz documental, por grupo y en el orden del Excel. Los
  // tipos antiguos fuera de la matriz siguen en la tabla (para los documentos ya subidos) pero no se listan.
  async listarTiposDocumento(): Promise<TipoDocumentoRespuesta[]> {
    const filas = await this.prisma.tipo_documento.findMany({ where: { nombre: { in: [...NOMBRES_CATALOGO] } }, select: { id: true, nombre: true } });
    const idPorNombre = new Map(filas.map((f) => [f.nombre, f.id]));
    return CATALOGO_TIPOS_DOCUMENTO.flatMap((t, indice) => {
      const id = idPorNombre.get(t.nombre);
      return id === undefined ? [] : [{ id, nombre: t.nombre, grupo: ETIQUETA_GRUPO[t.grupo], orden: indice + 1 }];
    });
  }
}
