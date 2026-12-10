import {
  CallHandler,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Observable, catchError, tap, throwError } from 'rxjs';

// Límite propio del login de Ruta (POST /api/ruta/auth/login): 5 intentos FALLIDOS (401) por minuto por IP.
// Los éxitos no cuentan ni reinician el contador. La ruta lleva @SkipThrottle() para que el ThrottlerGuard global no
// la cuente; este guard y este interceptor llevan la cuenta propia. Fijo en el código, como el límite anterior.
export const LIMITE_LOGIN_RUTA = { limit: 5, ttl: 60_000 } as const;

type Reloj = () => number;

/**
 * Cuenta por IP con ventana deslizante. `reservar` toma un lugar ANTES de procesar el intento (así una ráfaga en
 * paralelo no excede el límite) y `devolver` lo libera cuando el intento no terminó en 401.
 */
// Se registra con useFactory (ver sesion.module.ts): no lleva @Injectable porque sus parámetros no son dependencias.
export class AlmacenLimiteLoginRuta {
  private readonly porIp = new Map<string, Map<symbol, number>>();
  private ultimaLimpieza = 0;

  constructor(
    private readonly limite: number = LIMITE_LOGIN_RUTA.limit,
    private readonly ttlMs: number = LIMITE_LOGIN_RUTA.ttl,
    private readonly ahora: Reloj = Date.now,
  ) {}

  /** @returns el lugar reservado, o null si la IP ya agotó el límite (con los milisegundos que faltan para liberar uno). */
  reservar(ip: string): { lugar: symbol } | { lugar: null; reintentarEnMs: number } {
    const ahora = this.ahora();
    this.limpiar(ahora);
    const lugares = this.porIp.get(ip) ?? new Map<symbol, number>();
    this.purgar(lugares, ahora);
    if (lugares.size >= this.limite) {
      const masAntiguo = Math.min(...lugares.values());
      return { lugar: null, reintentarEnMs: Math.max(1, masAntiguo + this.ttlMs - ahora) };
    }
    const lugar = Symbol('intento');
    lugares.set(lugar, ahora);
    this.porIp.set(ip, lugares);
    return { lugar };
  }

  devolver(ip: string, lugar: symbol): void {
    const lugares = this.porIp.get(ip);
    if (!lugares) return;
    lugares.delete(lugar);
    if (lugares.size === 0) this.porIp.delete(ip);
  }

  reiniciar(): void {
    this.porIp.clear();
  }

  private purgar(lugares: Map<symbol, number>, ahora: number): void {
    for (const [lugar, desde] of lugares) if (ahora - desde >= this.ttlMs) lugares.delete(lugar);
  }

  // Barrido de IPs vencidas, a lo sumo una vez por ventana, para que el mapa no crezca sin límite.
  private limpiar(ahora: number): void {
    if (ahora - this.ultimaLimpieza < this.ttlMs) return;
    this.ultimaLimpieza = ahora;
    for (const [ip, lugares] of this.porIp) {
      this.purgar(lugares, ahora);
      if (lugares.size === 0) this.porIp.delete(ip);
    }
  }
}

interface SolicitudConLimite {
  ip?: string;
  ips?: string[];
  socket?: { remoteAddress?: string };
  limiteLoginRuta?: { ip: string; lugar: symbol };
}

// Misma IP que usa el ThrottlerGuard (respeta TRUST_PROXY: con proxy de confianza Express llena req.ips / req.ip).
function ipDe(req: SolicitudConLimite): string {
  return (req.ips && req.ips.length ? req.ips[0] : req.ip) ?? req.socket?.remoteAddress ?? 'desconocida';
}

@Injectable()
export class LimiteLoginRutaGuard implements CanActivate {
  constructor(private readonly almacen: AlmacenLimiteLoginRuta) {}

  canActivate(contexto: ExecutionContext): boolean {
    const http = contexto.switchToHttp();
    const req = http.getRequest<SolicitudConLimite>();
    const ip = ipDe(req);
    const reserva = this.almacen.reservar(ip);
    if (reserva.lugar === null) {
      http.getResponse<{ setHeader?(nombre: string, valor: string): void }>().setHeader?.(
        'Retry-After',
        String(Math.ceil(reserva.reintentarEnMs / 1000)),
      );
      throw new ThrottlerException();
    }
    req.limiteLoginRuta = { ip, lugar: reserva.lugar };
    return true;
  }
}

/** Devuelve el lugar reservado por el guard salvo que el intento haya terminado en 401 (credenciales incorrectas). */
@Injectable()
export class LimiteLoginRutaInterceptor implements NestInterceptor {
  constructor(private readonly almacen: AlmacenLimiteLoginRuta) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    const req = contexto.switchToHttp().getRequest<SolicitudConLimite>();
    const reserva = req.limiteLoginRuta;
    if (!reserva) return siguiente.handle();
    const devolver = () => this.almacen.devolver(reserva.ip, reserva.lugar);
    return siguiente.handle().pipe(
      tap({ next: devolver }),
      catchError((error: unknown) => {
        const fueCredencialIncorrecta = error instanceof HttpException && error.getStatus() === HttpStatus.UNAUTHORIZED;
        if (!fueCredencialIncorrecta) devolver();
        return throwError(() => error);
      }),
    );
  }
}
