import {Injectable, BadRequestException, NotFoundException, NotImplementedException, Logger} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { QueryFormatosDto } from './dto/query-formatos.dto';
import { UpdateFormatoDto } from './dto/update-formato.dto';
import { CreateFormatoDto } from './dto/create-formato.dto';
import { CargarFormatoDto } from './dto/cargar-formato.dto';
import { validarArchivoFormato } from './formato-archivo.validator';
import { DocumentStorageService } from '../almacenamiento-documentos/document-storage.service';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';

@Injectable()
export class FormatosInstitucionalesService {
  private readonly logger = new Logger(FormatosInstitucionalesService.name);
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorageService) {}

  findDependencias() {
    return this.prisma.dependencias_formato.findMany({
      where: { activo: true },
      select: { id: true, nombre: true },
      orderBy: { nombre: 'asc' },
    });
  }


async findAll(query: QueryFormatosDto, esBiblioteca: boolean = false) {
  const {
    nuevos,
    buscar,
    tipo,
    dependencia_id,
    desde,
    hasta,
    orden = 'recientes',
    pagina = 1,
    limite = 10,
  } = query;

  // Convertir fechas recibidas
  const inicio = desde
    ? new Date(`${desde}T00:00:00.000Z`)
    : undefined;

  const fin = hasta
    ? new Date(`${hasta}T23:59:59.999Z`)
    : undefined;

  // Validar fechas
  if (
    (inicio && Number.isNaN(inicio.getTime())) ||
    (fin && Number.isNaN(fin.getTime()))
  ) {
    throw new BadRequestException('Fecha inválida');
  }

  if (inicio && fin && inicio > fin) {
    throw new BadRequestException(
      'La fecha inicial no puede ser posterior a la final',
    );
  }

  // Calcular fecha mínima para formatos nuevos (últimos 7 días)
  const fechaNuevos =
    esBiblioteca && nuevos
      ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      : undefined;

  // Combinar filtro de fecha inicial y filtro de nuevos
  const fechaDesde =
    inicio && fechaNuevos
      ? new Date(
          Math.max(inicio.getTime(), fechaNuevos.getTime()),
        )
      : inicio ?? fechaNuevos;

  // Construir filtros de búsqueda
  const where: Prisma.formatos_institucionalesWhereInput = {
    activo: true,

    ...(dependencia_id && {
      dependencia_id,
    }),

    ...((fechaDesde || fin) && {
      creado_en: {
        ...(fechaDesde && {
          gte: fechaDesde,
        }),
        ...(fin && {
          lte: fin,
        }),
      },
    }),

    ...(buscar && {
      nombre: {
        contains: buscar,
        mode: 'insensitive',
      },
    }),

    ...(tipo && {
      tipo_formato: tipo,
    }),
  };

  // Consultar total y formatos
  const [total, formatos] = await this.prisma.$transaction([
    this.prisma.formatos_institucionales.count({
      where,
    }),

    this.prisma.formatos_institucionales.findMany({
      where,

      select: {
        id: true,
        nombre: true,
        descripcion: true,
        tipo_formato: true,
        enlace_url: true,
        archivo_path: true,
        creado_en: true,
        dependencias_formato: {
          select: {
            id: true,
            nombre: true,
          },
        },
      },

      orderBy: [
        {
          creado_en: orden === 'antiguos' ? 'asc' : 'desc',
        },
        { id: 'asc' },
      ],

      skip: (pagina - 1) * limite,
      take: limite,
    }),
  ]);

  return {
    datos: formatos,
    paginacion: {
      total,
      pagina,
      limite,
      totalPaginas: Math.ceil(total / limite),
    },
  };
}

// Consultar formatos disponibles en la biblioteca
async findBiblioteca(query: QueryFormatosDto) {
  const resultado = await this.findAll(query, true);

  const ahora = Date.now();
  const sieteDias = 7 * 24 * 60 * 60 * 1000;

  const datos = resultado.datos.map((formato) => ({
    ...formato,
    es_nuevo:
      ahora - new Date(formato.creado_en).getTime() <= sieteDias,
  }));

  return {
    ...resultado,
    datos,
  };
}

// Descargar formato institucional
async descargar(id: number) {
  const formato = await this.findOne(id);

  if (!formato.archivo_path) {
    throw new BadRequestException(
      'El formato no tiene un archivo asociado para descargar.',
    );
  }

  const key = formato.archivo_path;
  if (!/^[0-9a-f-]{36}\.(pdf|doc|docx)$/.test(key)) {
    throw new NotImplementedException('La descarga de esta referencia anterior aún no está disponible.');
  }
  const extension = extname(key);
  const contentType = extension === '.pdf' ? 'application/pdf' : extension === '.doc' ? 'application/msword' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const file = await this.storage.get(key);
  return { file, filename: `formato-${formato.id}${extension}`, contentType };
}

async findOne(id: number) {
  const formato = await this.prisma.formatos_institucionales.findFirst({
    where: {
      id,
      activo: true,
    },
    select: {
      id: true,
      nombre: true,
      descripcion: true,
      tipo_formato: true,
      enlace_url: true,
      archivo_path: true,
      creado_en: true,
      dependencias_formato: {
        select: {
          id: true,
          nombre: true,
        },
      },
    },
  });

  if (!formato) {
    throw new NotFoundException(
      'El formato solicitado no existe o está inactivo.',
    );
  }

  return formato;
}

async create(dto: CreateFormatoDto, userId: string) {
  await this.validarCreacion(dto);
  return this.persistir(dto, userId);
}

private async validarCreacion(dto: Pick<CreateFormatoDto, 'dependencia_id' | 'nombre' | 'tipo_formato' | 'archivo_path'>) {
  // Verificar que la dependencia exista y esté activa
  const dependencia = await this.prisma.dependencias_formato.findFirst({
    where: {
      id: dto.dependencia_id,
      activo: true,
    },
  });

  if (!dependencia) {
    throw new BadRequestException(
      'La dependencia seleccionada no existe o está inactiva.',
    );
  }

  // Verificar que el nombre no esté registrado
  const formatoExistente =
    await this.prisma.formatos_institucionales.findUnique({
      where: {
        nombre: dto.nombre,
      },
    });

  if (formatoExistente) {
    throw new BadRequestException(
      'Ya existe un formato con ese nombre.',
    );
  }

  // Validar que la extensión coincida con el tipo de formato
if (dto.archivo_path) {
  const extension = dto.archivo_path.toLowerCase();

  if (dto.tipo_formato === 'pdf' && !extension.endsWith('.pdf')) {
    throw new BadRequestException(
      'El archivo debe tener extensión .pdf.',
    );
  }

  if (
    dto.tipo_formato === 'word' &&
    !extension.endsWith('.doc') &&
    !extension.endsWith('.docx')
  ) {
    throw new BadRequestException(
      'El archivo debe tener extensión .doc o .docx.',
    );
  }
}
 }

private async persistir(dto: CreateFormatoDto, userId: string) {
  return this.prisma.formatos_institucionales.create({
    data: {
      nombre: dto.nombre,
      descripcion: dto.descripcion,
      dependencia_id: dto.dependencia_id,
      tipo_formato: dto.tipo_formato,
      enlace_url: dto.enlace_url,
      archivo_path: dto.archivo_path,
      creado_por: userId,
    },
    select: {
      id: true,
      nombre: true,
      descripcion: true,
      tipo_formato: true,
      enlace_url: true,
      archivo_path: true,
      creado_en: true,
      dependencias_formato: {
        select: {
          id: true,
          nombre: true,
        },
      },
    },
  });
}

async cargar(dto: CargarFormatoDto, file: Express.Multer.File | undefined, userId: string) {
  validarArchivoFormato(file, dto.tipo_formato);
  await this.validarCreacion(dto);
  const key = await this.storage.save(file!);
  try {
    return await this.persistir({ ...dto, archivo_path: key }, userId);
  } catch (error) {
    const referencia = createHash('sha256').update(key).digest('hex');
    // Solo errores de restricciones de PostgreSQL confirman que la inserción fue rechazada.
    const rechazado = error instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2000', 'P2002', 'P2003', 'P2004', 'P2011', 'P2012', 'P2013', 'P2014'].includes(error.code);
    if (!rechazado) {
      this.logger.error(`Resultado de persistencia indeterminado; archivo conservado para conciliación. referencia=${referencia}`);
      throw error;
    }
    try {
      await this.storage.remove(key);
      try {
        const restante = await this.storage.get(key);
        restante.stream.destroy();
        this.logger.error(`Limpieza compensatoria no confirmada; archivo todavía accesible. referencia=${referencia}`);
      } catch {
        // get() convierte cualquier error de acceso en 404; no prueba la ausencia.
        this.logger.error(`Limpieza compensatoria no confirmada. referencia=${referencia}`);
      }
    } catch {
      this.logger.error(`Falló la limpieza compensatoria. referencia=${referencia}`);
    }
    throw error;
  }
}

async update(
    id: number,
    dto: UpdateFormatoDto,
    userId: string,
  ) {
  // Verificar que el formato exista y esté activo
const formatoActual = await this.findOne(id);

// Obtener el tipo y la ruta definitivos después de actualizar
const tipoFinal = dto.tipo_formato ?? formatoActual.tipo_formato;
const archivoFinal = dto.archivo_path ?? formatoActual.archivo_path;

// Validar que la extensión coincida con el tipo de formato
if (archivoFinal) {
  const extension = archivoFinal.toLowerCase();

  if (tipoFinal === 'pdf' && !extension.endsWith('.pdf')) {
    throw new BadRequestException(
      'El archivo debe tener extensión .pdf porque el tipo seleccionado es PDF.',
    );
  }

  if (
    tipoFinal === 'word' &&
    !extension.endsWith('.doc') &&
    !extension.endsWith('.docx')
  ) {
    throw new BadRequestException(
      'El archivo debe tener extensión .doc o .docx porque el tipo seleccionado es Word.',
    );
  }

  if (tipoFinal === 'enlace') {
    throw new BadRequestException(
      'Los formatos de tipo enlace no deben tener un archivo asociado.',
    );
  }
}

  // Si se cambia la dependencia, comprobar que exista
  if (dto.dependencia_id !== undefined) {
    const dependencia = await this.prisma.dependencias_formato.findFirst({
      where: {
        id: dto.dependencia_id,
        activo: true,
      },
    });

    if (!dependencia) {
      throw new BadRequestException(
        'La dependencia seleccionada no existe o está inactiva.',
      );
    }
  }
    // Si se cambia el nombre, comprobar que no esté ocupado
  if (dto.nombre !== undefined) {
    const formatoExistente =
      await this.prisma.formatos_institucionales.findUnique({
        where: {
          nombre: dto.nombre,
        },
      });

    if (formatoExistente && formatoExistente.id !== id) {
      throw new BadRequestException(
        'Ya existe otro formato con ese nombre.',
      );
    }
  }

  // Actualizar y devolver el formato
  return this.prisma.formatos_institucionales.update({
    where: { id },
    data: {
      ...dto,
      actualizado_por: userId,
      actualizado_en: new Date(),
    },
    select: {
      id: true,
      nombre: true,
      descripcion: true,
      tipo_formato: true,
      enlace_url: true,
      archivo_path: true,
      actualizado_en: true,
      dependencias_formato: {
        select: {
          id: true,
          nombre: true,
        },
      },
    },
  });
}


async remove(id: number, userId: string) {
  // Verificar que el formato exista y esté activo
  await this.findOne(id);

  // Desactivar el formato
  await this.prisma.formatos_institucionales.update({
    where: { id },
    data: {
      activo: false,
      actualizado_por: userId,
      actualizado_en: new Date(),
    },
  });

  return {
    mensaje: 'El formato se ha eliminado correctamente.',
  };
}

}
