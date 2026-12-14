import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiPayloadTooLargeResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser as CurrentUserDecorator } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { CurrentUser } from '../gestion-auxiliares/gestion-auxiliares.service';
import { CreateEnvioDto } from './dto/create-envio.dto';
import { UpdateEnvioDto } from './dto/update-envio.dto';
import { GestionDocumentalService } from './gestion-documental.service';
import { CargarDocumentoDto, MetadatosDocumentoDto, QueryDocumentosDto } from './dto/documento-expediente.dto';
import { LIMITE_DOCUMENTO } from './documento-expediente.validator';

@Controller('gestion/documental')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiTags('Gestión documental')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT requerido.' })
@ApiForbiddenResponse({ description: 'Rol sin permiso o auxiliar sin asignación activa.' })
@ApiNotFoundResponse({ description: 'Recurso inexistente o fuera del alcance.' })
@ApiBadRequestResponse({ description: 'DTO, tipo de documento o archivo inválido.' })
@ApiConflictResponse({ description: 'Estado, referencia documental o asociación incompatible.' })
export class GestionDocumentalController {
  constructor(private readonly service: GestionDocumentalService) {}

  @Get('tareas') @Roles('auxiliar administrativo')
  findTareas(@CurrentUserDecorator() user: CurrentUser) { return this.service.findTareas(user); }

  @Get('clientes/:clienteId/expediente') @Roles('asesor', 'auxiliar administrativo')
  @ApiParam({ name: 'clienteId', format: 'uuid', description: 'UUID del cliente autorizado.' })
  @ApiOperation({ summary: 'Consultar expediente autorizado', description: 'Solo el asesor propietario recibe fechas institucionales de Proceso Final, agrupadas por etapa. El auxiliar asignado no recibe ese campo.' })
  @ApiOkResponse({ description: 'Expediente del cliente y sus documentos. Las fechas civiles se serializan a medianoche UTC.', schema: { type: 'object', required: ['id', 'nombre', 'apellido_paterno', 'apellido_materno', 'asesor_id', 'documentos_clientes'], properties: {
    id: { type: 'string', format: 'uuid' }, nombre: { type: 'string' }, apellido_paterno: { type: 'string' }, apellido_materno: { type: 'string', nullable: true }, asesor_id: { type: 'string', format: 'uuid', nullable: true },
    documentos_clientes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, tipo_documento_id: { type: 'integer' }, nombre_archivo_original: { type: 'string', nullable: true }, mime_type: { type: 'string', nullable: true }, estatus: { type: 'string', nullable: true }, fecha_carga: { type: 'string', format: 'date-time' }, observaciones: { type: 'string', nullable: true }, tipo_documento: { type: 'object', properties: { nombre: { type: 'string' } } } } } },
    fechas_institucionales: { type: 'array', description: 'Solo asesor; vacío cuando no hay datos institucionales en etapas 8 a 14.', items: { type: 'object', required: ['etapa_tramite_id', 'etapa', 'fecha_solicitud', 'fecha_resolucion'], properties: { etapa_tramite_id: { type: 'string', format: 'uuid' }, etapa: { type: 'object', properties: { numero_paso: { type: 'integer' }, nombre: { type: 'string' } } }, fecha_solicitud: { type: 'string', format: 'date-time', nullable: true }, fecha_resolucion: { type: 'string', format: 'date-time', nullable: true } } } },
  } } })
  findExpediente(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.findExpediente(clienteId, user); }

  @Get('clientes/:clienteId/datos-institucionales') @Roles('asesor', 'auxiliar administrativo')
  @ApiParam({ name: 'clienteId', format: 'uuid', description: 'UUID del cliente autorizado.' })
  @ApiOperation({ summary: 'RF-05/27 — Consultar datos institucionales del cliente', description: 'Solo lectura. Asesor propietario o auxiliar con asignación activa. Las fechas civiles se serializan a medianoche UTC; los estados se devuelven tal como están almacenados (por ejemplo, requiere_validar).' })
  @ApiOkResponse({ description: 'Datos institucionales consolidados; los campos sin dato se devuelven como null.', schema: { type: 'object', required: ['cliente_id', 'regimen', 'primer_alta_imss', 'ultima_baja_laboral', 'conservacion_derechos', 'cita_imss', 'semanas'], properties: {
    cliente_id: { type: 'string', format: 'uuid' },
    regimen: { type: 'object', nullable: true, properties: { id: { type: 'integer' }, nombre: { type: 'string' } } },
    primer_alta_imss: { type: 'string', format: 'date-time', nullable: true },
    ultima_baja_laboral: { type: 'object', properties: { fecha: { type: 'string', format: 'date-time', nullable: true }, ultimo_patron: { type: 'string', nullable: true } } },
    conservacion_derechos: { type: 'object', properties: { fecha_vencimiento: { type: 'string', format: 'date-time', nullable: true }, tiene_conservacion_derechos: { type: 'string', nullable: true }, dentro_de_conservacion: { type: 'string', nullable: true } } },
    cita_imss: { type: 'object', properties: { subdelegacion: { type: 'string', nullable: true }, fecha: { type: 'string', format: 'date-time', nullable: true } } },
    semanas: { type: 'object', properties: { a_recuperar: { type: 'integer', nullable: true }, efectivas_pension: { type: 'integer', nullable: true }, imss_reconocidas: { type: 'integer', nullable: true } } },
  } } })
  findDatosInstitucionales(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.findDatosInstitucionales(clienteId, user); }

  @Get('clientes/:clienteId/documentos') @Roles('asesor', 'auxiliar administrativo')
  @ApiOperation({ summary: 'RF-27 — Expediente autorizado; filtro opcional por etapa existente' })
  @ApiOkResponse({ description: 'Metadatos, etapa_tramite_id, general y modalidad verificable; sin archivo_path.' })
  findDocumentos(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUserDecorator() user: CurrentUser, @Query() query: QueryDocumentosDto) { return this.service.findDocumentos(clienteId, user, query); }

  @Get('clientes/:clienteId/envios') @Roles('asesor', 'auxiliar administrativo')
  @ApiParam({ name: 'clienteId', format: 'uuid', description: 'UUID del cliente autorizado.' })
  @ApiOperation({ summary: 'Consultar envíos documentales del cliente', description: 'Arreglo independiente de las tareas; incluye envíos con tarea_id nulo. Devuelve la última versión de cada envío, sin archivo_path.' })
  @ApiOkResponse({ description: 'Envíos del cliente ordenados por actualización descendente; cada uno con su última versión.' })
  findEnvios(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.findEnvios(clienteId, user); }

  @Post('clientes/:clienteId/documentos') @Roles('asesor')
  @ApiOperation({ summary: 'RF-28 — Incorporar documento general o de modalidad seleccionada' })
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: LIMITE_DOCUMENTO } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['archivo', 'tipo_documento_id'], properties: { archivo: { type: 'string', format: 'binary' }, tipo_documento_id: { type: 'integer' }, etapa_tramite_id: { type: 'string', format: 'uuid' }, observaciones: { type: 'string', maxLength: 4000 }, numero_referencia: { type: 'string', description: 'Ignorado: el folio AA-MM-NNN lo genera el servidor.', maxLength: 200 } } } })
  @ApiCreatedResponse({ description: 'Metadatos del documento creado, sin rutas internas.' })
  @ApiPayloadTooLargeResponse({ description: 'Máximo 10 MiB.' })
  cargarDocumento(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Body() dto: CargarDocumentoDto, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUserDecorator() user: CurrentUser) { return this.service.cargarDocumento(clienteId, dto, file, user); }

  @Patch('documentos/:documentoId') @Roles('asesor')
  @ApiOperation({ summary: 'Metadatos de documentos no confirmados ni referenciados; no reemplaza archivos' })
  @ApiOkResponse({ description: 'Metadatos actualizados; solo observaciones y numero_referencia.' })
  actualizarMetadatos(@Param('documentoId', ParseUUIDPipe) id: string, @Body() dto: MetadatosDocumentoDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.actualizarMetadatos(id, dto, user); }

  @Delete('documentos/:documentoId') @Roles('asesor') @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar documento no confirmado ni referenciado del expediente propio', description: 'El registro se elimina en PostgreSQL. El archivo se conserva para conciliación por posibles referencias concurrentes.' })
  @ApiNoContentResponse({ description: 'Registro eliminado; archivo conservado para conciliación.' })
  @ApiServiceUnavailableResponse({ description: 'No se pudo confirmar el resultado de la operación; requiere conciliación.' })
  eliminarDocumento(@Param('documentoId', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.eliminarDocumento(id, user); }

  @Get('documentos/:documentoId/visualizar') @Roles('asesor', 'auxiliar administrativo')
  @ApiOperation({ summary: 'RF-27 — Visualizar PDF/imagen; Word se descarga' })
  @ApiOkResponse({ description: 'Contenido binario con MIME y nombre original.' })
  visualizarDocumento(@Param('documentoId', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser, @Res() response: Response) { return this.entregarDocumento(id, user, response, true); }

  @Get('documentos/:documentoId/descargar') @Roles('asesor', 'auxiliar administrativo')
  @ApiOperation({ summary: 'RF-27 — Descargar documento del expediente autorizado' })
  @ApiOkResponse({ description: 'Contenido binario; Content-Disposition attachment.' })
  descargarDocumento(@Param('documentoId', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser, @Res() response: Response) { return this.entregarDocumento(id, user, response, false); }

  private async entregarDocumento(id: string, user: CurrentUser, response: Response, visualizar: boolean) {
    const { file, filename, contentType } = await this.service.obtenerDocumento(id, user);
    const inline = visualizar && ['application/pdf', 'image/jpeg', 'image/png'].includes(contentType);
    response.setHeader('Content-Type', contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`);
    await pipeline(file.stream, response);
  }

  @Post('envios') @Roles('auxiliar administrativo')
  createEnvio(@Body() dto: CreateEnvioDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.createEnvio(dto, user); }

  @Patch('envios/:id') @Roles('auxiliar administrativo')
  @ApiOperation({ summary: 'Actualizar metadatos de un envío propio sin crear una versión documental' })
  @ApiOkResponse({ description: 'Metadatos actualizados, sin rutas de almacenamiento.' })
  updateEnvio(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEnvioDto, @CurrentUserDecorator() user: CurrentUser) { return this.service.updateEnvio(id, dto, user); }

  @Post('envios/:id/versiones') @Roles('auxiliar administrativo')
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['archivo'], properties: { archivo: { type: 'string', format: 'binary' } } } })
  addVersion(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUserDecorator() user: CurrentUser) {
    if (!file) throw new BadRequestException('Se requiere un archivo');
    return this.service.addVersion(id, file, user);
  }

  @Get('envios/:id/versiones') @Roles('asesor', 'auxiliar administrativo')
  findVersiones(@Param('id', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser) { return this.service.findVersiones(id, user); }

  @Get('versiones/:id/descargar') @Roles('asesor', 'auxiliar administrativo')
  async download(@Param('id', ParseUUIDPipe) id: string, @CurrentUserDecorator() user: CurrentUser, @Res() response: Response) {
    const { file, filename, contentType } = await this.service.downloadVersion(id, user);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    file.stream.pipe(response);
  }
}
