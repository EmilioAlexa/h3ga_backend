import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiBadRequestResponse, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiPayloadTooLargeResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { CurrentUser as User } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { CurrentUser } from '../gestion-auxiliares/gestion-auxiliares.service';
import { BajaSolicitudDto, CambiarServicioDto, CrearAlertaDto, CrearSolicitudDto, CrearSolicitudPersonalizadaDto, DocumentoSolicitudDto, EliminarDocumentoSolicitudDto, QuerySolicitudesDto, SeguimientoDto, VincularDocumentoDto } from './dto/servicios-complementarios.dto';
import { LIMITE_DOCUMENTO } from '../gestion-documental/documento-expediente.validator';
import { ServiciosComplementariosService } from './servicios-complementarios.service';

@Controller('gestion/servicios-complementarios')
@UseGuards(JwtAuthGuard, RolesGuard) @Roles('asesor')
@ApiTags('Servicios complementarios') @ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT requerido o inválido.' })
@ApiForbiddenResponse({ description: 'Rol sin permiso.' })
@ApiNotFoundResponse({ description: 'Recurso inexistente o fuera del alcance.' })
@ApiBadRequestResponse({ description: 'Entrada, fecha, servicio o confirmación inválidos.' })
@ApiConflictResponse({ description: 'Exclusividad, historial o catálogo incompatible.' })
export class ServiciosComplementariosController {
  constructor(private readonly service: ServiciosComplementariosService) {}
  @Get('catalogos') @ApiOperation({ summary: 'RF-41/49: servicios y estados reconocidos' })
  catalogos(@User() u: CurrentUser) { return this.service.catalogos(u); }
  @Get('clientes-disponibles') @ApiOperation({ summary: 'RF-40/47: clientes propios sin solicitud activa' })
  disponibles(@Query() q: QuerySolicitudesDto, @User() u: CurrentUser) { return this.service.disponibles(u, q); }
  @Get('solicitudes') @ApiOperation({ summary: 'RF-44: listado paginado y filtrado' })
  listar(@Query() q: QuerySolicitudesDto, @User() u: CurrentUser) { return this.service.listar(q, u); }
  @Post('solicitudes') @ApiOperation({ summary: 'RF-40/47: crear solicitud' })
  crear(@Body() dto: CrearSolicitudDto, @User() u: CurrentUser) { return this.service.crear(dto, u); }
  @Post('solicitudes/servicio-personalizado') @ApiOperation({ summary: 'RF-42: registrar servicio personalizado y solicitud atómicamente' })
  crearPersonalizado(@Body() dto: CrearSolicitudPersonalizadaDto, @User() u: CurrentUser) { return this.service.crearPersonalizado(dto, u); }
  @Get('solicitudes/:id') @ApiOperation({ summary: 'RF-43/44: detalle' })
  @ApiOkResponse({ description: 'Solicitud con historial cronológico. Cada evento conserva las observaciones de esa actualización; null indica que no había texto.', schema: { example: { id: '11111111-1111-4111-8111-111111111111', observaciones: 'Documentación recibida', historial: [{ id: '22222222-2222-4222-8222-222222222222', estatus_anterior_id: 2, estatus_nuevo_id: 3, observaciones: 'Documentación recibida', cambiado_por: '33333333-3333-4333-8333-333333333333', fecha_cambio: '2026-12-15T12:00:00.000Z' }] } } })
  detalle(@Param('id', ParseUUIDPipe) id: string, @User() u: CurrentUser) { return this.service.detalle(id, u); }
  @Patch('solicitudes/:id/seguimiento') @ApiOperation({ summary: 'RF-45/49/53: actualizar seguimiento', description: 'Un cambio de estado o de observaciones agrega un único evento al historial, con una copia del texto vigente. Repetir los mismos valores no agrega eventos.' })
  seguimiento(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SeguimientoDto, @User() u: CurrentUser) { return this.service.seguimiento(id, dto, u); }
  @Post('solicitudes/:id/cambio-servicio') @HttpCode(200) @ApiOperation({ summary: 'RF-48: cambiar servicio con confirmación', description: 'La interfaz debe mostrar: ¿Deseas cambiar el servicio complementario? Esta acción reiniciará la información de seguimiento del servicio actual. Los documentos almacenados en el expediente digital del cliente se conservarán y no serán eliminados. Cancelar no debe enviar la operación; confirmar requiere confirmar: true.' })
  cambiar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CambiarServicioDto, @User() u: CurrentUser) { return this.service.cambiar(id, dto, u); }
  @Patch('solicitudes/:id/baja') @ApiOperation({ summary: 'RF-46: baja del seguimiento activo', description: 'Advertir que el cliente dejará el seguimiento activo. Requiere confirmar: true y conserva su expediente e historial.' })
  @ApiOkResponse({ description: 'Trámite cancelado con último avance y relaciones conservadas.' })
  baja(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BajaSolicitudDto, @User() u: CurrentUser) { return this.service.baja(id, dto, u); }
  @Get('solicitudes/:id/documentos') @ApiOperation({ summary: 'RF-50: documentos vinculados', description: 'Devuelve vínculos con su documento activo. id es el vínculo y documento.id identifica el registro documental.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Arreglo de vínculos documentales activos.', schema: { example: [{ id: 'eaa2c9b6-a679-4f3c-9eb4-8eabbb4ce609', creado_el: '2026-12-15T12:00:00.000Z', documento: { id: '15aa9d99-53b8-456d-8998-fad88b4f69e7', cliente_id: '4c77bd38-7e09-4e2d-9882-a2599c2e7d45', tipo_documento_id: 1, nombre_archivo_original: 'archivo.pdf', mime_type: 'application/pdf', estatus: 'por_confirmar', numero_referencia: '26-12-001', fecha_carga: '2026-12-15T12:00:00.000Z', observaciones: null, tipo_documento: { nombre: 'Acta de nacimiento certificada' } } }] } })
  documentos(@Param('id', ParseUUIDPipe) id: string, @User() u: CurrentUser) { return this.service.documentos(id, u); }
  @Post('solicitudes/:id/documentos') @ApiOperation({ summary: 'RF-50: vincular documento existente del expediente' })
  vincular(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VincularDocumentoDto, @User() u: CurrentUser) { return this.service.vincular(id, dto.documento_id, u); }
  @Post('solicitudes/:id/documentos/subir')
  @ApiOperation({ summary: 'RF-50: cargar al expediente y vincular a la solicitud' })
  @ApiParam({ name: 'id', format: 'uuid' }) @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['tipo_documento_id', 'cliente_id', 'archivo'], properties: { tipo_documento_id: { type: 'integer', example: 1 }, cliente_id: { type: 'string', format: 'uuid' }, archivo: { type: 'string', format: 'binary' } } } })
  @ApiCreatedResponse({ description: 'Vínculo creado y documento registrado. id es el vínculo; documento.id es el documento.', schema: { example: { id: 'eaa2c9b6-a679-4f3c-9eb4-8eabbb4ce609', creado_el: '2026-12-15T12:00:00.000Z', documento: { id: '15aa9d99-53b8-456d-8998-fad88b4f69e7', cliente_id: '4c77bd38-7e09-4e2d-9882-a2599c2e7d45', tipo_documento_id: 1, nombre_archivo_original: 'archivo.pdf', mime_type: 'application/pdf', estatus: 'por_confirmar', numero_referencia: '26-12-001', fecha_carga: '2026-12-15T12:00:00.000Z', observaciones: null, tipo_documento: { nombre: 'Acta de nacimiento certificada' } } } } }) @ApiPayloadTooLargeResponse({ description: 'Máximo 10 MiB' })
  @ApiServiceUnavailableResponse({ description: 'No se pudo confirmar la limpieza del archivo nuevo' })
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: LIMITE_DOCUMENTO } }))
  subirDocumento(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DocumentoSolicitudDto, @UploadedFile() archivo: Express.Multer.File | undefined, @User() u: CurrentUser) { return this.service.subirDocumento(id, dto, archivo, u); }
  @Patch('solicitudes/:id/documentos/:documentoId')
  @ApiOperation({ summary: 'RF-50: cambiar tipo y, opcionalmente, reemplazar archivo no protegido' })
  @ApiParam({ name: 'id', format: 'uuid' }) @ApiParam({ name: 'documentoId', format: 'uuid' }) @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['tipo_documento_id', 'cliente_id'], properties: { tipo_documento_id: { type: 'integer', example: 1 }, cliente_id: { type: 'string', format: 'uuid' }, archivo: { type: 'string', format: 'binary' } } } })
  @ApiOkResponse({ description: 'Metadatos públicos del documento actualizado, sin clave de almacenamiento. Si falla la limpieza del archivo anterior, incluye limpieza_archivo_anterior_pendiente: true.', schema: { example: { id: '15aa9d99-53b8-456d-8998-fad88b4f69e7', cliente_id: '4c77bd38-7e09-4e2d-9882-a2599c2e7d45', tipo_documento_id: 1, nombre_archivo_original: 'archivo.pdf', mime_type: 'application/pdf', estatus: 'por_confirmar', numero_referencia: '26-12-001', fecha_carga: '2026-12-15T12:00:00.000Z', observaciones: null, tipo_documento: { nombre: 'Acta de nacimiento certificada' } } } }) @ApiPayloadTooLargeResponse({ description: 'Máximo 10 MiB' })
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: LIMITE_DOCUMENTO } }))
  editarDocumento(@Param('id', ParseUUIDPipe) id: string, @Param('documentoId', ParseUUIDPipe) doc: string, @Body() dto: DocumentoSolicitudDto, @UploadedFile() archivo: Express.Multer.File | undefined, @User() u: CurrentUser) { return this.service.editarDocumento(id, doc, dto, archivo, u); }
  @Delete('solicitudes/:id/documentos/:documentoId/eliminar') @HttpCode(204)
  @ApiOperation({ summary: 'RF-50: eliminación definitiva de un documento', description: 'Requiere confirmación. Elimina el vínculo, el registro documental y el archivo físico. Si el proveedor o la persistencia fallan, responde 503 y permite reintentar.' })
  @ApiParam({ name: 'id', format: 'uuid' }) @ApiParam({ name: 'documentoId', format: 'uuid' })
  @ApiBody({ type: EliminarDocumentoSolicitudDto, examples: { confirmar: { value: { confirmar: true } } } }) @ApiNoContentResponse({ description: 'Vínculo, registro y archivo físico eliminados.' }) @ApiServiceUnavailableResponse({ description: 'Eliminación física o persistencia final no confirmada; se puede reintentar.' })
  eliminarDocumento(@Param('id', ParseUUIDPipe) id: string, @Param('documentoId', ParseUUIDPipe) doc: string, @Body() dto: EliminarDocumentoSolicitudDto, @User() u: CurrentUser) { return this.service.eliminarDocumento(id, doc, dto, u); }
  @Delete('solicitudes/:id/documentos/:documentoId') @HttpCode(204) @ApiOperation({ summary: 'RF-50: desvincular sin eliminar el documento' })
  desvincular(@Param('id', ParseUUIDPipe) id: string, @Param('documentoId', ParseUUIDPipe) doc: string, @User() u: CurrentUser) { return this.service.desvincular(id, doc, u); }
  @Get('solicitudes/:id/documentos/:documentoId/descargar') @ApiOperation({ summary: 'RF-50: descargar documento vinculado' })
  async descargar(@Param('id', ParseUUIDPipe) id: string, @Param('documentoId', ParseUUIDPipe) doc: string, @User() u: CurrentUser, @Res() response: Response) {
    const { file, filename, contentType } = await this.service.descargar(id, doc, u);
    response.setHeader('Content-Type', contentType); response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`);
    await pipeline(file.stream, response);
  }
  @Get('solicitudes/:id/agenda') @ApiOperation({ summary: 'RF-51: eventos relacionados mediante avisos' })
  agenda(@Param('id', ParseUUIDPipe) id: string, @User() u: CurrentUser) { return this.service.agenda(id, u); }
  @Post('solicitudes/:id/alertas') @ApiOperation({ summary: 'RF-52: registrar alerta y actividad vinculadas', description: 'Registra una cita obligatoria con hora. La hora se acepta en formato 24 horas HH:mm o HH:mm:ss y se devuelve normalizada como HH:mm:ss.' })
  @ApiCreatedResponse({ description: 'Vínculo creado con evento y aviso.', schema: { example: { id: '11111111-1111-4111-8111-111111111111', aviso: { id: '22222222-2222-4222-8222-222222222222', tipo: 'tramite', fecha_alerta: '2026-12-18T05:00:00.000Z', atendido: false, eventos_agenda: { id: '33333333-3333-4333-8333-333333333333', fecha: '2026-12-18T00:00:00.000Z', hora: '10:30:00', motivo: 'Revisión de documentos', estatus: 'pendiente' } } } } })
  @ApiBadRequestResponse({ description: 'Hora ausente, nula, vacía o inválida; fecha o motivo inválidos.' })
  alerta(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CrearAlertaDto, @User() u: CurrentUser) { return this.service.alerta(id, dto, u); }
}
