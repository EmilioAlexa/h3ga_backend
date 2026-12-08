import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';

export interface ItemCatalogo {
  id: number;
  nombre: string;
}

// Selección de una tabla puente: id del catálogo -> detalle "Otro" (o null).
export type Seleccion = Map<number, string | null>;

export interface FilaCriterio {
  criterio: string;
  cumple?: boolean | null;
  cumplimiento?: string | null;
  observaciones: string | null;
}

// Una fila de Prisma con las columnas DATE como texto AAAA-MM-DD y los NUMERIC como número (lo que dibuja el PDF).
type Plano<T> = { [K in keyof T]: T[K] extends infer V ? (V extends Date ? string : V extends Prisma.Decimal ? number : V) : never };

export type DiagnosticoF1 = Plano<Prisma.diagnostico_especializadoGetPayload<object>>;
export type RecuperacionF1 = Plano<Prisma.analisis_recuperacion_semanasGetPayload<object>>;
export type RetroactivoF1 = Plano<Prisma.analisis_modalidad40_retroactivoGetPayload<object>>;
export type PatrimonialF1 = Plano<Prisma.situacion_patrimonialGetPayload<object>>;
export type EscenarioF1 = Plano<Prisma.escenario_pensionGetPayload<object>>;
export type PeriodoF1 = Plano<Prisma.periodos_inconsistenciasGetPayload<object>>;
export type PlanF1 = Plano<Prisma.plan_accionGetPayload<object>>;

export interface ClienteF1 {
  id: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string | null;
  fecha_nacimiento: string | null;
}

export interface DatosF1 {
  cliente: ClienteF1;
  asesor: string | null;
  ley: string | null;
  afore: string | null;
  ultimoPatron: string | null;
  diagnostico: DiagnosticoF1;
  catalogos: Record<'objetivos' | 'documentos' | 'inconsistencias' | 'gestiones' | 'evidencias' | 'm10' | 'm40' | 'estrategias', ItemCatalogo[]>;
  objetivos: Seleccion;
  inconsistencias: Seleccion;
  gestiones: Seleccion;
  evidencias: Seleccion;
  objetivosM10: Seleccion;
  objetivosM40: Seleccion;
  estrategias: Seleccion;
  documentos: Map<number, { recibido: boolean | null; observaciones: string | null }>;
  recuperacion: RecuperacionF1 | null;
  criteriosM10: FilaCriterio[];
  criteriosM40: FilaCriterio[];
  retroactivo: RetroactivoF1 | null;
  conveniencia: { pregunta: string; respuesta: boolean | null }[];
  escenarios: EscenarioF1[];
  periodos: PeriodoF1[];
  plan: PlanF1[];
  patrimonial: PatrimonialF1 | null;
  hijos: { edad: number; tiene_discapacidad: boolean }[];
}

export interface CampoFaltante {
  seccion: string;
  campo: string;
  etiqueta: string;
}

// Convierte una fila de Prisma: Decimal a número y Date (columna DATE) a AAAA-MM-DD.
export function plano<T extends object>(fila: T): Plano<T> {
  return Object.fromEntries(
    Object.entries(fila).map(([clave, valor]) => [clave, valor instanceof Prisma.Decimal ? valor.toNumber() : valor instanceof Date ? valor.toISOString().slice(0, 10) : valor]),
  ) as Plano<T>;
}

const seleccion = (filas: { id: number; detalle_otro: string | null }[]): Seleccion => new Map(filas.map((f) => [f.id, f.detalle_otro]));

// Carga todo lo que imprime el F1 de un cliente, con Prisma tipado (las listas sin orden propio van en el orden de captura con
// ORDER BY orden_captura: SQL controlado, de consultas fijas y con el id como parámetro). null si el cliente no existe; `datos` es null si
// todavía no se creó el diagnóstico.
export async function cargarDatosF1(prisma: PrismaService, clienteId: string): Promise<{ cliente: ClienteF1; datos: DatosF1 | null } | null> {
  const filaCliente = await prisma.clientes.findUnique({
    where: { id: clienteId },
    select: { id: true, nombre: true, apellido_paterno: true, apellido_materno: true, fecha_nacimiento: true, ley_probable: { select: { nombre: true } }, afore: { select: { nombre: true } }, historial_laboral: { select: { ultimo_patron: true } } },
  });
  if (!filaCliente) return null;
  const cliente: ClienteF1 = {
    id: filaCliente.id,
    nombre: filaCliente.nombre,
    apellido_paterno: filaCliente.apellido_paterno,
    apellido_materno: filaCliente.apellido_materno,
    fecha_nacimiento: filaCliente.fecha_nacimiento ? filaCliente.fecha_nacimiento.toISOString().slice(0, 10) : null,
  };
  const diagnosticoFila = await prisma.diagnostico_especializado.findUnique({
    where: { cliente_id: clienteId },
    include: { usuarios: { select: { nombre: true, apellido_paterno: true } }, analisis_recuperacion_semanas: true, analisis_modalidad40_retroactivo: true, situacion_patrimonial: true },
  });
  if (!diagnosticoFila) return { cliente, datos: null };
  const { usuarios: asesor, analisis_recuperacion_semanas: recuperacion, analisis_modalidad40_retroactivo: retroactivo, situacion_patrimonial: patrimonial, ...resto } = diagnosticoFila;
  const d = diagnosticoFila.id;

  const [catObjetivos, catDocumentos, catInconsistencias, catGestiones, catEvidencias, catM10, catM40, catEstrategias] = await Promise.all([
    prisma.objetivo_diagnostico.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.tipo_documento_diagnostico.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.tipo_inconsistencia_detectada.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.tipo_gestion_recuperacion.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.tipo_evidencia_recuperacion.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.objetivo_modalidad_10.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.objetivo_modalidad_40.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
    prisma.estrategia_recomendada_tipo.findMany({ select: { id: true, nombre: true }, orderBy: { id: 'asc' } }),
  ]);
  const [objetivos, inconsistencias, objetivosM10, objetivosM40, estrategias, documentos, gestiones, evidencias, escenarios] = await Promise.all([
    prisma.diagnostico_objetivos.findMany({ where: { diagnostico_id: d }, select: { objetivo_id: true, detalle_otro: true } }),
    prisma.diagnostico_inconsistencias_generales.findMany({ where: { diagnostico_id: d }, select: { tipo_id: true, detalle_otro: true } }),
    prisma.diagnostico_objetivos_m10.findMany({ where: { diagnostico_id: d }, select: { objetivo_id: true, detalle_otro: true } }),
    prisma.diagnostico_objetivos_m40.findMany({ where: { diagnostico_id: d }, select: { objetivo_id: true, detalle_otro: true } }),
    prisma.diagnostico_estrategias_recomendadas.findMany({ where: { diagnostico_id: d }, select: { estrategia_id: true, detalle_otro: true } }),
    prisma.diagnostico_documentos.findMany({ where: { diagnostico_id: d }, select: { tipo_documento_id: true, recibido: true, observaciones: true } }),
    recuperacion ? prisma.recuperacion_gestiones.findMany({ where: { analisis_id: recuperacion.id }, select: { tipo_gestion_id: true, detalle_otro: true } }) : Promise.resolve([]),
    recuperacion ? prisma.recuperacion_evidencias.findMany({ where: { analisis_id: recuperacion.id }, select: { tipo_evidencia_id: true, detalle_otro: true } }) : Promise.resolve([]),
    prisma.escenario_pension.findMany({ where: { diagnostico_f1_id: d }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] }),
  ]);
  const [criteriosM10, criteriosM40, conveniencia, periodos, plan, hijos] = await Promise.all([
    prisma.$queryRaw<FilaCriterio[]>(Prisma.sql`SELECT criterio, cumple, observaciones FROM modalidad10_criterios WHERE diagnostico_id = ${d}::uuid ORDER BY orden_captura`),
    prisma.$queryRaw<FilaCriterio[]>(Prisma.sql`SELECT criterio, cumplimiento::text AS cumplimiento, observaciones FROM modalidad40_criterios WHERE diagnostico_id = ${d}::uuid ORDER BY orden_captura`),
    retroactivo ? prisma.$queryRaw<{ pregunta: string; respuesta: boolean | null }[]>(Prisma.sql`SELECT pregunta, respuesta FROM retroactivo_evaluacion_conveniencia WHERE retroactivo_id = ${retroactivo.id}::uuid ORDER BY orden_captura`) : Promise.resolve([]),
    prisma.$queryRaw<PeriodoF1[]>(Prisma.sql`SELECT * FROM periodos_inconsistencias WHERE cliente_id = ${clienteId}::uuid ORDER BY orden_captura`),
    prisma.$queryRaw<(Omit<PlanF1, 'fecha_objetivo'> & { fecha_objetivo: Date | null })[]>(Prisma.sql`SELECT * FROM plan_accion WHERE diagnostico_id = ${d}::uuid ORDER BY orden_captura`),
    patrimonial ? prisma.$queryRaw<{ edad: number; tiene_discapacidad: boolean }[]>(Prisma.sql`SELECT edad, tiene_discapacidad FROM situacion_patrimonial_hijos WHERE situacion_patrimonial_id = ${patrimonial.id}::uuid ORDER BY orden_captura`) : Promise.resolve([]),
  ]);

  return {
    cliente,
    datos: {
      cliente,
      asesor: asesor ? `${asesor.nombre} ${asesor.apellido_paterno}` : null,
      ley: filaCliente.ley_probable?.nombre ?? null,
      afore: filaCliente.afore?.nombre ?? null,
      ultimoPatron: filaCliente.historial_laboral?.ultimo_patron ?? null,
      diagnostico: plano({ ...resto }) as DiagnosticoF1,
      catalogos: { objetivos: catObjetivos, documentos: catDocumentos, inconsistencias: catInconsistencias, gestiones: catGestiones, evidencias: catEvidencias, m10: catM10, m40: catM40, estrategias: catEstrategias },
      objetivos: seleccion(objetivos.map((f) => ({ id: f.objetivo_id, detalle_otro: f.detalle_otro }))),
      inconsistencias: seleccion(inconsistencias.map((f) => ({ id: f.tipo_id, detalle_otro: f.detalle_otro }))),
      gestiones: seleccion(gestiones.map((f) => ({ id: f.tipo_gestion_id, detalle_otro: f.detalle_otro }))),
      evidencias: seleccion(evidencias.map((f) => ({ id: f.tipo_evidencia_id, detalle_otro: f.detalle_otro }))),
      objetivosM10: seleccion(objetivosM10.map((f) => ({ id: f.objetivo_id, detalle_otro: f.detalle_otro }))),
      objetivosM40: seleccion(objetivosM40.map((f) => ({ id: f.objetivo_id, detalle_otro: f.detalle_otro }))),
      estrategias: seleccion(estrategias.map((f) => ({ id: f.estrategia_id, detalle_otro: f.detalle_otro }))),
      documentos: new Map(documentos.map((x) => [x.tipo_documento_id, { recibido: x.recibido, observaciones: x.observaciones }])),
      recuperacion: recuperacion ? plano(recuperacion) : null,
      criteriosM10,
      criteriosM40,
      retroactivo: retroactivo ? plano(retroactivo) : null,
      conveniencia,
      escenarios: escenarios.map((e) => plano(e)),
      periodos: periodos.map((p) => plano(p)),
      plan: plan.map((p) => plano(p) as unknown as PlanF1),
      patrimonial: patrimonial ? plano(patrimonial) : null,
      hijos,
    },
  };
}

// Campos que el formato exige (los que antes eran NOT NULL en la base) y cómo se llaman en el formato.
const ETIQUETAS_DIAGNOSTICO: Record<string, string> = {
  cotizo_antes_julio_1997: '¿Cotizó antes del 1 de julio de 1997? (sección 3)',
  tipo_pension_probable: 'Tipo de pensión probable (sección 3)',
  edad_objetivo_pension: 'Edad objetivo de pensión (sección 3)',
  tiene_conservacion_derechos: '¿Tiene conservación de derechos? (sección 3)',
  dentro_de_conservacion: '¿Está dentro de conservación? (sección 6)',
  conviene_pensionar_ahora: '¿Conviene pensionar ahora? (sección 6)',
  semanas_efectivas_pension: 'Semanas efectivas para pensión (sección 4)',
  trabaja_cuenta_propia: '¿Trabaja por cuenta propia? (sección 7)',
  conclusion_modalidad_10: 'Conclusión preliminar Modalidad 10 (sección 7)',
  dado_de_baja_regimen_obligatorio: '¿Fue dado de baja del régimen obligatorio? (sección 8)',
  conclusion_modalidad_40: 'Conclusión preliminar Modalidad 40 (sección 8)',
  justificacion_estrategia: 'Justificación de la estrategia (sección 12)',
};
const ETIQUETAS_PATRIMONIAL: Record<string, string> = {
  saldo_cuenta_individual: 'Saldo actual de la cuenta individual',
  aportaciones_voluntarias: 'Aportaciones voluntarias existentes',
  ahorros_inversiones_adicionales: 'Ahorros e inversiones adicionales',
  bienes_patrimoniales: 'Bienes patrimoniales',
  creditos_deudas_vigentes: 'Créditos o deudas vigentes',
  ingreso_mensual: 'Salario o ingreso mensual',
  otras_fuentes_ingreso: 'Rentas, inversiones u otras fuentes de ingreso',
  ingreso_conyuge: 'Ingresos del cónyuge o pareja',
  seguros: 'Seguros',
  estado_salud: 'Estado de salud',
  padecimientos: 'Padecimientos detectados',
  estado_civil: 'Estado civil',
};
const ETIQUETAS_ESCENARIO: Record<string, string> = {
  semanas_proyectadas: 'Semanas proyectadas',
  salario_promedio_proyectado: 'Salario promedio proyectado',
  pension_mensual_estimada: 'Pensión mensual proyectada',
  incremento_mensual: 'Incremento mensual de pensión',
};
const ETIQUETAS_RETROACTIVO: Record<string, string> = {
  dentro_de_plazo_reingreso: '¿Está dentro de plazo para reingreso? (sección 9)',
  conclusion_retroactivo: 'Conclusión preliminar sobre retroactivo (sección 9)',
};

const vacio = (valor: unknown) =>
  valor === null || valor === undefined || (typeof valor === 'string' && valor.trim() === '');

// Lista de lo que falta para imprimir el formato completo. Vacía = se puede generar el PDF.
export function faltantesF1(datos: DatosF1): CampoFaltante[] {
  const faltan: CampoFaltante[] = [];
  const revisar = (
    seccion: string,
    fila: object,
    etiquetas: Record<string, string>,
    prefijo = '',
  ) => {
    for (const [campo, etiqueta] of Object.entries(etiquetas)) {
      if (vacio((fila as Record<string, unknown>)[campo])) {
        faltan.push({ seccion, campo, etiqueta: `${prefijo}${etiqueta}` });
      }
    }
  };
  revisar('diagnostico', datos.diagnostico, ETIQUETAS_DIAGNOSTICO);
  if (datos.patrimonial) revisar('situacion_patrimonial', datos.patrimonial, ETIQUETAS_PATRIMONIAL);
  for (const escenario of datos.escenarios) {
    revisar('escenarios', escenario, ETIQUETAS_ESCENARIO, `Escenario ${escenario.orden}: `);
  }
  if (datos.retroactivo) revisar('retroactivo', datos.retroactivo, ETIQUETAS_RETROACTIVO);
  return faltan;
}
