#!/usr/bin/env node
// Crea el primer administrador. Requiere `pnpm build` antes. Lee ADMIN_EMAIL y ADMIN_PASSWORD (y DATABASE_URL) del
// entorno; no acepta argumentos ni lee archivos. Ver el PR para el uso completo.
const { ejecutarCli } = require('../dist/gestion/admin-inicial/crear-primer-admin');

ejecutarCli(process.env, (m) => console.log(m), (m) => console.error(m)).then(
  (codigo) => process.exit(codigo),
  () => {
    console.error('Error inesperado.');
    process.exit(1);
  },
);
