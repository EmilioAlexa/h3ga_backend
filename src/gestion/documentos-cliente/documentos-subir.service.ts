import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { exigirNoPausado, clienteAccesible, UsuarioClientes } from '../clientes/acceso-cliente';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import { aRespuesta, SELECT_PUBLICO } from './documentos-cliente.service';
import { SubirDocumentoDto } from './dto/subir-documento.dto';
import { DocumentoClienteRespuesta } from './dto/documento-cliente-respuesta.dto';
import { limpiarNombre, TIPOS_DOCUMENTO_UNICOS, validarArchivo } from './reglas-archivo';
import { Reloj } from '../../common/fechas';
import { exigirTipoEnCatalogo, siguienteFolio } from './folio-documento';

export const SOLO_ASESOR_Y_AUXILIAR = 'Solo el asesor y el auxiliar administrativo pueden subir documentos.';
export const TIPO_INEXISTENTE = 'El tipo de documento indicado no existe.';
export const REEMPLAZO_BLOQUEADO = 'El documento vigente de este tipo está confirmado o referenciado y no se puede reemplazar.';
export const LIMPIEZA_NO_CONFIRMADA = 'No se pudo confirmar la limpieza del archivo; requiere revisión del almacenamiento';

// Lo que el servicio necesita del archivo recibido (lo entrega multer con almacenamiento en memoria).
export interface ArchivoSubido {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

// Subida de documentos del cliente con las reglas de Isaac: PDF, JPG o PNG (máximo 10 MB, con firma real del contenido), nace
// «por_confirmar», nombre original saneado y los seis tipos únicos (acta, CURP, INE, comprobante de domicilio, RFC y constancia de
// semanas) reemplazan al vigente. Suben el asesor dueño y el auxiliar con autorización activa. El archivo se guarda con el
// almacenamiento de gestión documental (claves `<uuid>.<ext>`), así que lo subido aquí se lee por las dos rutas.
@Injectable()
export class DocumentosSubirService {
  private readonly log = new Logger(DocumentosSubirService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
    private readonly reloj: Reloj = new Reloj(),
  ) {}

  async subir(usuario: UsuarioClientes, clienteId: string, dto: SubirDocumentoDto, archivo: ArchivoSubido): Promise<DocumentoClienteRespuesta> {
    // El controlador ya limita el rol; aquí también (el acceso por cliente deja leer al administrador, pero él no sube).
    if (!['asesor', 'auxiliar administrativo'].includes(usuario.roles?.nombre ?? '')) throw new ForbiddenException(SOLO_ASESOR_Y_AUXILIAR);
    const cliente = await clienteAccesible(this.prisma, usuario, clienteId);
    exigirNoPausado(cliente);
    // Solo se aceptan los tipos del catálogo de la matriz documental (los antiguos ocultos dan 400).
    const tipo = await exigirTipoEnCatalogo(this.prisma, dto.tipo_documento_id);
    const validacion = validarArchivo(archivo);
    if ('error' in validacion) throw new BadRequestException(validacion.error);

    // Primero el archivo y luego, en UNA transacción, la fila (y el reemplazo del vigente).
    const clave = await this.storage.save(archivo as Express.Multer.File);
    let reemplazados: string[] = [];
    let fila: Parameters<typeof aRespuesta>[0];
    try {
      const resultado = await this.prisma.$transaction(async (tx) => {
        // Bloquea al cliente (y confirma que no se pausó mientras tanto) y serializa las subidas del mismo cliente y tipo para que
        // no queden dos vigentes. SQL controlado: los valores van como parámetros.
        const filas = await tx.$queryRaw<{ pausado: boolean }[]>(Prisma.sql`SELECT pausado FROM clientes WHERE id = ${cliente.id}::uuid FOR UPDATE`);
        if (filas.length === 0) throw new NotFoundException('Cliente no encontrado.');
        exigirNoPausado(filas[0]);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${cliente.id}:${tipo.id}`}))`;

        let viejos: string[] = [];
        if (TIPOS_DOCUMENTO_UNICOS.includes(tipo.nombre)) {
          // Solo los generales del tipo (los de una modalidad pertenecen a su etapa). Si el vigente está confirmado o lo referencia
          // un envío o un servicio complementario no se reemplaza ni se borra nada.
          const vigentes = await tx.documentos_clientes.findMany({
            where: { cliente_id: cliente.id, tipo_documento_id: tipo.id, etapa_tramite_id: null, eliminado_en: null },
            select: { id: true, archivo_path: true, estatus: true, _count: { select: { envios_documento: true, serviciosComplementariosDocumentos: true } } },
          });
          if (vigentes.some((v) => v.estatus === 'si' || v._count.envios_documento > 0 || v._count.serviciosComplementariosDocumentos > 0)) throw new ConflictException(REEMPLAZO_BLOQUEADO);
          if (vigentes.length > 0) await tx.documentos_clientes.deleteMany({ where: { id: { in: vigentes.map((v) => v.id) } } });
          viejos = vigentes.map((v) => v.archivo_path);
        }
        const nueva = await tx.documentos_clientes.create({
          data: {
            cliente_id: cliente.id,
            tipo_documento_id: tipo.id,
            archivo_path: clave,
            nombre_archivo_original: limpiarNombre(archivo.originalname, validacion.extension),
            mime_type: archivo.mimetype,
            estatus: 'por_confirmar',
            // El folio lo genera el servidor (AA-MM-NNN); el numero_referencia que mande el cliente se ignora.
            numero_referencia: await siguienteFolio(tx, this.reloj.ahora()),
            observaciones: dto.observaciones ?? null,
            subido_por: usuario.id,
          },
          select: SELECT_PUBLICO,
        });
        return { nueva, viejos };
      });
      fila = resultado.nueva;
      reemplazados = resultado.viejos;
    } catch (error) {
      await this.limpiarArchivoNuevo(clave);
      throw error;
    }

    // Ya confirmada la transacción: el archivo del reemplazado. Un archivo huérfano no debe tumbar una subida que ya se confirmó.
    for (const claveVieja of reemplazados) {
      try {
        await this.storage.remove(claveVieja);
      } catch {
        this.log.warn(`No se pudo borrar el archivo reemplazado ${claveVieja}.`);
      }
    }
    return aRespuesta(fila);
  }

  // Si falla la transacción se borra el archivo nuevo y se comprueba que ya no esté (si no se puede confirmar, 503).
  private async limpiarArchivoNuevo(clave: string): Promise<void> {
    await this.storage.remove(clave);
    try {
      const restante = await this.storage.get(clave);
      restante.stream.destroy();
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw new ServiceUnavailableException(LIMPIEZA_NO_CONFIRMADA);
    }
    throw new ServiceUnavailableException(LIMPIEZA_NO_CONFIRMADA);
  }
}
