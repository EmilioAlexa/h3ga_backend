const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('dotenv');

const values = parse(readFileSync(resolve(__dirname, '..', '.env')));
const raw = values.DATABASE_URL;
if (!raw) throw new Error('DATABASE_URL no está configurada para pruebas');
const url = new URL(raw);
if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') throw new Error('Solo se admite PostgreSQL local');
if (url.hostname !== 'localhost' || url.port !== '5433' || url.pathname !== '/h3ga_gestion_pruebas' || url.searchParams.get('schema') !== 'public') {
  throw new Error('Esta prueba solo permite localhost:5433/h3ga_gestion_pruebas?schema=public');
}
process.env.DATABASE_URL = raw;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = values.JWT_SECRET && values.JWT_SECRET.length >= 32 ? values.JWT_SECRET : 'sc-documentos-test-secret-with-at-least-32-chars';
process.env.JWT_EXPIRES_IN = '1h';
process.env.SWAGGER_ENABLED = 'false';
process.env.DOCUMENT_STORAGE_PROVIDER = 'local';
process.env.LOCAL_STORAGE_PATH = './storage/servicios-complementarios-tests';
process.env.H3GA_SC_TEST_DATABASE_VERIFIED = '1';
