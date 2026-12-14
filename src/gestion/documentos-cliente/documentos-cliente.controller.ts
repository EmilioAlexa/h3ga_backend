import { Controller, Get, Param, ParseUUIDPipe, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DocumentosClienteService } from './documentos-cliente.service';
import { DocumentoClienteRespuesta, TipoDocumentoRespuesta } from './dto/documento-cliente-respuesta.dto';

// Lectura de los documentos del cliente y catálogo de tipos de documento, con las rutas del módulo de documentos de Isaac
// (el frontend de Isaac las usa tal cual). Leen el asesor dueño, el auxiliar con autorización activa y el administrador; el
// administrador financiero no tiene acceso (403). Los documentos que sube gestión documental (/gestion/documental) son los
// mismos de la tabla y también salen aquí.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo', 'administrador')
@ApiTags('Gestión — Documentos del cliente')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Rol sin acceso (administrador financiero).' })
export class DocumentosClienteController {
  constructor(private readonly service: DocumentosClienteService) {}

  @Get('clientes/:clienteId/documentos')
  @ApiOperation({ summary: 'Listar los documentos del cliente', description: 'Arreglo plano ordenado por fecha de carga e id. Sin archivo_path.' })
  @ApiOkResponse({ type: DocumentoClienteRespuesta, isArray: true })
  @ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
  listar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<DocumentoClienteRespuesta[]> {
    return this.service.listar(usuario, clienteId);
  }

  @Get('clientes/:clienteId/documentos/:documentoId')
  @ApiOperation({ summary: 'Obtener los datos de un documento' })
  @ApiOkResponse({ type: DocumentoClienteRespuesta })
  @ApiNotFoundResponse({ description: 'El cliente o el documento no existen, o el documento es de otro cliente.' })
  obtener(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
  ): Promise<DocumentoClienteRespuesta> {
    return this.service.obtener(usuario, clienteId, documentoId);
  }

  @Get('clientes/:clienteId/documentos/:documentoId/descargar')
  @ApiOperation({ summary: 'Descargar el archivo de un documento', description: 'Adjunto con el nombre original; se puede descargar el de un cliente pausado.' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ description: 'El archivo.' })
  @ApiNotFoundResponse({ description: 'El cliente o el documento no existen, o el archivo no está disponible en el almacenamiento.' })
  async descargar(
    @CurrentUser() usuario: UsuarioClientes,
    @Param('clienteId') clienteId: string,
    @Param('documentoId', ParseUUIDPipe) documentoId: string,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<StreamableFile> {
    const { archivo, nombre, tipo } = await this.service.descargar(usuario, clienteId, documentoId);
    respuesta.setHeader('X-Content-Type-Options', 'nosniff');
    respuesta.setHeader('Cache-Control', 'private, no-store');
    const codificado = encodeURIComponent(nombre).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    return new StreamableFile(archivo.stream as never, {
      type: tipo,
      disposition: `attachment; filename*=UTF-8''${codificado}`,
      length: archivo.buffer.length,
    });
  }

  @Get('catalogos/tipos-documento')
  @ApiOperation({ summary: 'Listar los tipos de documento', description: 'Catálogo seleccionable: los 47 documentos de la matriz documental por grupo y en el orden del Excel (los tipos antiguos ocultos no aparecen).' })
  @ApiOkResponse({ type: TipoDocumentoRespuesta, isArray: true })
  listarTiposDocumento(): Promise<TipoDocumentoRespuesta[]> {
    return this.service.listarTiposDocumento();
  }
}
