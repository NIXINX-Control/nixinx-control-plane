# Instalaciones compartidas: registro inicial y verificación de release

## Alcance y estado

Este flujo genérico prepara una instalación de una aplicación compartida y verifica la evidencia de su primera versión publicada. La instalación nueva permanece `draft`, con `verified:false` y `dataAuthorizationVerified:false`. Registrar o verificar una versión no activa una instalación ni concede autorización comercial.

Estado de esta entrega local: **202 pruebas aprobadas**, TypeScript, build y revisión independiente aprobados. El build usa las cuatro variables públicas `NEXT_PUBLIC_FIREBASE_*` ficticias del CI, sólo para compilación, sin credenciales de producción. La primera ejecución local falló porque faltaban esas variables; no requirió cambios de aplicación. La ejecución de CI remoto y el despliegue siguen pendientes; los resultados locales no acreditan un despliegue. Las pruebas usan proveedores y transacciones aislados, sin escrituras en servicios reales.

## Contrato del producto

El producto debe existir activo en `apps/{appId}`, con repositorio y proyecto Vercel registrados en `provisioning`. El tenant también debe existir activo. Los módulos deben existir en `appModules` y coincidir con el manifiesto publicado.

El archivo `nixinx.manifest.json` del producto debe declarar explícitamente:

```json
{
  "runtimeContract": {
    "schemaVersion": 1,
    "protocol": "nixinx-runtime-v1",
    "registration": "governance-only"
  }
}
```

Este fragmento se añade al manifiesto existente. Sus requisitos deben declarar `hosting:"vercel-shared"`, incluir `individual` en `accessModes` y `firebase-auth` y `firestore` en `dataPlane`. Sin el contrato explícito, PLAN bloquea con `RUNTIME_CONTRACT_NOT_DECLARED`.

El servidor deriva repositorio/proyecto del registro del producto y descubre el manifiesto en el commit actual de `main`. Contrasta equipo, proyecto, rama de producción, target vigente, deployment `READY`, commit y alias exacto. Rechaza redirects, microfrontends y vinculaciones ambiguas. El SHA actual puede diferir de la evidencia histórica P02; el repositorio y el proyecto deben seguir coincidiendo. Esta observación acredita metadatos del release, no aceptación funcional ni acceso a datos.

## API y payload

Las tres rutas aceptan `POST`, requieren un Firebase ID token de un superadmin en `Authorization: Bearer <token>` y sólo operan con `VERCEL_ENV=production`. El cuerpo debe ser `application/json`, máximo **4096 bytes**, sin propiedades adicionales. No se reciben repositorios, proyectos, módulos, flags de verificación, configuración Firebase ni credenciales del cliente.

### PLAN — sólo lectura

`POST /api/admin/runtime-installations/plan`

```json
{
  "scope": {
    "installationId": "pilot-norte-blueprint",
    "tenantId": "norte",
    "appId": "blueprint",
    "environment": "production",
    "hostname": "norte.blueprint.nixinx.app"
  }
}
```

La respuesta incluye `mode:"RUNTIME_INSTALLATION_PLAN"`, scope, producto, release, módulos, `status`, `canApply`, `problems` y `confirmationDigest`. Los estados son `READY_TO_REGISTER`, `ALREADY_REGISTERED` o `BLOCKED`. También devuelve `canVerifyRelease`, `verifyReleaseDigest`, `releaseVerificationProblems` y `releaseAlreadyVerified`. PLAN tiene cero escrituras y mantiene `technicalReady:false` y `commercialAuthorized:false`.

### APPLY y VERIFY_RELEASE — acciones separadas

Ambas reciben exactamente esta forma de cuerpo; sustituir el digest ilustrativo por el recibido del PLAN vigente:

```json
{
  "scope": {
    "installationId": "pilot-norte-blueprint",
    "tenantId": "norte",
    "appId": "blueprint",
    "environment": "production",
    "hostname": "norte.blueprint.nixinx.app"
  },
  "confirmationDigest": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
}
```

| Ruta | Digest que debe enviarse | Resultado |
| --- | --- | --- |
| `/api/admin/runtime-installations/apply` | `PLAN.confirmationDigest` | `REGISTERED_INACTIVE` o `ALREADY_REGISTERED`. Crea sólo metadatos de gobernanza inactivos. |
| `/api/admin/runtime-installations/verify-release` | `PLAN.verifyReleaseDigest` | `RELEASE_VERIFIED` o `ALREADY_VERIFIED`. Comprueba el release inicial y actualiza únicamente módulos elegibles y su evidencia. |

APPLY vuelve a consultar al proveedor y reconstruye el snapshot y digest en la transacción. Una repetición exacta de un registro completo es un no-op que preserva las políticas vigentes. No reactiva workloads o instalaciones deshabilitados.

VERIFY_RELEASE exige una instalación registrada todavía `draft`, `verified:false`, `dataAuthorizationVerified:false`, cuyo release coincida con el observado. Sólo promueve módulos existentes `draft/false` a `active/true`, con `verifiedCommit` y `verifiedDeploymentId`. Preserva módulos retirados o inconsistentes; un módulo ya verificado debe coincidir exactamente con el mismo release. Otra instalación puede reutilizar esos módulos y guardar su propio recibo. La repetición con recibo sólo es no-op mientras el estado observado coincida con el resultado guardado.

## Datos persistidos y separación del registry

| Registro | Datos y responsabilidad |
| --- | --- |
| `appInstallations/{hostname}` | Scope, `schemaVersion:1`, protocolo, estado `draft`, flags `false/false`, `accessMode:"individual"`, commit/deployment observados y timestamps. |
| `runtimeInstallationIds/{sha256(installationId)}` | Reserva única del ID con scope, versión/protocolo y fecha. Evita que dos altas asignen el mismo ID a scopes distintos. |
| `runtimeWorkloads/{appId}` | Identidad del producto: app, entorno, proyecto Vercel, nombre, versión/protocolo. Sólo un registro nuevo recibe `enabled:true`; no concede acceso por sí mismo. |
| `appModules/{appId}.{moduleId}` | Catálogo del producto. VERIFY_RELEASE actualiza estado, verificación, commit, deployment y timestamp; APPLY no lo modifica. |
| `runtimeReleaseVerifications/{digest}` | Recibo por scope/producto/release, actor, digests de evidencia y estado de módulos, IDs y fecha. |
| `audit/{id}` | Actor, acción, scope, release, digest y fecha; se guarda en la misma transacción que la acción. |

El registry técnico del producto conserva la resolución por hostname y la configuración de conexión del cliente. Este flujo no crea ni modifica ese registry y no copia configuraciones Firebase de clientes a Control. No crea proyectos Firebase/Vercel ni dominios. Los campos `apps.provisioning` ya registrados se leen como vinculación confiable.

El camino legacy de Corporate permanece intacto, incluidas sus variables/configuraciones existentes en Control. Esta entrega no las migra ni las elimina; tampoco modifica P03, lifecycle o runtime-decision.

## Flujo en la interfaz

En **Instalaciones → Instalaciones compartidas**, el superadmin selecciona cliente y aplicación activos, indica el ID y dominio exactos y pulsa **Revisar instalación**. Revisa el resultado y usa **Registrar en preparación** cuando el plan lo permite. La interfaz refresca registros y genera otro PLAN; sólo entonces permite **Verificar versión y módulos** si la comprobación es elegible.

Cambiar campos invalida el plan visible. Después de una acción o un error se obtiene un nuevo PLAN antes de continuar. La lista compartida se identifica por `runtimeProtocol:"nixinx-runtime-v1"`; los registros legacy mantienen su flujo existente.

## Límites y recuperación

- El alcance cubre nuevos registros y la verificación inicial del release. Si una instalación ya guardada tiene otro commit/deployment, se bloquea con `INSTALLATION_RELEASE_CHANGED`. No existe actualización automática de releases, adopción legacy ni reparación silenciosa de registros parciales: requieren reconciliación separada.
- Si falta el workload compartido, PLAN y APPLY comprueban dentro de la misma transacción si existe alguna instalación con ese `appId`, aunque pertenezca a otro cliente y tenga otro ID. Cualquier coincidencia, o la ausencia del snapshot de esa comprobación, bloquea con `INCOMPLETE_REGISTRATION_REQUIRES_RECONCILIATION`: el primer workload y su instalación se crean atómicamente, por lo que ese estado es parcial. No se crea un workload habilitado que pueda abrir acceso a instalaciones anteriores, ni se reparan o desactivan sus registros. La consulta adicional usa igualdad por `appId`, límite de un resultado y sólo se realiza cuando falta el workload; no requiere índices compuestos nuevos. Un producto con workload existente conserva el flujo normal de altas independientes.
- Las transacciones usan lecturas exactas y consultas por igualdad limitadas a dos coincidencias para detectar conflictos. Un ID, hostname o proyecto incompatible nunca se sobrescribe.
- **409** indica incompatibilidad, plan obsoleto o necesidad de reconciliación. **502** indica fallo de disponibilidad del proveedor, con respuesta sanitizada. **503** bloquea entornos distintos de producción. Entrada inválida, exceso de tamaño o tipo incorrecto producen **400/413/415**; la autenticación se comprueba antes de consultas al proveedor.
- La lectura independiente posterior confirma el estado persistido. Un error de readback o una respuesta interrumpida **no significa rollback**: puede haber una transacción ya confirmada. Obtener un nuevo PLAN y consultar el registro/recibo antes de reintentar; no borrar evidencia ni restablecer flags para forzar el flujo.

## Siguiente gate: autorización real de datos

Antes de habilitar una instalación falta comprobar, con identidades reales de prueba, la autenticación Firebase de cada cliente, la correspondencia del scope y del registry técnico, las reglas de Firestore, el aislamiento entre clientes y la denegación cuando Control suspende el acceso. Debe conservarse evidencia de esos resultados y del release probado.

Esta entrega no establece `dataAuthorizationVerified:true`, no activa instalaciones y no crea o activa licencias. `technicalReady` y `commercialAuthorized` permanecen en `false`. La aceptación real de datos y la autorización comercial son gates posteriores; un deployment `READY` o un módulo verificado no los sustituye.

## Referencias

- Código: `src/lib/runtime-installation-{plan,provider,service}.ts`, `src/lib/runtime-release-verification.ts` y `src/app/api/admin/runtime-installations/`.
- Pruebas: `tests/runtime-installation-{plan,provider,route}.test.mjs` y `tests/runtime-release-verification.test.mjs`.
- Contrato de alias del proveedor: [Vercel — Get an Alias](https://vercel.com/docs/rest-api/aliases/get-an-alias).
