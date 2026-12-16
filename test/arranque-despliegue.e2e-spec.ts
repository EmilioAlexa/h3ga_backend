import { ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Pool } from 'pg';

const execFileP = promisify(execFile);
const RAIZ = join(__dirname, '..');
const DIST_MAIN = join(RAIZ, 'dist', 'main.js');
const PRECARGA = join(__dirname, 'helpers', 'marca-cierre.cjs');
const DATABASE_URL = process.env.DATABASE_URL ?? '';

// Prueba del arranque real (proceso hijo con dist/main.js, que se genera con `pnpm run build:app-platform`) con y sin las
// variables del despliegue. Requiere DATABASE_URL de una base de pruebas con las migraciones aplicadas.
type Variables = Record<string, string | undefined>;

const BASE: Variables = {
  NODE_ENV: 'production',
  JWT_SECRET: 'x'.repeat(40),
  ALLOWED_ORIGINS: 'https://app.h3ga.example',
};

async function puertoLibre(): Promise<number> {
  return new Promise((resolver, rechazar) => {
    const srv = createServer();
    srv.once('error', rechazar);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolver(port));
    });
  });
}

interface Proceso {
  hijo: ChildProcess;
  salida: () => string;
  terminado: Promise<{ codigo: number | null; senal: NodeJS.Signals | null }>;
  puerto: number;
}

async function arrancar(variables: Variables, conPrecarga = false): Promise<Proceso> {
  const puerto = await puertoLibre();
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, PORT: String(puerto) };
  for (const [k, v] of Object.entries(variables)) if (v !== undefined) env[k] = v;
  const args = [...(conPrecarga ? ['-r', PRECARGA] : []), DIST_MAIN];
  const hijo = spawn(process.execPath, args, { cwd: RAIZ, env });
  let buffer = '';
  hijo.stdout?.on('data', (d) => (buffer += d));
  hijo.stderr?.on('data', (d) => (buffer += d));
  const terminado = new Promise<{ codigo: number | null; senal: NodeJS.Signals | null }>((r) =>
    hijo.once('exit', (codigo, senal) => r({ codigo, senal })),
  );
  return { hijo, salida: () => buffer, terminado, puerto };
}

async function esperarListo(p: Proceso, ms = 40_000): Promise<number> {
  const limite = Date.now() + ms;
  let ultimoError = '';
  while (Date.now() < limite) {
    if (p.hijo.exitCode !== null) throw new Error(`El proceso terminó antes de escuchar:\n${p.salida()}`);
    try {
      const r = await fetch(`http://127.0.0.1:${p.puerto}/api/roles`);
      return r.status;
    } catch (e) {
      ultimoError = String(e);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`No escuchó en ${ms} ms (${ultimoError}):\n${p.salida()}`);
}

async function detener(p?: Proceso): Promise<void> {
  if (p && p.hijo.exitCode === null) {
    p.hijo.kill('SIGKILL');
    await p.terminado;
  }
}

jest.setTimeout(60_000);

describe('Arranque del despliegue (proceso real)', () => {
  let pool: Pool;
  let activo: Proceso | undefined;

  beforeAll(() => {
    if (!existsSync(DIST_MAIN)) throw new Error('Falta dist/main.js: ejecuta `pnpm run build:app-platform` antes de esta prueba');
    if (!DATABASE_URL) throw new Error('Define DATABASE_URL (base de pruebas con migraciones aplicadas)');
    pool = new Pool({ connectionString: DATABASE_URL });
  });

  afterEach(async () => {
    await detener(activo);
    activo = undefined;
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('arranca con las variables mínimas y sin RESET_CODE_SECRET ni SMTP_*, y responde 401 en una ruta protegida', async () => {
    activo = await arrancar({ ...BASE, DATABASE_URL });
    expect(await esperarListo(activo)).toBe(401);
  });

  it('sin RESET_CODE_SECRET ni SMTP_*, la recuperación de contraseña de un usuario activo responde 500 (documentado, no se exige al arrancar)', async () => {
    const correo = `despliegue.${Date.now()}@prueba.example`;
    const rol = await pool.query<{ id: number }>('SELECT id FROM roles ORDER BY id LIMIT 1');
    await pool.query(
      `INSERT INTO usuarios (rol_id, nombre, apellido_paterno, correo_electronico, activo) VALUES ($1, 'Prueba', 'Despliegue', $2, true)`,
      [rol.rows[0].id, correo],
    );
    try {
      activo = await arrancar({ ...BASE, DATABASE_URL });
      await esperarListo(activo);
      const r = await fetch(`http://127.0.0.1:${activo.puerto}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correo_electronico: correo }),
      });
      expect(r.status).toBe(500);
    } finally {
      await pool.query('DELETE FROM password_reset_codes WHERE usuario_id IN (SELECT id FROM usuarios WHERE correo_electronico = $1)', [correo]);
      await pool.query('DELETE FROM usuarios WHERE correo_electronico = $1', [correo]);
    }
  });

  it('con RESET_CODE_SECRET y SMTP_* definidos también arranca (las variables extra no estorban)', async () => {
    activo = await arrancar({
      ...BASE,
      DATABASE_URL,
      RESET_CODE_SECRET: 'r'.repeat(40),
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '587',
      SMTP_USER: 'u',
      SMTP_PASSWORD: 'p',
      SMTP_FROM: 'no-reply@example.com',
    });
    expect(await esperarListo(activo)).toBe(401);
  });

  it.each([
    ['sin DATABASE_URL', { ...BASE }],
    ['sin JWT_SECRET', { ...BASE, DATABASE_URL, JWT_SECRET: undefined }],
    ['sin ALLOWED_ORIGINS en producción', { ...BASE, DATABASE_URL, ALLOWED_ORIGINS: undefined }],
    ['con ALLOWED_ORIGINS="*" en producción', { ...BASE, DATABASE_URL, ALLOWED_ORIGINS: '*' }],
  ])('no arranca %s', async (_titulo, variables) => {
    activo = await arrancar(variables as Variables);
    const fin = await Promise.race([
      activo.terminado,
      new Promise<'colgado'>((r) => setTimeout(() => r('colgado'), 30_000)),
    ]);
    expect(fin).not.toBe('colgado');
    expect((fin as { codigo: number | null }).codigo).not.toBe(0);
    expect((fin as { codigo: number | null }).codigo).not.toBeNull();
  }, 45_000);

  it('SIGTERM dispara el cierre ordenado: la aplicación se cierra (app.close) antes de salir', async () => {
    activo = await arrancar({ ...BASE, DATABASE_URL }, true);
    await esperarListo(activo);
    expect(activo.salida()).not.toContain('MARCA_APP_CERRADA');
    activo.hijo.kill('SIGTERM');
    await Promise.race([
      activo.terminado,
      new Promise((_r, rech) => setTimeout(() => rech(new Error(`No salió tras SIGTERM:\n${activo?.salida()}`)), 15_000)),
    ]);
    expect(activo.salida()).toContain('MARCA_APP_CERRADA');
  }, 60_000);
});

describe('Configuración de despliegue (archivos)', () => {
  const paquete = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  const appYaml = readFileSync(join(RAIZ, '.do', 'app.yaml'), 'utf8');

  it('build:app-platform genera el cliente de Prisma antes de compilar', () => {
    expect(paquete.scripts['build:app-platform']).toBe('prisma generate && nest build');
  });

  it('migrate:deploy aplica solo migraciones pendientes (prisma migrate deploy)', () => {
    expect(paquete.scripts['migrate:deploy']).toBe('prisma migrate deploy');
  });

  it('el CLI de Prisma no exige SHADOW_DATABASE_URL (validate con solo DATABASE_URL)', async () => {
    const { stdout } = await execFileP('pnpm', ['exec', 'prisma', 'validate'], {
      cwd: RAIZ,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: DATABASE_URL || 'postgresql://u:p@localhost:5432/d' },
      shell: process.platform === 'win32',
    });
    expect(stdout).toContain('valid');
  }, 60_000);

  it('app.yaml: está marcado como borrador, declara backend, job PRE_DEPLOY, sitio estático y rutas', () => {
    expect(appYaml).toMatch(/^# BORRADOR/);
    expect(appYaml).toContain('kind: PRE_DEPLOY');
    expect(appYaml).toContain('build_command: pnpm run build:app-platform');
    expect(appYaml).toContain('run_command: pnpm run migrate:deploy');
    expect(appYaml).toMatch(/^static_sites:/m);
    expect(appYaml).toMatch(/preserve_path_prefix: true/);
    expect(appYaml).toMatch(/prefix: \/api/);
  });

  it('app.yaml: tres buckets distintos (contratos, evidencias de pago y documentos de clientes)', () => {
    for (const v of ['CONTRACT_S3_BUCKET', 'S3_BUCKET', 'SPACES_BUCKET']) expect(appYaml).toMatch(new RegExp(`key: ${v}\\n\\s+value: <`));
    expect(appYaml).toContain('instance_count: 1');
  });

  it('app.yaml: ninguna variable secreta lleva valor real y no hay claves ni URLs con contraseña', () => {
    const secretas = ['JWT_SECRET', 'RESET_CODE_SECRET', 'SMTP_USER', 'SMTP_PASSWORD', 'SPACES_KEY', 'SPACES_SECRET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'CONTRACT_S3_ACCESS_KEY', 'CONTRACT_S3_SECRET_KEY'];
    for (const v of secretas) expect(appYaml).toMatch(new RegExp(`key: ${v}\\n\\s+type: SECRET\\n\\s+scope: RUN_TIME\\n\\s+value: SECRET_PLACEHOLDER`));
    expect(appYaml).not.toMatch(/postgres(ql)?:\/\/[^$\s]*:[^$\s@]+@/);
    expect(appYaml).not.toMatch(/SHADOW_DATABASE_URL\n\s+(scope|value)/);
    for (const prohibida of ['GESTION_FRONTEND_ORIGIN', 'H3GA_LOCAL_INTEGRATION']) expect(appYaml).not.toMatch(new RegExp(`key: ${prohibida}`));
  });
});
