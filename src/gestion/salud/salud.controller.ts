import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma.service';

const TIEMPO_MAXIMO_MS = 3000;

// GET /api/health: sin autenticación (el guard JWT es por ruta y aquí no hay). No expone versiones, ni nombres, ni errores:
// solo si la base responde a una consulta trivial. 503 cuando no, para que balanceadores y orquestadores lo detecten.
@ApiTags('Salud')
@SkipThrottle()
@Controller('health')
export class SaludController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Estado del servicio y de la base de datos (sin autenticación).' })
  @ApiOkResponse({ description: 'Base arriba: { estado: "ok", base_de_datos: "ok" }.' })
  @ApiServiceUnavailableResponse({ description: 'Base caída: { estado: "error", base_de_datos: "error" }.' })
  async estado(@Res({ passthrough: true }) res: Response): Promise<{ estado: 'ok' | 'error'; base_de_datos: 'ok' | 'error' }> {
    let temporizador: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, rechazar) => {
          temporizador = setTimeout(() => rechazar(new Error('timeout')), TIEMPO_MAXIMO_MS);
        }),
      ]);
      return { estado: 'ok', base_de_datos: 'ok' };
    } catch {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { estado: 'error', base_de_datos: 'error' };
    } finally {
      clearTimeout(temporizador);
    }
  }
}
