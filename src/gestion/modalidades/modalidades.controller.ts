import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import {
  ActualizarModalidadDto,
  GuardarModalidadesDto,
  QueryModalidadesAgendaDto,
  QueryModalidadesClientesDto,
} from './dto/modalidades.dto';
import {
  CargarDocumentoModalidadDto,
  EditarDocumentoModalidadDto,
} from './dto/documentos-modalidad.dto';
import { LIMITE_DOCUMENTO_MODALIDAD } from './documento-modalidad.validator';
import { MODALIDADES } from './modalidades.rules';
import type { UsuarioModalidades } from './modalidades.rules';
import { ModalidadesService } from './modalidades.service';
import {
  agendaSchema,
  alertasSchema,
  aplicacionSchema,
  catalogosSchema,
  clientesSchema,
  detalleClienteSchema,
  detalleModalidadSchema,
  documentoModalidadSchema,
  documentosModalidadSchema,
  indicadoresSchema,
  seguimientoSchema,
} from './modalidades.openapi';

@Controller('gestion/modalidades')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión — Modalidades de Pensión')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({
  description: 'JWT ausente, inválido, expirado o usuario inactivo.',
})
@ApiForbiddenResponse({ description: 'Rol distinto de asesor.' })
@ApiNotFoundResponse({
  description: 'Cliente fuera del alcance o modalidad no seleccionada.',
})
@ApiBadRequestResponse({
  description:
    'Entrada inválida, combinación prohibida o catálogo incompatible.',
})
@ApiConflictResponse({
  description:
    'Datos inconsistentes, catálogo incompleto o política pendiente.',
})
export class ModalidadesController {
  constructor(private readonly service: ModalidadesService) {}

  @Get('clientes')
  @ApiOperation({
    summary: 'RF-19/29 — Clientes propios con modalidades, búsqueda y filtros',
  })
  @ApiOkResponse({
    schema: clientesSchema,
    description:
      '{ data: clientes con seguimiento independiente e históricos, pagination: { page, limit, total, totalPages } }',
  })
  clientes(
    @Query() q: QueryModalidadesClientesDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.findClientes(q, u);
  }

  @Get('catalogos')
  @ApiOperation({
    summary:
      'RF-18/22 — Seis fases y ocho estados de Modalidades; requiere catálogos persistidos',
  })
  @ApiOkResponse({
    schema: catalogosSchema,
    description:
      '{ fases: [{id,nombre,orden}], estatus: [{id,nombre,fase_id,terminal,alternativo}] }',
  })
  @Get('catalogos')
  @ApiOperation({
    summary:
      'RF-18/22 — Ocho estados seleccionables de Modalidades provenientes de estatus_tramite',
  })
  @ApiOkResponse({
    schema: catalogosSchema,
    description:
      'Catálogo de estados seleccionables de Modalidades, sin incluir No aplica ni catálogo de fases.',
  })
  catalogos(@CurrentUser() u: UsuarioModalidades) {
    return this.service.catalogos(u);
  }
  @Get('agenda')
  @ApiOperation({
    summary: 'RF-25 — Eventos, compromisos y citas IMSS del asesor',
  })
  @ApiOkResponse({
    schema: agendaSchema,
    description:
      '{ zona_horaria, eventos, compromisos, citas_imss }; eventos sin atribución a modalidad.',
  })
  agenda(
    @Query() q: QueryModalidadesAgendaDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.agenda(q, u);
  }

  @Get('alertas')
  @ApiOperation({
    summary:
      'RF-26 — Avisos existentes y clasificación de fechas; sin umbral inventado',
  })
  @ApiOkResponse({
    schema: alertasSchema,
    description:
      'Agenda más { avisos: avisos no atendidos con vigente, umbral_proximidad_dias: null }',
  })
  alertas(
    @Query() q: QueryModalidadesAgendaDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.alertas(q, u);
  }

  @Get('indicadores')
  @ApiOperation({
    summary: 'RF-30 — Clientes únicos, modalidades, estatus y compromisos',
  })
  @ApiOkResponse({
    schema: indicadoresSchema,
    description:
      '{ total_clientes, por_modalidad, estrategias_mixtas, por_estatus, modalidades_concluidas, citas_futuras, citas_vencidas, compromisos_pendientes, compromisos_vencidos, umbral_proximidad_dias }',
  })
  indicadores(@CurrentUser() u: UsuarioModalidades) {
    return this.service.indicadores(u);
  }

  @Get('clientes/:clienteId')
  @ApiOperation({
    summary: 'RF-20/27 — Resumen del cliente propio y expediente',
  })
  @ApiOkResponse({
    schema: detalleClienteSchema,
    description:
      '{ cliente, seguimiento, agenda, documentos }; sin rutas internas.',
  })
  cliente(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.findCliente(id, u);
  }

  @Get('clientes/:clienteId/agenda')
  @ApiOperation({ summary: 'RF-25 — Citas y compromisos del cliente propio' })
  @ApiOkResponse({
    schema: agendaSchema,
    description: '{ zona_horaria, eventos, compromisos, citas_imss }',
  })
  agendaCliente(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @Query() q: QueryModalidadesAgendaDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.agenda({ ...q, cliente_id: id }, u);
  }

  @Get('clientes/:clienteId/modalidades')
  @ApiOperation({
    summary: 'RF-17/20 — Selección, seguimiento y valores históricos separados',
  })
  @ApiOkResponse({
    schema: { ...aplicacionSchema, nullable: true },
    description:
      'Aplicación con modalidades individuales y valores_historicos_compartidos; null si todavía no existe.',
  })
  modalidades(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.findModalidades(id, u);
  }

  @Put('clientes/:clienteId/modalidades')
  @ApiOperation({
    summary: 'RF-17/21 — Registrar, ampliar, retirar o sustituir modalidades',
  })
  @ApiOkResponse({
    schema: aplicacionSchema,
    description:
      'Actualiza las modalidades activas conservando los seguimientos, estados, documentos e información histórica.',
  })
  guardar(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @Body() dto: GuardarModalidadesDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.guardar(id, dto, u);
  }

  @Get('clientes/:clienteId/modalidades/:modalidad')
  @ApiOperation({
    summary:
      'RF-18/20/23/24 — Formulario específico, diagnóstico de referencia y etapa existente',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiOkResponse({
    schema: detalleModalidadSchema,
    description:
      '{ cliente, seguimiento, diagnostico_referencia, etapa_referencia, valores_historicos_compartidos, limitaciones }; no calcula cuotas ni porcentajes.',
  })
  modalidad(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @Param('modalidad') m: string,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.findModalidad(id, m, u);
  }

  @Patch('clientes/:clienteId/modalidades/:modalidad')
  @ApiOperation({
    summary: 'RF-22/24 — Fase, estatus, cita y salario de una sola modalidad',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiOkResponse({
    schema: seguimientoSchema,
    description:
      'Seguimiento individual actualizado. Mantiene intactos los valores de las otras modalidades y los campos históricos compartidos.',
  })
  actualizar(
    @Param('clienteId', ParseUUIDPipe) id: string,
    @Param('modalidad') m: string,
    @Body() dto: ActualizarModalidadDto,
    @CurrentUser() u: UsuarioModalidades,
  ) {
    return this.service.actualizar(id, m, dto, u);
  }

  @Get('clientes/:clienteId/modalidades/:modalidad/documentos')
  @ApiOperation({
    summary:
      'RF-23 — Documentos de una modalidad seleccionada del cliente propio',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiOkResponse({
    schema: documentosModalidadSchema,
    description:
      'Arreglo de metadatos; excluye claves de almacenamiento y documentos generales o de otras modalidades.',
  })
  listarDocumentos(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @CurrentUser() user: UsuarioModalidades,
  ) {
    return this.service.listarDocumentos(clienteId, modalidad, user);
  }

  @Post('clientes/:clienteId/modalidades/:modalidad/documentos')
  @ApiOperation({
    summary:
      'RF-24 — Cargar documento en la etapa de una modalidad seleccionada',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: memoryStorage(),
      limits: { fileSize: LIMITE_DOCUMENTO_MODALIDAD },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['archivo', 'tipo_documento_id'],
      properties: {
        archivo: { type: 'string', format: 'binary' },
        tipo_documento_id: { type: 'integer', minimum: 1, maximum: 32767 },
      },
    },
  })
  @ApiCreatedResponse({
    schema: documentoModalidadSchema,
    description: 'Metadatos del documento creado; sin clave de almacenamiento.',
  })
  @ApiPayloadTooLargeResponse({ description: 'Archivo mayor a 10 MiB.' })
  @ApiServiceUnavailableResponse({
    description:
      'No se pudo confirmar la limpieza tras un fallo de persistencia.',
  })
  cargarDocumento(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @Body() dto: CargarDocumentoModalidadDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: UsuarioModalidades,
  ) {
    return this.service.cargarDocumento(clienteId, modalidad, dto, file, user);
  }

  @Patch('clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId')
  @ApiOperation({
    summary:
      'Editar tipo, nombre, modalidad o archivo de documento no confirmado ni referenciado',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: memoryStorage(),
      limits: { fileSize: LIMITE_DOCUMENTO_MODALIDAD },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        archivo: { type: 'string', format: 'binary' },
        tipo_documento_id: { type: 'integer', minimum: 1, maximum: 32767 },
        nombre_archivo_original: { type: 'string', maxLength: 255 },
        modalidad_destino: { type: 'string', enum: [...MODALIDADES] },
      },
    },
  })
  @ApiOkResponse({
    schema: documentoModalidadSchema,
    description: 'Metadatos actualizados; sin clave de almacenamiento.',
  })
  @ApiPayloadTooLargeResponse({ description: 'Archivo mayor a 10 MiB.' })
  editarDocumento(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @Body() dto: EditarDocumentoModalidadDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: UsuarioModalidades,
  ) {
    return this.service.editarDocumento(
      clienteId,
      modalidad,
      documentoId,
      dto,
      file,
      user,
    );
  }

  @Delete('clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Eliminar lógicamente un documento de Modalidades',
    description:
      'Conserva registro, archivo y referencias. La operación es idempotente y requiere la migración documental preparada.',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiNoContentResponse({
    description:
      'Documento eliminado lógicamente o ya eliminado; conserva la auditoría original.',
  })
  eliminarDocumento(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @CurrentUser() user: UsuarioModalidades,
  ) {
    return this.service.eliminarDocumento(
      clienteId,
      modalidad,
      documentoId,
      user,
    );
  }

  @Get(
    'clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId/visualizar',
  )
  @ApiOperation({
    summary: 'Visualizar PDF o imagen del cliente propio; Word se descarga',
  })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiOkResponse({
    description:
      'Contenido binario privado; PDF o imagen en línea, Word como adjunto.',
    content: {
      'application/octet-stream': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'No se pudo recuperar el archivo del almacenamiento.',
  })
  visualizarDocumento(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @CurrentUser() user: UsuarioModalidades,
    @Res() response: Response,
  ) {
    return this.entregarDocumento(
      clienteId,
      modalidad,
      documentoId,
      user,
      response,
      true,
    );
  }

  @Get(
    'clientes/:clienteId/modalidades/:modalidad/documentos/:documentoId/descargar',
  )
  @ApiOperation({ summary: 'Descargar documento del cliente propio' })
  @ApiParam({ name: 'modalidad', enum: [...MODALIDADES] })
  @ApiOkResponse({
    description: 'Contenido binario privado como adjunto.',
    content: {
      'application/octet-stream': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'No se pudo recuperar el archivo del almacenamiento.',
  })
  descargarDocumento(
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('modalidad') modalidad: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @CurrentUser() user: UsuarioModalidades,
    @Res() response: Response,
  ) {
    return this.entregarDocumento(
      clienteId,
      modalidad,
      documentoId,
      user,
      response,
      false,
    );
  }

  private async entregarDocumento(
    clienteId: string,
    modalidad: string,
    documentoId: string,
    user: UsuarioModalidades,
    response: Response,
    visualizar: boolean,
  ) {
    const { file, filename, contentType } = await this.service.obtenerDocumento(
      clienteId,
      modalidad,
      documentoId,
      user,
    );
    const inline =
      visualizar &&
      ['application/pdf', 'image/jpeg', 'image/png'].includes(contentType);
    response.setHeader('Content-Type', contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (character) => '%' + character.charCodeAt(0).toString(16))}`,
    );
    await pipeline(file.stream, response);
  }
}
