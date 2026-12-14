const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Client, Pool } = require('pg');

require('./test-environment.cjs');

const source = new URL(process.env.DATABASE_URL);
assert.ok(['postgresql:', 'postgres:'].includes(source.protocol));
assert.equal(source.hostname, 'localhost');
assert.equal(source.port, '5433');
assert.equal(source.pathname, '/h3ga_finanzas_test');

const databaseName = 'h3ga_p4_pool_test_' + randomBytes(8).toString('hex');
assert.match(databaseName, /^h3ga_p4_pool_test_[0-9a-f]{16}$/);
const databaseIdentifier = '"' + databaseName + '"';

const maintenanceUrl = new URL(source);
maintenanceUrl.pathname = '/postgres';
const temporaryUrl = new URL(source);
temporaryUrl.pathname = '/' + databaseName;
const admin = new Client({ connectionString: maintenanceUrl.toString() });

// Retain references for cleanup if a regression leaves a pool open.
const observedPools = new Set();
const originalConnect = Pool.prototype.connect;
Pool.prototype.connect = function (...args) {
  observedPools.add(this);
  return originalConnect.apply(this, args);
};

async function countConnections() {
  const { rows } = await admin.query(
    "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend'",
    [databaseName],
  );
  return rows[0].count;
}

async function verifyPoolShutdown() {
  let databaseCreated = false;
  try {
    await admin.connect();
    await admin.query('CREATE DATABASE ' + databaseIdentifier);
    databaseCreated = true;
    process.env.DATABASE_URL = temporaryUrl.toString();

    const build = path.resolve(process.env.H3GA_POOL_BUILD_DIR || 'dist');
    const { PrismaService } = require(path.join(build, 'database', 'prisma.service.js'));
    const service = new PrismaService();
    await service.onModuleInit();
    const [database] = await service.$queryRaw`SELECT current_database() AS name`;
    assert.equal(database.name, databaseName);

    const before = await countConnections();
    assert.ok(before > 0, 'Prisma must have connected to the disposable database');
    await service.onModuleDestroy();

    const deadline = Date.now() + 2000;
    let after = await countConnections();
    while (after > 0 && Date.now() < deadline) {
      await delay(30);
      after = await countConnections();
    }
    console.log({ before, after });
    assert.equal(after, 0, 'App shutdown must release all owned PostgreSQL connections');
  } finally {
    Pool.prototype.connect = originalConnect;
    try {
      const openPools = [...observedPools].filter((pool) => !pool.ending);
      await Promise.allSettled(openPools.map((pool) => pool.end()));
      if (databaseCreated) {
        await admin.query('DROP DATABASE ' + databaseIdentifier);
        console.log('Pool fixture removed');
      }
    } finally {
      await admin.end();
    }
  }
}

verifyPoolShutdown().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
