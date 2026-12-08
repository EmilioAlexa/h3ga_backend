import { BadRequestException } from '@nestjs/common';

// Listas del F1 que el frontend guarda COMPLETAS con un PUT (reemplazan a las anteriores): las tablas puente de catálogo (con
// «Otro: detalle»), los documentos requeridos y los criterios/preguntas de las secciones 7, 8 y 9. Cada lista cuelga de un «dueño»:
// el diagnóstico, el análisis de recuperación de semanas o el análisis de Modalidad 40 con pago retroactivo.
//
// Es un motor genérico: arma SQL con el nombre de la tabla y de las columnas de la definición. Para que eso nunca sea una puerta a
// SQL arbitrario, los identificadores SOLO pueden salir de las listas blancas estáticas de abajo (nada viene de la petición: la
// clave de la lista es la de una ruta fija) y `identificador` lanza un error si uno no está. Los VALORES siempre van como
// parámetros ligados.
export type Dueno = 'diagnostico' | 'recuperacion' | 'retroactivo';

export const TABLAS_PERMITIDAS: ReadonlySet<string> = new Set([
  'diagnostico_objetivos',
  'diagnostico_estrategias_recomendadas',
  'diagnostico_inconsistencias_generales',
  'diagnostico_objetivos_m10',
  'diagnostico_objetivos_m40',
  'recuperacion_gestiones',
  'recuperacion_evidencias',
  'diagnostico_documentos',
  'modalidad10_criterios',
  'modalidad40_criterios',
  'retroactivo_evaluacion_conveniencia',
]);
export const COLUMNAS_PERMITIDAS: ReadonlySet<string> = new Set([
  'id',
  'orden_captura',
  'diagnostico_id',
  'analisis_id',
  'retroactivo_id',
  'objetivo_id',
  'estrategia_id',
  'tipo_id',
  'tipo_gestion_id',
  'tipo_evidencia_id',
  'tipo_documento_id',
  'detalle_otro',
  'recibido',
  'observaciones',
  'criterio',
  'cumple',
  'cumplimiento',
  'pregunta',
  'respuesta',
]);
// Tipos enumerados de PostgreSQL que una lista puede recibir (el valor se castea al tipo).
export const ENUMS_PERMITIDOS: ReadonlySet<string> = new Set(['cumplimiento_criterio']);

export function identificador(nombre: string, permitidos: ReadonlySet<string>): string {
  if (!permitidos.has(nombre)) throw new Error(`Identificador SQL fuera de la lista blanca: ${nombre}`);
  return nombre;
}

type TipoCampo = 'entero' | 'texto' | 'booleano' | 'enum';

export interface CampoLista {
  nombre: string;
  tipo: TipoCampo;
  obligatorio?: boolean;
  valores?: string[]; // para 'enum'
  tipoEnum?: string; // nombre del tipo de PostgreSQL (lista blanca) para castear
  maximo?: number; // largo máximo de un texto
  minimoEntero?: number;
  maximoEntero?: number;
}

export interface DefLista {
  clave: string; // tramo de la ruta, bajo /clientes/:id/diagnostico/
  titulo: string;
  tabla: string;
  dueno: Dueno;
  columnaDueno: string; // columna de la tabla que apunta al dueño
  // Con catálogo: la fila se identifica por (dueño, columnaCatalogo). Sin él: fila con id UUID propio que genera la base.
  columnaCatalogo?: string;
  campos: CampoLista[]; // campos que acepta cada elemento (además de columnaCatalogo)
  descripcionItem: string;
}

const detalleOtro: CampoLista = { nombre: 'detalle_otro', tipo: 'texto', maximo: 1000 };

function catalogo(clave: string, titulo: string, tabla: string, dueno: Dueno, columnaDueno: string, columnaCatalogo: string): DefLista {
  return { clave, titulo, tabla, dueno, columnaDueno, columnaCatalogo, campos: [detalleOtro], descripcionItem: `{ ${columnaCatalogo}: entero del catálogo, detalle_otro?: texto|null }` };
}

const DEFINICIONES: DefLista[] = [
  catalogo('objetivos', 'objetivos del cliente (sección 1)', 'diagnostico_objetivos', 'diagnostico', 'diagnostico_id', 'objetivo_id'),
  catalogo('estrategias-recomendadas', 'estrategias recomendadas (sección 12)', 'diagnostico_estrategias_recomendadas', 'diagnostico', 'diagnostico_id', 'estrategia_id'),
  catalogo('inconsistencias-generales', 'revisión de inconsistencias (sección 4)', 'diagnostico_inconsistencias_generales', 'diagnostico', 'diagnostico_id', 'tipo_id'),
  catalogo('objetivos-modalidad-10', 'objetivos de Modalidad 10 (sección 7)', 'diagnostico_objetivos_m10', 'diagnostico', 'diagnostico_id', 'objetivo_id'),
  catalogo('objetivos-modalidad-40', 'objetivos de Modalidad 40 (sección 8)', 'diagnostico_objetivos_m40', 'diagnostico', 'diagnostico_id', 'objetivo_id'),
  catalogo('recuperacion-gestiones', 'tipos de gestión de recuperación (sección 5)', 'recuperacion_gestiones', 'recuperacion', 'analisis_id', 'tipo_gestion_id'),
  catalogo('recuperacion-evidencias', 'evidencia mínima de recuperación (sección 5)', 'recuperacion_evidencias', 'recuperacion', 'analisis_id', 'tipo_evidencia_id'),
  {
    clave: 'documentos',
    titulo: 'documentos requeridos (sección 2)',
    tabla: 'diagnostico_documentos',
    dueno: 'diagnostico',
    columnaDueno: 'diagnostico_id',
    columnaCatalogo: 'tipo_documento_id',
    campos: [
      { nombre: 'recibido', tipo: 'booleano' },
      { nombre: 'observaciones', tipo: 'texto', maximo: 2000 },
    ],
    descripcionItem: '{ tipo_documento_id: entero del catálogo, recibido?: boolean|null, observaciones?: texto|null }',
  },
  {
    clave: 'criterios-modalidad-10',
    titulo: 'criterios de aplicabilidad de Modalidad 10 (sección 7)',
    tabla: 'modalidad10_criterios',
    dueno: 'diagnostico',
    columnaDueno: 'diagnostico_id',
    campos: [
      { nombre: 'criterio', tipo: 'texto', obligatorio: true, maximo: 500 },
      { nombre: 'cumple', tipo: 'booleano' },
      { nombre: 'observaciones', tipo: 'texto', maximo: 2000 },
    ],
    descripcionItem: '{ criterio: texto, cumple?: boolean|null, observaciones?: texto|null }',
  },
  {
    clave: 'criterios-modalidad-40',
    titulo: 'requisitos y restricciones de Modalidad 40 (sección 8)',
    tabla: 'modalidad40_criterios',
    dueno: 'diagnostico',
    columnaDueno: 'diagnostico_id',
    campos: [
      { nombre: 'criterio', tipo: 'texto', obligatorio: true, maximo: 500 },
      { nombre: 'cumplimiento', tipo: 'enum', obligatorio: true, valores: ['cumple', 'no_cumple', 'requiere_validar'], tipoEnum: 'cumplimiento_criterio' },
      { nombre: 'observaciones', tipo: 'texto', maximo: 2000 },
    ],
    descripcionItem: "{ criterio: texto, cumplimiento: 'cumple'|'no_cumple'|'requiere_validar', observaciones?: texto|null }",
  },
  {
    clave: 'conveniencia-retroactivo',
    titulo: 'evaluación de conveniencia del retroactivo (sección 9)',
    tabla: 'retroactivo_evaluacion_conveniencia',
    dueno: 'retroactivo',
    columnaDueno: 'retroactivo_id',
    campos: [
      { nombre: 'pregunta', tipo: 'texto', obligatorio: true, maximo: 500 },
      { nombre: 'respuesta', tipo: 'booleano' },
    ],
    descripcionItem: '{ pregunta: texto, respuesta?: boolean|null }',
  },
];

// Todos los identificadores de las definiciones salen de las listas blancas (si alguien agrega una lista con una tabla o columna
// que no está, el módulo no arranca).
for (const def of DEFINICIONES) {
  identificador(def.tabla, TABLAS_PERMITIDAS);
  identificador(def.columnaDueno, COLUMNAS_PERMITIDAS);
  if (def.columnaCatalogo) identificador(def.columnaCatalogo, COLUMNAS_PERMITIDAS);
  for (const c of def.campos) {
    identificador(c.nombre, COLUMNAS_PERMITIDAS);
    if (c.tipoEnum) identificador(c.tipoEnum, ENUMS_PERMITIDOS);
  }
}

export const LISTAS_F1: Readonly<Record<string, DefLista>> = Object.freeze(Object.fromEntries(DEFINICIONES.map((lista) => [lista.clave, lista])));
export const MAX_ELEMENTOS = 100;
const NUL = String.fromCharCode(0);

export type Valor = string | number | boolean | null;

// Valida los elementos recibidos contra la definición de la lista. Devuelve los valores listos para guardar. Todo error es un 400.
export function validarElementos(def: DefLista, items: unknown): Record<string, Valor>[] {
  if (!Array.isArray(items)) throw new BadRequestException('items debe ser una lista.');
  if (items.length > MAX_ELEMENTOS) throw new BadRequestException(`items admite como máximo ${MAX_ELEMENTOS} elementos.`);
  const permitidos = new Set([def.columnaCatalogo, ...def.campos.map((c) => c.nombre)]);
  const vistos = new Set<number>();
  return items.map((item, indice) => {
    const donde = `items[${indice}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new BadRequestException(`${donde} debe ser un objeto.`);
    const objeto = item as Record<string, unknown>;
    for (const clave of Object.keys(objeto)) {
      if (!permitidos.has(clave)) throw new BadRequestException(`${donde}.${clave} no es un campo permitido.`);
    }
    const valores: Record<string, Valor> = {};
    if (def.columnaCatalogo) {
      const id = objeto[def.columnaCatalogo];
      if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 32767) {
        throw new BadRequestException(`${donde}.${def.columnaCatalogo} debe ser un entero positivo.`);
      }
      if (vistos.has(id)) throw new BadRequestException('items tiene elementos repetidos.');
      vistos.add(id);
      valores[def.columnaCatalogo] = id;
    }
    for (const campo of def.campos) {
      const valor = objeto[campo.nombre];
      if (valor === undefined || valor === null) {
        if (campo.obligatorio) throw new BadRequestException(`${donde}.${campo.nombre} es obligatorio.`);
        valores[campo.nombre] = null;
        continue;
      }
      valores[campo.nombre] = validarCampo(donde, campo, valor);
    }
    return valores;
  });
}

function validarCampo(donde: string, campo: CampoLista, valor: unknown): string | boolean | number {
  const nombre = `${donde}.${campo.nombre}`;
  switch (campo.tipo) {
    case 'booleano':
      if (typeof valor !== 'boolean') throw new BadRequestException(`${nombre} debe ser verdadero o falso.`);
      return valor;
    case 'entero': {
      const minimo = campo.minimoEntero ?? 0;
      const maximo = campo.maximoEntero ?? 2147483647;
      if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < minimo || valor > maximo) {
        throw new BadRequestException(`${nombre} debe ser un entero de ${minimo} a ${maximo}.`);
      }
      return valor;
    }
    case 'enum':
      if (typeof valor !== 'string' || !campo.valores?.includes(valor)) throw new BadRequestException(`${nombre} debe ser uno de: ${campo.valores?.join(', ')}.`);
      return valor;
    case 'texto': {
      if (typeof valor !== 'string') throw new BadRequestException(`${nombre} debe ser texto.`);
      const texto = valor.trim();
      if (campo.obligatorio && texto === '') throw new BadRequestException(`${nombre} no puede estar vacío.`);
      if (texto.length > (campo.maximo ?? 2000)) throw new BadRequestException(`${nombre} admite como máximo ${campo.maximo ?? 2000} caracteres.`);
      if (texto.includes(NUL)) throw new BadRequestException(`${nombre} contiene caracteres no válidos.`);
      return texto;
    }
    default:
      throw new BadRequestException(`${nombre} no es válido.`);
  }
}
