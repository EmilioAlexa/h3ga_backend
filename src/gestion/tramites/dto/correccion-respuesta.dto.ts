import { ApiProperty } from '@nestjs/swagger';

// Corrección F2 tal como la lee el frontend de Isaac (CorreccionCliente).
export class CorreccionRespuesta {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ example: 1 }) tipo_correccion_id: number;
  @ApiProperty({ type: String, nullable: true }) observaciones: string | null;
  @ApiProperty({ type: String, nullable: true }) tiempo_promedio: string | null;
  @ApiProperty({ type: String, nullable: true }) dato_actual: string | null;
  @ApiProperty({ type: String, nullable: true }) dato_correcto: string | null;
}

export class TipoCorreccionRespuesta {
  @ApiProperty({ example: 1 }) id: number;
  @ApiProperty({ example: 'Corrección de CURP' }) nombre: string;
}

export class ResumenCorrecciones {
  @ApiProperty({ example: 12, description: 'Clientes del asesor que requieren al menos una fase (todos, aunque la lista se corte en 500).' })
  clientes_con_correcciones: number;
  @ApiProperty({ example: 7, description: 'Fases F3 o F4 con requiere = true y documentos_cargados = 0.' })
  documentos_por_subir: number;
}

export class FaseCorreccion {
  @ApiProperty({ enum: [2, 3, 4], example: 2 }) numero_paso: 2 | 3 | 4;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) etapa_tramite_id: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'null si el cliente no tiene la etapa.' }) estatus_id: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'En proceso asesor' }) estatus: string | null;
  @ApiProperty({ example: 40, description: '0 si el cliente no tiene la etapa.' }) avance_porcentaje: number;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01', description: 'AAAA-MM-DD' }) fecha_compromiso: string | null;
  @ApiProperty({ type: String, nullable: true }) accion_a_realizar: string | null;
  @ApiProperty({
    description:
      'F2: tiene alguna corrección que no es de unificación de NSS. F3: tiene una de unificación de NSS. F4: su diagnóstico ' +
      'especializado (F1) tiene análisis de recuperación de semanas con aplica «si» o «requiere_mas_evidencia».',
  })
  requiere: boolean;
  @ApiProperty({ type: Number, nullable: true, description: 'Solo F2: cuántas correcciones tiene (sin las de unificación de NSS). null en F3 y F4.' })
  correcciones: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'F3 y F4: documentos cargados de los tipos de la fase. null en F2.' })
  documentos_cargados: number | null;
}

export class ClienteCorrecciones {
  @ApiProperty({ format: 'uuid' }) cliente_id: string;
  @ApiProperty({ example: 'Rosa Pérez Ficticia' }) cliente_nombre: string;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Mayor actualizado_el entre las etapas 2, 3 y 4. Sin etapas: la fecha de ingreso (00:00 de Cancún); null si tampoco la tiene.',
  })
  actualizado_el: Date | null;
  @ApiProperty({ type: FaseCorreccion, isArray: true, description: 'Siempre las 3 fases, en orden 2, 3, 4.' }) fases: FaseCorreccion[];
}

export class CorreccionesListadoRespuesta {
  @ApiProperty({ type: ResumenCorrecciones }) resumen: ResumenCorrecciones;
  @ApiProperty({ type: ClienteCorrecciones, isArray: true, description: 'Solo clientes con al menos una fase requerida, por actualizado_el descendente; máximo 500.' })
  clientes: ClienteCorrecciones[];
}
