import { marcarDuplicados } from './duplicados';
import { esRenglonVacio, leerHojaClientes } from './lector-excel';
import { MapaAsesores } from './mapa-asesores';
import {
  normalizarConfirmacion,
  normalizarEstadoCivil,
  normalizarSexo,
} from './normalizacion-base';
import { enmascarar, esRutinario } from './reporte';
import { DatosCliente, RenglonCrudo, RenglonValidado } from './tipos';
import { validarRenglon } from './validador-renglon';

// Corrida de prueba de la importación (simulacro). SOLO LEE: lee el Excel, valida con el núcleo de la ETL
// (validarRenglon y marcarDuplicados), detecta CURP y RFC repetidos en el archivo y contra la base, y
// clasifica cada renglón en nuevos, duplicados, inconsistentes o rechazados. No existe ningún camino de
// escritura: la base solo se toca a través de ClientesLectura, cuyo único método consulta.

// Un cliente ya guardado en la base, con los campos que el Excel también trae (catálogos por nombre).
export interface ClienteExistente {
  id: string;
  curp: string | null;
  rfc: string | null;
  nss: string | null;
  nombre: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  referidoPor: string | null;
  telefono: string | null;
  correoElectronico: string | null;
  asesorId: string | null;
  fechaIngreso: Date | null;
  fechaNacimiento: Date | null;
  estadoCivil: string | null;
  dependientesEconomicos: number | null;
  regimen: string | null;
  leyProbable: string | null;
  afore: string | null;
  semanasImssReconocidas: number | null;
  semanasARecuperar: number | null;
  tieneIssste: string | null;
  requiereContadora: string | null;
  sexo: string | null;
  observacionesGenerales: string | null;
}

export interface IdentificadoresBuscados {
  curps: string[];
  rfcs: string[];
  nss: string[];
}

// Puerto de solo lectura hacia la base: devuelve los clientes cuya CURP, RFC o NSS esté en las listas.
export interface ClientesLectura {
  buscarPorIdentificadores(
    ids: IdentificadoresBuscados,
  ): Promise<ClienteExistente[]>;
}

export type GrupoSimulacro =
  'nuevos' | 'duplicados' | 'inconsistentes' | 'rechazados';
export type IdentificadorClave = 'curp' | 'rfc' | 'nss';

export interface FilaSimulacro {
  fila: number;
  idExcel: number | null;
  // Enmascarados (últimos 4 caracteres); null si el renglón no trae el dato.
  curp: string | null;
  rfc: string | null;
  nss: string | null;
  // Motivos de rechazo o de duplicado, sin CURP, RFC ni NSS completos.
  motivos: string[];
  // Solo inconsistentes: campos (sin valores) que difieren de lo guardado, y por qué identificador coincidió.
  camposDiferentes: string[];
  coincidePor: IdentificadorClave[];
  // Solo duplicados dentro del archivo: fila del primero.
  filaOriginal: number | null;
  // Advertencias y ajustes no rutinarios (los rutinarios son lo normal de este Excel).
  advertencias: string[];
}

export interface ResultadoSimulacro {
  cabecera: { archivo: string; ejecutor: string; hoy: string };
  totales: {
    leidos: number;
    nuevos: number;
    duplicados: number;
    inconsistentes: number;
    rechazados: number;
    renglonesVaciosIgnorados: number;
    // leidos = nuevos + duplicados + inconsistentes + rechazados
    conciliado: boolean;
    consultasABase: number;
  };
  grupos: Record<GrupoSimulacro, FilaSimulacro[]>;
}

export interface OpcionesSimulacro {
  archivo: string;
  ejecutor: string;
  hoy: Date;
  asesores: MapaAsesores;
  lectura: ClientesLectura;
}

// Reemplaza cualquier CURP, RFC o NSS completo que se cuele en un texto por su versión enmascarada.
const CURP = /\b[A-Z]{4}\d{6}[A-Z]{6}[A-Z0-9]\d\b/g;
const RFC = /\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/g;
const NSS = /\b\d{11}\b/g;
export function depurarTexto(texto: string): string {
  return texto
    .replace(CURP, (m) => enmascarar(m))
    .replace(RFC, (m) => enmascarar(m))
    .replace(NSS, (m) => enmascarar(m));
}

const textoCrudo = (valor: unknown): string | null => {
  if (typeof valor === 'string' || typeof valor === 'number') {
    const t = String(valor).trim();
    return t === '' ? null : t;
  }
  return null;
};
const mascara = (valor: string | null) =>
  valor === null ? null : enmascarar(valor);

// Normaliza para comparar: vacío y null son lo mismo; texto sin diferencias de mayúsculas ni espacios.
const clave = (valor: unknown): string => {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor).replace(/\s+/g, ' ').trim().toLowerCase();
};

// Campos que el Excel aporta y que se comparan contra lo guardado. Los que el Excel no trae (domicilio,
// objetivo, etc.) no se comparan: la carga les pone un valor por omisión.
const CAMPOS: [
  string,
  (d: DatosCliente) => unknown,
  (e: ClienteExistente) => unknown,
][] = [
  ['nombre', (d) => d.nombre, (e) => e.nombre],
  ['apellido_paterno', (d) => d.apellidoPaterno, (e) => e.apellidoPaterno],
  ['apellido_materno', (d) => d.apellidoMaterno, (e) => e.apellidoMaterno],
  ['referido_por', (d) => d.referidoPor, (e) => e.referidoPor],
  ['telefono', (d) => d.telefono, (e) => e.telefono],
  [
    'correo_electronico',
    (d) => d.correoElectronico,
    (e) => e.correoElectronico,
  ],
  ['asesor', (d) => d.asesorId, (e) => e.asesorId],
  ['fecha_ingreso', (d) => d.fechaIngreso, (e) => e.fechaIngreso],
  ['fecha_nacimiento', (d) => d.fechaNacimiento, (e) => e.fechaNacimiento],
  ['curp', (d) => d.curp, (e) => e.curp],
  ['rfc', (d) => d.rfc, (e) => e.rfc],
  ['nss', (d) => d.nss, (e) => e.nss],
  ['sexo', (d) => normalizarSexo(d.sexo), (e) => normalizarSexo(e.sexo)],
  [
    'estado_civil',
    (d) => normalizarEstadoCivil(d.estadoCivil),
    (e) => normalizarEstadoCivil(e.estadoCivil),
  ],
  [
    'dependientes_economicos',
    (d) => d.dependientesEconomicos,
    (e) => e.dependientesEconomicos,
  ],
  ['regimen', (d) => d.regimen, (e) => e.regimen],
  ['ley_probable', (d) => d.leyProbable, (e) => e.leyProbable],
  ['afore', (d) => d.afore, (e) => e.afore],
  [
    'semanas_imss_reconocidas',
    (d) => d.semanasImssReconocidas,
    (e) => e.semanasImssReconocidas,
  ],
  [
    'semanas_a_recuperar',
    (d) => d.semanasARecuperar,
    (e) => e.semanasARecuperar,
  ],
  [
    'tiene_issste',
    (d) => normalizarConfirmacion(d.tieneIssste),
    (e) => normalizarConfirmacion(e.tieneIssste),
  ],
  [
    'requiere_contadora',
    (d) => normalizarConfirmacion(d.requiereContadora),
    (e) => normalizarConfirmacion(e.requiereContadora),
  ],
  [
    'observaciones_generales',
    (d) => d.observacionesGenerales,
    (e) => e.observacionesGenerales,
  ],
];

// Nombres de los campos que difieren. Nunca los valores.
export function camposDiferentes(
  datos: DatosCliente,
  existente: ClienteExistente,
): string[] {
  return CAMPOS.filter(
    ([, deExcel, deBase]) => clave(deExcel(datos)) !== clave(deBase(existente)),
  ).map(([nombre]) => nombre);
}

const sinRutinarios = (mensajes: string[]) =>
  mensajes.filter((m) => !esRutinario(m)).map(depurarTexto);

export async function simularCarga(
  buffer: Buffer,
  opciones: OpcionesSimulacro,
): Promise<ResultadoSimulacro> {
  const { renglones: crudos } = await leerHojaClientes(buffer);
  const datosCrudos = crudos.filter((r) => !esRenglonVacio(r.celdas));
  const renglonesVaciosIgnorados = crudos.length - datosCrudos.length;
  const crudoPorFila = new Map<number, RenglonCrudo>(
    datosCrudos.map((r) => [r.fila, r]),
  );

  const ctx = { hoy: opciones.hoy, asesores: opciones.asesores };
  const validados: RenglonValidado[] = [];
  for (const crudo of datosCrudos)
    validados.push(await validarRenglon(crudo, ctx));

  // Duplicados dentro del archivo por CURP y NSS: el núcleo, con una base vacía (la base se compara abajo,
  // con los datos completos, para poder distinguir un duplicado de una inconsistencia).
  const marcados = marcarDuplicados(validados, {
    curps: new Set(),
    nss: new Set(),
  });

  const grupos: Record<GrupoSimulacro, FilaSimulacro[]> = {
    nuevos: [],
    duplicados: [],
    inconsistentes: [],
    rechazados: [],
  };

  const base = (
    r: RenglonValidado,
    datos: DatosCliente | null,
  ): FilaSimulacro => {
    const crudo = crudoPorFila.get(r.fila)!.celdas;
    return {
      fila: r.fila,
      idExcel: r.idExcel,
      curp: mascara(datos?.curp ?? textoCrudo(crudo['CURP'])),
      rfc: mascara(datos ? datos.rfc : textoCrudo(crudo['RFC'])),
      nss: mascara(datos ? datos.nss : textoCrudo(crudo['NSS'])),
      motivos: [],
      camposDiferentes: [],
      coincidePor: [],
      filaOriginal: null,
      advertencias: sinRutinarios([...r.ajustes, ...r.advertencias]),
    };
  };

  // Primera pasada: rechazados por validación y duplicados en el archivo (CURP, NSS y RFC).
  const rfcs = new Map<string, number>();
  const sobrevivientes: { r: RenglonValidado; datos: DatosCliente }[] = [];
  marcados.forEach((marcado, i) => {
    const original = validados[i];
    if (original.rechazos.length > 0) {
      grupos.rechazados.push({
        ...base(original, null),
        motivos: original.rechazos.map(depurarTexto),
      });
      return;
    }
    if (marcado.datos === null) {
      // Lo rechazó marcarDuplicados: CURP o NSS ya vistos antes en el archivo.
      const primera = Number(
        /fila (\d+)/.exec(marcado.rechazos[0])?.[1] ?? NaN,
      );
      grupos.duplicados.push({
        ...base(original, original.datos),
        motivos: marcado.rechazos.map(depurarTexto),
        filaOriginal: Number.isNaN(primera) ? null : primera,
      });
      return;
    }
    const datos = marcado.datos;
    if (datos.rfc !== null) {
      const filaRfc = rfcs.get(datos.rfc);
      if (filaRfc !== undefined) {
        grupos.duplicados.push({
          ...base(marcado, datos),
          motivos: [
            `RFC duplicado en el archivo: ya aparece en la fila ${filaRfc}.`,
          ],
          filaOriginal: filaRfc,
        });
        return;
      }
      rfcs.set(datos.rfc, marcado.fila);
    }
    sobrevivientes.push({ r: marcado, datos });
  });

  // Segunda pasada: contra la base (una sola consulta de lectura).
  const ids: IdentificadoresBuscados = {
    curps: [...new Set(sobrevivientes.map((s) => s.datos.curp))],
    rfcs: [
      ...new Set(
        sobrevivientes.flatMap((s) => (s.datos.rfc ? [s.datos.rfc] : [])),
      ),
    ],
    nss: [
      ...new Set(
        sobrevivientes.flatMap((s) => (s.datos.nss ? [s.datos.nss] : [])),
      ),
    ],
  };
  const existentes =
    sobrevivientes.length === 0
      ? []
      : await opciones.lectura.buscarPorIdentificadores(ids);
  const consultasABase = sobrevivientes.length === 0 ? 0 : 1;
  const porCurp = new Map<string, ClienteExistente[]>();
  const porRfc = new Map<string, ClienteExistente[]>();
  const porNss = new Map<string, ClienteExistente[]>();
  const indexar = (
    m: Map<string, ClienteExistente[]>,
    k: string | null,
    e: ClienteExistente,
  ) => {
    if (k) m.set(k, [...(m.get(k) ?? []), e]);
  };
  for (const e of existentes) {
    indexar(porCurp, e.curp, e);
    indexar(porRfc, e.rfc, e);
    indexar(porNss, e.nss, e);
  }

  for (const { r, datos } of sobrevivientes) {
    const coincidencias = new Map<string, ClienteExistente>();
    const coincidePor: IdentificadorClave[] = [];
    const revisar = (
      m: Map<string, ClienteExistente[]>,
      k: string | null,
      nombre: IdentificadorClave,
    ) => {
      const hallados = k ? (m.get(k) ?? []) : [];
      if (hallados.length > 0) coincidePor.push(nombre);
      for (const h of hallados) coincidencias.set(h.id, h);
    };
    revisar(porCurp, datos.curp, 'curp');
    revisar(porRfc, datos.rfc, 'rfc');
    revisar(porNss, datos.nss, 'nss');

    const fila = base(r, datos);
    if (coincidencias.size === 0) {
      grupos.nuevos.push(fila);
    } else if (coincidencias.size > 1) {
      grupos.inconsistentes.push({
        ...fila,
        coincidePor,
        motivos: [
          `Coincide con ${coincidencias.size} clientes distintos de la base.`,
        ],
      });
    } else {
      const [existente] = [...coincidencias.values()];
      const difieren = camposDiferentes(datos, existente);
      if (difieren.length === 0) {
        grupos.duplicados.push({
          ...fila,
          coincidePor,
          motivos: ['Ya existe en la base con los mismos datos.'],
        });
      } else {
        grupos.inconsistentes.push({
          ...fila,
          coincidePor,
          camposDiferentes: difieren,
          motivos: ['Ya existe en la base con datos distintos.'],
        });
      }
    }
  }

  for (const g of Object.values(grupos)) g.sort((a, b) => a.fila - b.fila);
  const totales = {
    leidos: datosCrudos.length,
    nuevos: grupos.nuevos.length,
    duplicados: grupos.duplicados.length,
    inconsistentes: grupos.inconsistentes.length,
    rechazados: grupos.rechazados.length,
    renglonesVaciosIgnorados,
    conciliado: false,
    consultasABase,
  };
  totales.conciliado =
    totales.leidos ===
    totales.nuevos +
      totales.duplicados +
      totales.inconsistentes +
      totales.rechazados;

  return {
    cabecera: {
      archivo: opciones.archivo,
      ejecutor: opciones.ejecutor,
      hoy: opciones.hoy.toISOString().slice(0, 10),
    },
    totales,
    grupos,
  };
}
