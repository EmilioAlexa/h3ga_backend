import { Body, Controller, Get, Inject, Param, Put, Type, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import type { UsuarioClientes } from '../clientes/acceso-cliente';
import { DiagnosticoListasService } from './diagnostico-listas.service';
import { ReemplazarListaDto } from './dto/reemplazar-lista.dto';
import { DefLista, LISTAS_F1 } from './listas-f1';

// Un controlador por lista con la ruta fija de Isaac (clientes/:clienteId/diagnostico/<clave>): GET y PUT que reemplaza la lista
// completa. Se generan de la lista blanca de definiciones, así que la clave nunca viene de la petición ni compite con otras rutas
// de /diagnostico/…. Solo el asesor dueño.
function crearControlador(def: DefLista): Type<unknown> {
  @Controller(`clientes/:clienteId/diagnostico/${def.clave}`)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('asesor')
  @ApiTags('Gestión — Diagnóstico especializado (F1): listas')
  @ApiBearerAuth('jwt')
  @ApiUnauthorizedResponse({ description: 'JWT ausente, inválido, expirado o usuario inactivo.' })
  @ApiForbiddenResponse({ description: 'Solo el asesor accede al F1.' })
  @ApiNotFoundResponse({ description: 'El cliente no existe o no es del asesor.' })
  class ListaF1Controller {
    constructor(@Inject(DiagnosticoListasService) private readonly service: DiagnosticoListasService) {}

    @Get()
    @ApiOperation({ summary: `Leer ${def.titulo}`, description: 'Sin el dueño de la lista todavía responde [].' })
    @ApiOkResponse({ type: Object, isArray: true })
    leer(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string): Promise<Record<string, unknown>[]> {
      return this.service.leer(usuario, clienteId, def.clave);
    }

    @Put()
    @ApiOperation({ summary: `Guardar ${def.titulo}`, description: `Reemplaza la lista completa (lo que no venga se borra; [] la deja vacía). Cada elemento: ${def.descripcionItem}.` })
    @ApiBody({ type: ReemplazarListaDto })
    @ApiOkResponse({ type: Object, isArray: true })
    @ApiBadRequestResponse({ description: 'Algún elemento es inválido, repetido o no existe en el catálogo.' })
    @ApiConflictResponse({ description: 'Falta el dueño de la lista (diagnóstico o análisis) o el cliente está pausado.' })
    reemplazar(@CurrentUser() usuario: UsuarioClientes, @Param('clienteId') clienteId: string, @Body() dto: ReemplazarListaDto): Promise<Record<string, unknown>[]> {
      return this.service.reemplazar(usuario, clienteId, def.clave, dto.items);
    }
  }
  Object.defineProperty(ListaF1Controller, 'name', { value: `ListaF1${def.clave.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('')}Controller` });
  return ListaF1Controller;
}

export const CONTROLADORES_LISTAS: Type<unknown>[] = Object.values(LISTAS_F1).map(crearControlador);
