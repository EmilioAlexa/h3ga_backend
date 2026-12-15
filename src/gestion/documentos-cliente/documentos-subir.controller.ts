import { BadRequestException, Body, Controller, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DocumentosSubirService } from './documentos-subir.service';
import type { ArchivoSubido } from './documentos-subir.service';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';
import { SubirDocumentoDto } from './dto/subir-documento.dto';
import { SubirArchivoInterceptor } from './subir-archivo.interceptor';

// Subida de un documento del cliente, con la ruta del módulo de documentos de Isaac. La suben el asesor dueño y el auxiliar con
// autorización activa; el administrador y el administrador financiero reciben 403.
@Controller('clientes/:clienteId/documentos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('asesor', 'auxiliar administrativo')
@ApiTags('Gestión — Documentos del cliente')
@ApiBearerAuth('jwt')
@ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
@ApiForbiddenResponse({ description: 'Solo el asesor y el auxiliar suben documentos.' })
@ApiNotFoundResponse({ description: 'El cliente no existe o está fuera del alcance del usuario.' })
export class DocumentosSubirController {
  constructor(private readonly service: DocumentosSubirService) {}

  @Post()
  @UseInterceptors(SubirArchivoInterceptor)
  @ApiOperation({
    summary: 'Subir un documento del cliente (PDF, JPG o PNG, máximo 10 MB)',
    description: 'Nace por_confirmar. Los tipos únicos (acta, CURP, INE, comprobante de domicilio, RFC y constancia de semanas) reemplazan al vigente, salvo que esté confirmado o referenciado (409). Se comprueba la firma real del contenido.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['tipo_documento_id', 'archivo'], properties: { tipo_documento_id: { type: 'integer' }, numero_referencia: { type: 'string', description: 'Ignorado: el folio AA-MM-NNN lo genera el servidor.' }, observaciones: { type: 'string' }, archivo: { type: 'string', format: 'binary' } } } })
  @ApiCreatedResponse({ type: DocumentoClienteRespuesta })
  @ApiBadRequestResponse({ description: 'Falta el archivo, está vacío, pesa más de 10 MB, no es PDF, JPG o PNG, su contenido no corresponde al tipo o el tipo de documento no existe.' })
  @ApiConflictResponse({ description: 'El cliente está pausado o el documento vigente del tipo está confirmado o referenciado.' })
  subir(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: SubirDocumentoDto, @UploadedFile() archivo?: ArchivoSubido): Promise<DocumentoClienteRespuesta> {
    if (!archivo) throw new BadRequestException('Falta el archivo (campo "archivo").');
    return this.service.subir(usuario, clienteId, dto, archivo);
  }
}
