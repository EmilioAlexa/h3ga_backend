import { ApiProperty } from '@nestjs/swagger';

// Documento del expediente tal como lo ve el frontend de Isaac (DocumentoCliente), sin la ruta interna del archivo
// (archivo_path nunca sale). Las columnas que aquí son nulables salen como null; estatus nulo sale como "por_confirmar".
export class DocumentoClienteRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty() tipo_documento_id: number;
  @ApiProperty({ type: String, nullable: true }) nombre_archivo_original: string | null;
  @ApiProperty({ type: String, nullable: true }) mime_type: string | null;
  @ApiProperty({ enum: ['si', 'no', 'por_confirmar'], description: 'Un documento sin estatus (cargado por gestión documental) se lee como por_confirmar.' })
  estatus: 'si' | 'no' | 'por_confirmar';
  @ApiProperty({ type: String, nullable: true }) numero_referencia: string | null;
  @ApiProperty({ format: 'date-time' }) fecha_carga: Date;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) subido_por: string | null;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Etapa de trámite a la que pertenece (documentos de una modalidad); null en los generales.' })
  etapa_tramite_id: string | null;
  @ApiProperty({ description: 'true si el documento no pertenece a una etapa (general).' }) general: boolean;
}

export class TipoDocumentoRespuesta {
  @ApiProperty({ example: 1 }) id: number;
  @ApiProperty({ example: 'Acta de nacimiento certificada' }) nombre: string;
  @ApiProperty({ example: 'Documentos cliente', description: 'Grupo de la matriz documental.' }) grupo: string;
  @ApiProperty({ example: 1, description: 'Posición en el orden del Excel (1-47).' }) orden: number;
}
