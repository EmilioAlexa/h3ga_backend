import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FilaSimulacro, GrupoSimulacro, ResultadoSimulacro } from './simulacro';

// Reporte revisable por una persona de la corrida de prueba: un CSV con una fila por renglón y un resumen
// de texto. Solo escribe archivos de reporte en una carpeta; no toca la base. CURP, RFC y NSS salen
// enmascarados (ya vienen así de simularCarga).

const BOM = String.fromCharCode(0xfeff);
const ORDEN: GrupoSimulacro[] = [
  'nuevos',
  'duplicados',
  'inconsistentes',
  'rechazados',
];

// Un texto que empiece con = + - @ se leería como fórmula en Excel: se le antepone una comilla.
const campoCsv = (valor: string | number | null): string => {
  let texto = valor === null ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

export function csvDeSimulacro(r: ResultadoSimulacro): string {
  const filas = ORDEN.flatMap((grupo) =>
    r.grupos[grupo].map((f: FilaSimulacro) =>
      [
        grupo,
        f.fila,
        f.idExcel,
        f.curp,
        f.rfc,
        f.nss,
        f.motivos.join(' | '),
        f.camposDiferentes.join(' | '),
        f.coincidePor.join(' | '),
        f.filaOriginal,
        f.advertencias.join(' | '),
      ]
        .map(campoCsv)
        .join(','),
    ),
  );
  const encabezado =
    'grupo,fila,id_excel,curp,rfc,nss,motivos,campos_que_difieren,coincide_por,fila_original,advertencias';
  return `${BOM}${[encabezado, ...filas].join('\n')}\n`;
}

export function resumenDeSimulacro(r: ResultadoSimulacro): string {
  const t = r.totales;
  const porCampo = new Map<string, number>();
  for (const f of r.grupos.inconsistentes)
    for (const c of f.camposDiferentes)
      porCampo.set(c, (porCampo.get(c) ?? 0) + 1);
  const lineas = [
    'CORRIDA DE PRUEBA (solo lectura): no se escribió nada en la base.',
    `Archivo: ${r.cabecera.archivo}`,
    `Ejecutor: ${r.cabecera.ejecutor}`,
    `Fecha de referencia: ${r.cabecera.hoy}`,
    '',
    `Renglones leídos:  ${t.leidos}  (restos de fórmulas ignorados: ${t.renglonesVaciosIgnorados})`,
    `  Nuevos:          ${t.nuevos}`,
    `  Duplicados:      ${t.duplicados}`,
    `  Inconsistentes:  ${t.inconsistentes}`,
    `  Rechazados:      ${t.rechazados}`,
    `Conciliación: ${t.conciliado ? 'OK (la suma de los cuatro grupos es igual a los leídos)' : 'ERROR: los grupos no suman los leídos'}`,
    `Consultas de lectura a la base: ${t.consultasABase}`,
  ];
  if (porCampo.size > 0) {
    lineas.push('', 'Campos que difieren en los inconsistentes:');
    for (const [campo, n] of [...porCampo].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    ))
      lineas.push(`  ${campo}: ${n}`);
  }
  const motivos = new Map<string, number>();
  for (const f of r.grupos.rechazados)
    for (const m of f.motivos) {
      const k = m.split(':')[0];
      motivos.set(k, (motivos.get(k) ?? 0) + 1);
    }
  if (motivos.size > 0) {
    lineas.push('', 'Rechazos por columna de origen:');
    for (const [k, n] of [...motivos].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    ))
      lineas.push(`  ${k}: ${n}`);
  }
  lineas.push(
    '',
    'El detalle de cada renglón está en simulacro.csv (CURP, RFC y NSS enmascarados).',
  );
  return `${lineas.join('\n')}\n`;
}

// Escribe simulacro.csv y simulacro-resumen.txt en la carpeta (se crea si no existe).
export async function escribirSimulacro(
  carpeta: string,
  r: ResultadoSimulacro,
): Promise<{ csv: string; resumen: string }> {
  await mkdir(carpeta, { recursive: true });
  const csv = join(carpeta, 'simulacro.csv');
  const resumen = join(carpeta, 'simulacro-resumen.txt');
  await writeFile(csv, csvDeSimulacro(r), 'utf8');
  await writeFile(resumen, resumenDeSimulacro(r), 'utf8');
  return { csv, resumen };
}
