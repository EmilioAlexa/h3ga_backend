import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { UsuarioClientes } from '../../clientes/acceso-cliente';
import { clienteDelAsesorF1 } from '../acceso-asesor';
import { cargarDatosF1, faltantesF1 } from './f1-datos';
import { dibujarF1 } from './f1-dibujo';

export const SIN_DIAGNOSTICO = 'Primero crea el diagnóstico especializado (F1).';

// Nombre de archivo seguro: sin acentos ni caracteres que no sean letras o números.
export function nombreArchivoF1(nombre: string, apellido: string): string {
  const persona = [nombre, apellido]
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `Diagnostico-especializado-F1-${persona || 'cliente'}.pdf`;
}

// Genera el formato F1 (Diagnóstico Especializado) de un cliente con el diseño del formato oficial (reutiliza pdf-base, las
// fuentes y el logo del F0). Antes de dibujarlo valida que esté completo: si faltan campos, 409 con la lista. Solo el asesor dueño.
@Injectable()
export class F1PdfService {
  constructor(private readonly prisma: PrismaService) {}

  async generarParaUsuario(usuario: UsuarioClientes, clienteId: string): Promise<{ pdf: Buffer; nombreArchivo: string }> {
    const acceso = await clienteDelAsesorF1(this.prisma, usuario, clienteId);
    return this.generar(acceso.id);
  }

  async generar(clienteId: string): Promise<{ pdf: Buffer; nombreArchivo: string }> {
    const cargado = await cargarDatosF1(this.prisma, clienteId);
    if (!cargado) throw new NotFoundException('Cliente no encontrado.');
    if (!cargado.datos) throw new ConflictException(SIN_DIAGNOSTICO);
    const faltantes = faltantesF1(cargado.datos);
    if (faltantes.length > 0) {
      throw new ConflictException({
        message: `El diagnóstico F1 está incompleto: faltan ${faltantes.length} ${faltantes.length === 1 ? 'campo' : 'campos'}.`,
        faltantes,
      });
    }
    const { cliente } = cargado;
    return { pdf: await dibujarF1(cargado.datos), nombreArchivo: nombreArchivoF1(cliente.nombre, cliente.apellido_paterno) };
  }
}
