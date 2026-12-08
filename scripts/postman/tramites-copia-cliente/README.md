# Sub-colección Newman: regla D2 de Trámites (copia de las correcciones F2 al cliente)

Prueba por HTTP que, al pasar la **etapa 2** a **Finalizado**, se copian al cliente los datos corregidos de las correcciones F2
(CURP, RFC, fecha de nacimiento, sexo y nombre), y que antes no se copia nada. **No se deriva de la colección de Isaac** (allá
no hay peticiones de esta regla): `generar-coleccion.mjs` escribe la colección completa y no necesita archivo de entrada.

Cubre: línea base sin datos, rechazo 400 de una CURP inválida y de un sexo vacío al capturar la corrección, etapa en proceso que no
copia, Finalizado que copia CURP, sexo, nacimiento y nombre (el Acta no cambia nada y el RFC queda intacto), reabrir la etapa que no
copia, y un segundo Finalizado que copia solo lo que cambió. Los casos de dato inválido, vacío o igual **dentro de la copia**, la CURP
repetida y la reversión total ante un fallo no se pueden armar por la API (la captura ya rechaza los datos malos); están en las pruebas
unitarias y e2e de jest (`test/tramites-copia-cliente.e2e-spec.ts`).

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones y Node 24.9 o superior. Usa el sembrador
compartido `scripts/postman/avisos/sembrar.mjs` (asesor 1 y su cliente sin etapas); los archivos que genera se guardan **fuera del repositorio**.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
node scripts/postman/tramites-copia-cliente/generar-coleccion.mjs $env:TEMP\coleccion.json --semilla $env:TEMP\semilla.json
# El ThrottlerGuard global permite 5 solicitudes por minuto por IP: de ahí el retardo (~6 minutos)
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
La carpeta `99 Limpieza` borra las correcciones que crea el flujo; si la corrida se interrumpe, bórralas antes de limpiar la semilla.
