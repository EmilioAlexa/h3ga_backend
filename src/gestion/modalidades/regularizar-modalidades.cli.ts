import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { Pool } from 'pg';
import {
  sincronizarModalidadDesdeEtapaTx,
  debeActivarModalidad,
  modalidadPorPasoNombre,
} from './modalidades-sync';
import { CAMPOS, seleccionActual, validarSeleccion } from './modalidades.rules';


type Args = { preview: boolean; apply: boolean; clienteId?: string };
function parseArgs(argv: string[]): Args {
  const args: Args = { preview: true, apply: false };
  for (const a of argv) {
    if (a === '--preview') { args.preview = true; args.apply = false; }
    else if (a === '--apply') { args.apply = true; args.preview = false; }
    else if (a.startsWith('--clienteId=')) args.clienteId = a.slice('--clienteId='.length);
  }
  if (!args.apply) args.preview = true;
  return args;
}

const PASOS = [5, 6, 7] as const;
const NOMBRE_POR_PASO: Record<number, string> = {
  5: 'Estrategia Modalidad 10',
  6: 'Estrategia Modalidad 40',
  7: 'Modalidad 40 retroactiva',
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL no definida');
  // safety: only pruebas DB
  const url = new URL(connectionString);
  const dbName = url.pathname.replace(/^\//, '');
  const port = url.port;
  if (dbName !== 'h3ga_gestion_pruebas' || port !== '5433') {
    throw new Error(`Destino no autorizado: db=${dbName} port=${port}. Solo h3ga_gestion_pruebas@localhost:5433`);
  }
  if (args.apply && !args.clienteId) {
    throw new Error('Refusing --apply without --clienteId (no regularizaciones masivas).');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter } as any);
  try {
    const whereCliente = args.clienteId ? { id: args.clienteId } : {};
    const clientes = await prisma.clientes.findMany({
      where: whereCliente,
      select: {
        id: true, nombre: true, apellido_paterno: true, apellido_materno: true, asesor_id: true,
        diagnostico_especializado: { select: { id: true } },
        modalidades_aplicacion: { include: { seguimientos: true } },
        etapas_tramite: {
          where: { etapas_proceso: { numero_paso: { in: [...PASOS] } } },
          select: { id: true, estatus_id: true, avance_porcentaje: true, etapas_proceso: { select: { numero_paso: true, nombre: true } }, estatus_tramite: { select: { nombre: true } } },
        },
      },
      orderBy: [{ apellido_paterno: 'asc' }, { nombre: 'asc' }],
    });

    const report: any[] = [];
    for (const c of clientes) {
      const apps = c.modalidades_aplicacion;
      const dup = apps.length > 1;
      const app = apps[0] ?? null;
      const diag = c.diagnostico_especializado;
      for (const paso of PASOS) {
        const etapa = c.etapas_tramite.find((e) => e.etapas_proceso.numero_paso === paso);
        if (!etapa) continue;
        const modalidad = modalidadPorPasoNombre(paso, etapa.etapas_proceso.nombre);
        if (!modalidad) continue;
        const estatus = etapa.estatus_tramite.nombre;
        const activa = debeActivarModalidad(estatus);
        const flag = app ? (app as any)[CAMPOS[modalidad].aplica] as boolean : false;
        const tieneSeguimiento = app ? app.seguimientos.some((s) => s.modalidad === modalidad) : false;
        const needsAssign = activa && !flag;
        const missingSeguimiento = flag && !tieneSeguimiento;
        if (!needsAssign && !missingSeguimiento && !dup) continue;

        // classify
        let classification = 'ok';
        const issues: string[] = [];
        if (dup) issues.push('aplicaciones_duplicadas');
        if (missingSeguimiento) issues.push('seguimiento_faltante');
        if (needsAssign) {
          if (!diag) issues.push('sin_diagnostico_especializado');
          else {
            // validate resulting combination
            const actuales = app ? seleccionActual(app as any) : [];
            const resultSel = actuales.includes(modalidad) ? actuales : [...actuales, modalidad];
            try {
              validarSeleccion(resultSel);
              const set = new Set(resultSel);
              if (set.has('modalidad_10') && set.has('modalidad_40')) throw new Error('M10+M40');
              issues.push('asignacion_faltante_asignable');
            } catch (e: any) {
              issues.push('combinacion_invalida:' + e.message);
            }
          }
        }
        classification = issues.join('|');

        report.push({
          clienteId: c.id,
          cliente: `${c.nombre} ${c.apellido_paterno ?? ''}`.trim(),
          asesor_id: c.asesor_id,
          paso,
          modalidad,
          estatus,
          activa,
          tieneAplicacion: !!app,
          aplicaFlag: flag,
          tieneSeguimiento,
          tieneDiagnostico: !!diag,
          aplicacionesDuplicadas: dup,
          classification,
        });
      }
    }

    const summary = {
      mode: args.apply ? 'apply' : 'preview',
      db: dbName,
      port,
      clienteId: args.clienteId ?? null,
      totalHallazgos: report.length,
      asignables: report.filter(r => r.classification.includes('asignacion_faltante_asignable')).length,
      sinDiagnostico: report.filter(r => r.classification.includes('sin_diagnostico_especializado')).length,
      combinacionInvalida: report.filter(r => r.classification.includes('combinacion_invalida')).length,
      duplicadas: report.filter(r => r.classification.includes('aplicaciones_duplicadas')).length,
      seguimientoFaltante: report.filter(r => r.classification.includes('seguimiento_faltante')).length,
    };

    console.log(JSON.stringify({ summary, hallazgos: report }, null, 2));

    if (args.apply) {
      if (!args.clienteId) throw new Error('Refusing mass apply');
      // apply only for the specific client, and only safe assignable cases
      const targets = report.filter(r => r.clienteId === args.clienteId && (r.classification.includes('asignacion_faltante_asignable') || r.classification.includes('seguimiento_faltante')));
      const blocked = report.filter(r => r.clienteId === args.clienteId && (r.classification.includes('sin_diagnostico_especializado') || r.classification.includes('combinacion_invalida') || r.classification.includes('aplicaciones_duplicadas')));
      if (blocked.length > 0) {
        console.log(JSON.stringify({ applyBlocked: blocked }, null, 2));
      }
      const applied: any[] = [];
      for (const t of targets) {
        if (!t.activa && !t.classification.includes('seguimiento_faltante')) continue;
        if (!t.tieneDiagnostico && t.classification.includes('asignacion_faltante_asignable')) { applied.push({ ...t, result: 'skipped_no_diagnostico' }); continue; }
        const result = await prisma.$transaction(async (tx) => {
          // re-read etapa status inside tx
          const etapa = await tx.etapas_tramite.findFirst({
            where: { cliente_id: t.clienteId, etapas_proceso: { numero_paso: t.paso } },
            select: { etapas_proceso: { select: { numero_paso: true, nombre: true } }, estatus_tramite: { select: { nombre: true } } },
          });
          if (!etapa) return { status: 'missing_etapa' };
          return sincronizarModalidadDesdeEtapaTx(tx, {
            clienteId: t.clienteId,
            numeroPaso: etapa.etapas_proceso.numero_paso,
            nombreEtapa: etapa.etapas_proceso.nombre,
            nombreEstatus: etapa.estatus_tramite.nombre,
            usuarioId: null,
            now: new Date(),
          });
        });
        applied.push({ clienteId: t.clienteId, paso: t.paso, modalidad: t.modalidad, result });
      }
      console.log(JSON.stringify({ applied }, null, 2));
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

