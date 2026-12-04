import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { AvanceEtapa1Service } from './avance-etapa1.service';

// Rutas del F1 cuya escritura recalcula el avance (todo lo que cuelga de /clientes/:clienteId/diagnostico y los periodos de
// inconsistencias). Se compara contra la ruta declarada (no contra la URL de la petición), así que nada de lo que mande el cliente
// puede hacer que coincida.
const RUTA_F1 = /\/clientes\/:clienteId\/(diagnostico|periodos-inconsistencias)(\/|$)/;
const METODOS_DE_LECTURA = new Set(['GET', 'HEAD', 'OPTIONS']);

// Interceptor global: después de cada escritura EXITOSA del F1 recalcula el avance de la etapa 1. Los GET y las escrituras que
// fallan no lo tocan. Un fallo del cálculo no debe tumbar un guardado que ya se hizo: se registra. Al ser global, también cubre
// las rutas del F1 que se agreguen después sin tocar sus controladores.
@Injectable()
export class AvanceF1Interceptor implements NestInterceptor {
  private readonly log = new Logger(AvanceF1Interceptor.name);

  constructor(private readonly avance: AvanceEtapa1Service) {}

  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    if (contexto.getType() !== 'http') return siguiente.handle();
    const peticion = contexto.switchToHttp().getRequest<{ method: string; route?: { path?: string }; params?: { clienteId?: string } }>();
    const aplica = !METODOS_DE_LECTURA.has(peticion.method) && RUTA_F1.test(peticion.route?.path ?? '') && typeof peticion.params?.clienteId === 'string';
    if (!aplica) return siguiente.handle();
    return siguiente.handle().pipe(
      mergeMap(async (respuesta: unknown) => {
        try {
          await this.avance.actualizar(peticion.params!.clienteId!);
        } catch (error) {
          this.log.warn(`No se pudo actualizar el avance de la etapa 1: ${error instanceof Error ? error.message : String(error)}`);
        }
        return respuesta;
      }),
    );
  }
}
