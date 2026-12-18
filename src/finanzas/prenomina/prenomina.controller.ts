import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { CreatePrenominaDto } from './dto/create-prenomina.dto';
import { QueryPrenominasDto } from './dto/query-prenominas.dto';
import { UpdatePrenominaObservacionesDto } from './dto/update-prenomina-observaciones.dto';
import { PrenominasService } from './prenomina.service';

type AuthUser = { id: string; activo: boolean; roles: { nombre: string } };

@Controller('finanzas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('administrador', 'administrador financiero')
@ApiTags('Finanzas — Prenómina')
@ApiBearerAuth('jwt')
export class PrenominasController {
  constructor(private readonly prenominas: PrenominasService) {}

  @Get('prenominas')
  @ApiOperation({ summary: 'Consultar prenóminas con filtros de corte, estado y receptor' })
  @ApiOkResponse({ description: 'Lista paginada de prenóminas y concentrados por receptor.' })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'Solo administración puede consultar prenóminas.' })
  findAll(@Query() query: QueryPrenominasDto, @CurrentUser() user: AuthUser) {
    return this.prenominas.findAll(query, user);
  }

  @Get('cortes/:corteId/prenomina/preparacion')
  @ApiOperation({ summary: 'Previsualizar comisiones personales del corte para prenómina' })
  @ApiOkResponse({ description: 'Movimientos elegibles agrupados por concepto y receptor; Referidor se distingue por receptor_cliente_id aunque dos clientes tengan el mismo nombre.' })
  @ApiNotFoundResponse({ description: 'No se encontró el corte.' })
  @ApiConflictResponse({ description: 'El corte tiene una comisión sin receptor identificable.' })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'Solo administración puede revisar prenómina.' })
  preview(@Param('corteId', ParseUUIDPipe) corteId: string, @CurrentUser() user: AuthUser) {
    return this.prenominas.preview(corteId, user);
  }

  @Post('cortes/:corteId/prenomina/generar')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generar una prenómina a partir de un corte financiero' })
  @ApiCreatedResponse({ description: 'Concentrado por receptor y relaciones de comisiones creados en una transacción.' })
  @ApiConflictResponse({ description: 'El corte ya tiene prenómina, fue cancelado o cambiaron comisiones elegibles.' })
  @ApiNotFoundResponse({ description: 'No se encontró el corte.' })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'Solo administración puede generar prenómina.' })
  generate(
    @Param('corteId', ParseUUIDPipe) corteId: string,
    @Body() dto: CreatePrenominaDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.prenominas.generate(corteId, dto, user);
  }

  @Get('prenominas/:id')
  @ApiOperation({ summary: 'Consultar prenómina, receptores y movimientos origen' })
  @ApiOkResponse({ description: 'Prenómina con pagos y contratos que originan cada comisión.' })
  @ApiNotFoundResponse({ description: 'No se encontró la prenómina.' })
  @ApiUnauthorizedResponse({ description: 'Falta un JWT válido.' })
  @ApiForbiddenResponse({ description: 'Solo administración puede consultar prenóminas.' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prenominas.findOne(id, user);
  }

  @Patch('prenominas/:id/generada')
  @ApiOperation({ summary: 'Marcar como Generada una prenómina En preparación' })
  @ApiOkResponse({ description: 'Actualiza el estado del mismo registro de prenómina.' })
  @ApiConflictResponse({ description: 'La prenómina ya cambió de estado.' })
  markGenerated(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prenominas.markGenerated(id, user);
  }

  @Patch('prenominas/:id/cancelar')
  @ApiOperation({ summary: 'Cancelar una prenómina En preparación conservando sus partidas' })
  @ApiOkResponse({ description: 'Actualiza el estado y conserva la prenómina y sus partidas originales.' })
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prenominas.cancel(id, user);
  }

  @Patch('prenominas/:id/reactivar')
  @ApiOperation({ summary: 'Reactivar la misma prenómina Cancelada si sus relaciones siguen vigentes' })
  @ApiOkResponse({ description: 'Devuelve a En preparación la misma prenómina, conservando sus partidas originales.' })
  reactivate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prenominas.reactivate(id, user);
  }

  @Patch('prenominas/:id/observaciones')
  @ApiOperation({ summary: 'Editar observaciones con control optimista de concurrencia' })
  updateObservations(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePrenominaObservacionesDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.prenominas.updateObservations(id, dto, user);
  }
}
