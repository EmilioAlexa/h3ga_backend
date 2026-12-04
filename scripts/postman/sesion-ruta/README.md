# Sub-colección Newman: login de compatibilidad de Ruta

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Isaac inicia sesión con `POST /auth/login`; en este repo esa ruta es el login de Emilio y de Finanzas (201, otro formato) y
no cambia, así que el login con el contrato de Isaac vive en `POST /api/ruta/auth/login`. Las peticiones de Isaac se
conservan con sus pruebas y solo cambia la URL; a las copias de los 4 logins se les agregan pruebas de rol y de `expires_in`.

## Qué contiene (18 peticiones)

| Carpeta | Peticiones | Origen |
|---|---|---|
| 01 Acceso | 8 | Los 4 logins (supervisor, asesor 1, asesor 2, auxiliar) con pruebas de rol de Ruta y `expires_in` agregadas, contraseña incorrecta (401), cuerpo vacío (400), y `GET` sin token y con token inválido (401) apuntados a `/ruta/clientes` (Isaac) |
| 02 Matriz de acceso (login público) | 3 | `POST` de login por rol, "pública" (Isaac) |
| 11 Token y login de Emilio | 6 | Nuevas: el token del login de Ruta sirve en `GET /ruta/clientes` (asesor, auxiliar, supervisor) y en `GET /auth/me`; `POST /auth/login` (Emilio y Finanzas) sigue igual para el supervisor y el administrador financiero sigue entrando |
| 12 Administrador financiero | 1 | Nueva: el login de Ruta con credenciales válidas responde 403 sin token |

Son 11 peticiones de Isaac con sus pruebas tal cual (con pruebas extra en 4) y 7 nuevas.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**. Esta colección no crea
datos propios, así que la limpieza del sembrador basta.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el login tiene un límite de 5 por minuto por IP: de ahí el retardo)
node scripts/postman/sesion-ruta/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
