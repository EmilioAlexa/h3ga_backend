import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { QueryProcesoFinalClientesDto } from './dto/query-proceso-final-clientes.dto';
import { UpdateProcesoFinalEtapaDto } from './dto/update-proceso-final-etapa.dto';
import { UpsertProcesoFinalDatosInstitucionalesDto } from './dto/upsert-proceso-final-datos-institucionales.dto';
import { CreateProcesoFinalDocumentoDto } from './dto/create-proceso-final-documento.dto';
import { UpdateProcesoFinalDocumentoDto } from './dto/update-proceso-final-documento.dto';
import { ProcesoFinalService } from './proceso-final.service';
import type { UsuarioProcesoFinal } from './proceso-final.service';
import { ProcesoFinalDocumentosService } from './proceso-final-documentos.service';
import { LIMITE_DOCUMENTO } from '../gestion-documental/documento-expediente.validator';

@Controller('gestion/proceso-final')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor')
@ApiTags('Gestión - Proceso Final')
@ApiBearerAuth('jwt')
export class ProcesoFinalController {
  constructor(private readonly service: ProcesoFinalService, private readonly documentosService: ProcesoFinalDocumentosService) {}

  @Get('clientes')
  findClientes(@Query() query: QueryProcesoFinalClientesDto, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findClientes(query, user);
  }

  @Get('indicadores')
  @ApiOperation({ summary: 'Indicadores generales de Proceso Final del asesor autenticado' })
  findIndicadores(@CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findIndicadores(user);
  }

  @Get('compromisos')
  findCompromisos(@CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findCompromisos(user);
  }

  @Get('clientes/:clienteId')
  findCliente(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findCliente(clienteId, user);
  }

  @Get('clientes/:clienteId/compromisos')
  findCompromisosCliente(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findCompromisosCliente(clienteId, user);
  }

  @Get('clientes/:clienteId/cobranza-final')
  findCobranzaFinal(@Param('clienteId', ParseUUIDPipe) clienteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findCobranzaFinal(clienteId, user);
  }

  @Get('clientes/:clienteId/etapas/:etapaTramiteId')
  findEtapa(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findEtapa(clienteId, etapaTramiteId, user);
  }

  @Patch('clientes/:clienteId/etapas/:etapaTramiteId')
  updateEtapa(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string, @Body() dto: UpdateProcesoFinalEtapaDto, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.updateEtapa(clienteId, etapaTramiteId, dto, user);
  }

  @Get('clientes/:clienteId/etapas/:etapaTramiteId/documentos')
  findDocumentos(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findDocumentos(clienteId, etapaTramiteId, user);
  }

  @Get('clientes/:clienteId/etapas/:etapaTramiteId/datos-institucionales')
  findDatosInstitucionales(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.findDatosInstitucionales(clienteId, etapaTramiteId, user);
  }

  @Put('clientes/:clienteId/etapas/:etapaTramiteId/datos-institucionales')
  upsertDatosInstitucionales(@Param('clienteId', ParseUUIDPipe) clienteId: string, @Param('etapaTramiteId', ParseUUIDPipe) etapaTramiteId: string, @Body() dto: UpsertProcesoFinalDatosInstitucionalesDto, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.service.upsertDatosInstitucionales(clienteId, etapaTramiteId, dto, user);
  }

  @Post('documentos')
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: LIMITE_DOCUMENTO } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir documento de etapa de Proceso Final (F8-F14)' })
  @ApiBody({ schema: { type: 'object', required: ['archivo', 'tipo_documento_id', 'etapa_tramite_id', 'cliente_id'], properties: { archivo: { type: 'string', format: 'binary' }, tipo_documento_id: { type: 'integer' }, etapa_tramite_id: { type: 'string', format: 'uuid' }, cliente_id: { type: 'string', format: 'uuid' } } } })
  createDocumento(@Body() dto: CreateProcesoFinalDocumentoDto, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: UsuarioProcesoFinal) {
    if (!file) throw new BadRequestException('Se requiere un archivo');
    return this.documentosService.create(dto, file, user);
  }

  @Get('documentos/:documentoId')
  @ApiOperation({ summary: 'Consultar documento de Proceso Final por ID' })
  findDocumento(@Param('documentoId', ParseUUIDPipe) documentoId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.documentosService.findOne(documentoId, user);
  }

  @Get('documentos/:documentoId/visualizar')
  @ApiOperation({ summary: 'Visualizar documento de Proceso Final (inline para PDF/imagen)' })
  @ApiOkResponse({ description: 'Contenido binario.' })
  async visualizarDocumento(@Param('documentoId', ParseUUIDPipe) documentoId: string, @CurrentUser() user: UsuarioProcesoFinal, @Res() response: Response) {
    return this.entregarDocumento(documentoId, user, response, true);
  }

  @Get('documentos/:documentoId/descargar')
  @ApiOperation({ summary: 'Descargar documento de Proceso Final' })
  @ApiOkResponse({ description: 'Contenido binario como adjunto.' })
  async descargarDocumento(@Param('documentoId', ParseUUIDPipe) documentoId: string, @CurrentUser() user: UsuarioProcesoFinal, @Res() response: Response) {
    return this.entregarDocumento(documentoId, user, response, false);
  }

  private async entregarDocumento(documentoId: string, user: UsuarioProcesoFinal, response: Response, visualizar: boolean) {
    const { file, filename, contentType } = await this.documentosService.obtenerArchivo(documentoId, user);
    const inline = visualizar && ['application/pdf', 'image/jpeg', 'image/png'].includes(contentType);
    response.setHeader('Content-Type', contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`);
    await pipeline(file.stream, response);
  }

  @Patch('documentos/:documentoId')
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: LIMITE_DOCUMENTO } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Editar documento de Proceso Final (archivo/metadatos; campos opcionales)' })
  @ApiBody({ schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' }, tipo_documento_id: { type: 'integer' }, etapa_tramite_id: { type: 'string', format: 'uuid' }, cliente_id: { type: 'string', format: 'uuid' } } } })
  updateDocumento(@Param('documentoId', ParseUUIDPipe) documentoId: string, @Body() dto: UpdateProcesoFinalDocumentoDto, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.documentosService.update(documentoId, dto, file, user);
  }

  @Delete('documentos/:documentoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar (borrado lógico) documento de Proceso Final' })
  @ApiNoContentResponse({ description: 'Documento eliminado lógicamente.' })
  removeDocumento(@Param('documentoId', ParseUUIDPipe) documentoId: string, @CurrentUser() user: UsuarioProcesoFinal) {
    return this.documentosService.remove(documentoId, user);
  }
}
