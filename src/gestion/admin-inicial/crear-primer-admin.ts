import { isEmail } from 'class-validator';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';

// Alta del PRIMER administrador desde variables de entorno (nunca argumentos ni archivos). Reglas de contraseña y costo
// de bcrypt = los del alta de usuarios de Ruta (8 a 72 caracteres, costo 10); el hash lo verifica el mismo bcrypt.compare
// del login. No crea usuarios por defecto: sin ADMIN_EMAIL y ADMIN_PASSWORD no hace nada.
export const ROL_ADMINISTRADOR = 'administrador';
export const COSTO_BCRYPT = 10;
export const CONTRASENA_MIN = 8;
export const CONTRASENA_MAX = 72;
// Llave del candado de aviso de Postgres que serializa dos ejecuciones simultáneas del script.
export const LLAVE_CANDADO = 7_340_512_001;

export const MENSAJES = {
  FALTAN_VARIABLES: 'Faltan variables de entorno: define ADMIN_EMAIL y ADMIN_PASSWORD.',
  CORREO_INVALIDO: 'ADMIN_EMAIL no es un correo electrónico válido.',
  CONTRASENA_CORTA: `ADMIN_PASSWORD debe tener al menos ${CONTRASENA_MIN} caracteres.`,
  CONTRASENA_LARGA: `ADMIN_PASSWORD no puede pasar de ${CONTRASENA_MAX} bytes (bcrypt solo usa los primeros ${CONTRASENA_MAX}).`,
  CONTRASENA_ESPACIOS: 'ADMIN_PASSWORD no puede estar formada solo por espacios.',
  NOMBRE_VACIO: 'ADMIN_NOMBRE y ADMIN_APELLIDO_PATERNO no pueden estar vacíos si se definen.',
  YA_EXISTE_ADMIN: 'Ya existe un administrador; no se creó ningún usuario.',
  CORREO_EN_USO: 'Ya existe un usuario con ese correo electrónico; no se creó ningún usuario.',
  SIN_ROL: `No existe el rol "${ROL_ADMINISTRADOR}" en la base; aplica las migraciones antes de ejecutar este script.`,
  CREADO: 'Administrador creado.',
} as const;

export type ResultadoCrearAdmin =
  | { codigo: 0; mensaje: string }
  | { codigo: 1; mensaje: string };

export interface DatosAdmin {
  correo: string;
  contrasena: string;
  nombre: string;
  apellidoPaterno: string;
}

// Devuelve los datos listos o el mensaje de error (sin incluir nunca la contraseña).
export function leerYValidar(env: NodeJS.ProcessEnv): { datos: DatosAdmin } | { error: string } {
  const correoCrudo = env.ADMIN_EMAIL;
  const contrasena = env.ADMIN_PASSWORD;
  if (!correoCrudo?.trim() || contrasena === undefined || contrasena === '') return { error: MENSAJES.FALTAN_VARIABLES };

  const correo = correoCrudo.trim().toLowerCase();
  if (!isEmail(correo)) return { error: MENSAJES.CORREO_INVALIDO };
  if (contrasena.length < CONTRASENA_MIN) return { error: MENSAJES.CONTRASENA_CORTA };
  if (Buffer.byteLength(contrasena, 'utf8') > CONTRASENA_MAX) return { error: MENSAJES.CONTRASENA_LARGA };
  if (contrasena.trim() === '') return { error: MENSAJES.CONTRASENA_ESPACIOS };

  const nombre = (env.ADMIN_NOMBRE ?? 'Administrador').trim();
  const apellidoPaterno = (env.ADMIN_APELLIDO_PATERNO ?? 'Inicial').trim();
  if (!nombre || !apellidoPaterno) return { error: MENSAJES.NOMBRE_VACIO };
  return { datos: { correo, contrasena, nombre, apellidoPaterno } };
}

const esUnicoViolado = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export async function crearPrimerAdmin(prisma: PrismaService, env: NodeJS.ProcessEnv): Promise<ResultadoCrearAdmin> {
  const leido = leerYValidar(env);
  if ('error' in leido) return { codigo: 1, mensaje: leido.error };
  const { datos } = leido;
  const passwordHash = await bcrypt.hash(datos.contrasena, COSTO_BCRYPT);

  try {
    return await prisma.$transaction(async (tx) => {
      // Dos ejecuciones a la vez: la segunda espera aquí y luego ya ve al administrador de la primera.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LLAVE_CANDADO})`;
      const rol = await tx.roles.findUnique({ where: { nombre: ROL_ADMINISTRADOR }, select: { id: true } });
      if (!rol) return { codigo: 1 as const, mensaje: MENSAJES.SIN_ROL };
      // Cualquier usuario con el rol cuenta, esté activo o no: no se crea un segundo administrador por esta vía.
      if (await tx.usuarios.findFirst({ where: { rol_id: rol.id }, select: { id: true } })) {
        return { codigo: 1 as const, mensaje: MENSAJES.YA_EXISTE_ADMIN };
      }
      if (await tx.usuarios.findFirst({ where: { correo_electronico: { equals: datos.correo, mode: 'insensitive' } }, select: { id: true } })) {
        return { codigo: 1 as const, mensaje: MENSAJES.CORREO_EN_USO };
      }
      await tx.usuarios.create({
        data: {
          rol_id: rol.id,
          nombre: datos.nombre,
          apellido_paterno: datos.apellidoPaterno,
          correo_electronico: datos.correo,
          password_hash: passwordHash,
          activo: true,
        },
        select: { id: true },
      });
      return { codigo: 0 as const, mensaje: `${MENSAJES.CREADO} Correo: ${datos.correo}` };
    });
  } catch (error) {
    if (esUnicoViolado(error)) return { codigo: 1, mensaje: MENSAJES.CORREO_EN_USO };
    throw error;
  }
}

// Punto de entrada del CLI (lo llama scripts/crear-primer-admin.cjs con process.env, porque PrismaService lee DATABASE_URL de
// process.env): conecta, ejecuta, desconecta y devuelve el código
// de salida. Un error inesperado se reporta sin su detalle por si éste incluyera datos de conexión.
export async function ejecutarCli(env: NodeJS.ProcessEnv, log: (m: string) => void, logError: (m: string) => void): Promise<number> {
  if (!env.DATABASE_URL) {
    logError('Falta DATABASE_URL.');
    return 1;
  }
  const validacion = leerYValidar(env);
  if ('error' in validacion) {
    logError(validacion.error);
    return 1;
  }
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
    const r = await crearPrimerAdmin(prisma, env);
    (r.codigo === 0 ? log : logError)(r.mensaje);
    return r.codigo;
  } catch {
    logError('Error inesperado al crear el administrador; no se garantiza que se haya creado.');
    return 1;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}
