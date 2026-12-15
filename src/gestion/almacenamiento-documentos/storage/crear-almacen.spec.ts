import { AlmacenLocal } from './almacen-local';
import { AlmacenSpaces } from './almacen-spaces';
import { crearAlmacen, VARIABLES_SPACES } from './crear-almacen';

const completas = {
  DOCUMENT_STORAGE_PROVIDER: 'spaces',
  SPACES_KEY: 'llave-ficticia',
  SPACES_SECRET: 'secreto-ficticio-que-no-debe-salir',
  SPACES_REGION: 'nyc3',
  SPACES_ENDPOINT: 'https://nyc3.digitaloceanspaces.com',
  SPACES_BUCKET: 'bucket-ficticio',
};

describe('crearAlmacen', () => {
  it('usa el disco local por omisión (sin variable, vacía o "local")', () => {
    for (const env of [{}, { DOCUMENT_STORAGE_PROVIDER: '' }, { DOCUMENT_STORAGE_PROVIDER: '  ' }, { DOCUMENT_STORAGE_PROVIDER: 'local' }]) {
      expect(crearAlmacen(env, '/tmp/h3ga')).toBeInstanceOf(AlmacenLocal);
    }
  });

  it('con "local" no pide ninguna variable de Spaces aunque falten', () => {
    expect(() => crearAlmacen({ DOCUMENT_STORAGE_PROVIDER: 'local' }, '/tmp/h3ga')).not.toThrow();
  });

  it('con "spaces" y las cinco variables crea el adaptador de Spaces sin llamadas de red', () => {
    expect(crearAlmacen(completas, '/tmp/h3ga')).toBeInstanceOf(AlmacenSpaces);
  });

  it('con "spaces" exige las cinco SPACES_* y nombra solo las que faltan, nunca sus valores', () => {
    const { SPACES_REGION: _r, SPACES_BUCKET: _b, ...incompleto } = completas;
    const error = (() => {
      try {
        crearAlmacen(incompleto, '/tmp/h3ga');
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.message).toBe('DOCUMENT_STORAGE_PROVIDER=spaces requiere definir: SPACES_REGION, SPACES_BUCKET.');
    expect(error?.message).not.toContain(completas.SPACES_SECRET);
    expect(error?.message).not.toContain(completas.SPACES_KEY);
  });

  it.each(VARIABLES_SPACES)('una %s vacía o solo con espacios cuenta como faltante', (variable) => {
    expect(() => crearAlmacen({ ...completas, [variable]: '  ' }, '/tmp/h3ga')).toThrow(variable);
  });

  it('un proveedor desconocido falla con un mensaje claro', () => {
    expect(() => crearAlmacen({ DOCUMENT_STORAGE_PROVIDER: 's3' }, '/tmp/h3ga')).toThrow('DOCUMENT_STORAGE_PROVIDER debe ser "local" o "spaces".');
  });

  it('el endpoint debe ser HTTPS; HTTP solo hacia localhost (simuladores); una URL inválida falla', () => {
    expect(() => crearAlmacen({ ...completas, SPACES_ENDPOINT: 'http://nyc3.digitaloceanspaces.com' }, '/tmp/h3ga')).toThrow('SPACES_ENDPOINT debe usar HTTPS');
    expect(() => crearAlmacen({ ...completas, SPACES_ENDPOINT: 'http://192.168.1.10:9000' }, '/tmp/h3ga')).toThrow('SPACES_ENDPOINT debe usar HTTPS');
    expect(() => crearAlmacen({ ...completas, SPACES_ENDPOINT: 'no-es-url' }, '/tmp/h3ga')).toThrow('SPACES_ENDPOINT no es una URL válida.');
    for (const local of ['http://localhost:9000', 'http://127.0.0.1:4566']) {
      expect(crearAlmacen({ ...completas, SPACES_ENDPOINT: local }, '/tmp/h3ga')).toBeInstanceOf(AlmacenSpaces);
    }
  });

  it('SPACES_PREFIX: por omisión gestion-documental/, se normaliza, se puede vaciar y rechaza rutas peligrosas', async () => {
    const claveEn = async (env: Record<string, string | undefined>) => {
      const almacen = crearAlmacen(env, '/tmp/h3ga') as unknown as { prefijo: string };
      return almacen.prefijo;
    };
    expect(await claveEn(completas)).toBe('gestion-documental/');
    expect(await claveEn({ ...completas, SPACES_PREFIX: 'docs' })).toBe('docs/');
    expect(await claveEn({ ...completas, SPACES_PREFIX: '/docs/h3ga/' })).toBe('docs/h3ga/');
    expect(await claveEn({ ...completas, SPACES_PREFIX: '' })).toBe('');
    expect(() => crearAlmacen({ ...completas, SPACES_PREFIX: '../fuera' }, '/tmp/h3ga')).toThrow('SPACES_PREFIX no es válido.');
  });
});
