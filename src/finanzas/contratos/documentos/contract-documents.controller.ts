import { ApiTags, ApiBearerAuth, ApiConsumes, ApiBody } from '@nestjs/swagger';
import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { RolesGuard } from '../../../roles/guards/roles.guard';
import { Roles } from '../../../roles/decorators/roles.decorator';
import { UploadedEvidenceFile } from '../../evidencias/evidence-file.validator';
import { ContractDocumentsService } from './contract-documents.service';
class RetireContractDocumentDto {
  @IsString() @MaxLength(1000) motivo: string;
}
class UploadContractDocumentDto {
  @IsUUID() solicitud_id: string;
  @IsOptional() @IsUUID() sustituye_id?: string;
  @IsOptional() @IsIn(['true']) eliminar_original?: string;
  // Accepted for clients still sending the previous multipart field.
  @IsOptional() @IsIn(['true']) auxiliar?: string;
  @IsOptional() @IsString() @MaxLength(1000) motivo?: string;
}
@ApiTags('Documentos contractuales')
@ApiBearerAuth('jwt')
@Controller('finanzas/contratos/:contratoId/documentos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('administrador', 'administrador financiero', 'asesor')
export class ContractDocumentsController {
  constructor(private readonly service: ContractDocumentsService) {}
  @Get() list(
    @Param('contratoId', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    return this.service.list(id, user);
  }
  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['solicitud_id', 'file'],
      properties: {
        solicitud_id: { type: 'string', format: 'uuid' },
        sustituye_id: { type: 'string', format: 'uuid' },
        motivo: { type: 'string', maxLength: 1000 },
        eliminar_original: { type: 'string', enum: ['true'] },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10485760, files: 1, fields: 5, parts: 6 },
    }),
  )
  upload(
    @Param('contratoId', ParseUUIDPipe) id: string,
    @Body() dto: UploadContractDocumentDto,
    @UploadedFile() file: UploadedEvidenceFile | undefined,
    @CurrentUser() user: any,
  ) {
    if ((dto.sustituye_id != null) !== (dto.motivo != null)) {
      throw new BadRequestException('Indica el documento sustituido y el motivo');
    }
    if (dto.sustituye_id && dto.motivo != null) {
      if (dto.eliminar_original !== 'true') {
        throw new ConflictException('La sustitución requiere confirmar el borrado irreversible del original');
      }
      return this.service.upload(id, dto.solicitud_id, file, user,
        { id: dto.sustituye_id, reason: dto.motivo });
    }
    return this.service.upload(id, dto.solicitud_id, file, user);
  }
  @Patch(':id/retirar')
  legacyRetirement() {
    throw new ConflictException('Actualiza la aplicación para confirmar la eliminación permanente');
  }

  @Patch(':id/eliminar')
  eliminate(
    @Param('contratoId', ParseUUIDPipe) id: string,
    @Param('id', ParseUUIDPipe) documentId: string,
    @Body() dto: RetireContractDocumentDto,
    @CurrentUser() user: any,
  ) {
    return this.service.eliminate(id, documentId, dto.motivo, user);
  }

  @Get(':id/archivo')
  async download(
    @Param('contratoId', ParseUUIDPipe) contractId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.service.download(contractId, id, user);
    response.setHeader('Content-Type', file.mime);
    response.setHeader('Content-Length', file.bytes.length);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="documento"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    return new StreamableFile(file.bytes);
  }
}
