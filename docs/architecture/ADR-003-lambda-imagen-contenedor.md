# ADR-003 · Despliegue del backend como imagen de contenedor en Lambda (Web Adapter)

- Estado: aceptado
- Fecha: 2026-12-20

## Contexto

La propuesta despliega Express en AWS Lambda como paquete zip, con el adaptador `@codegenie/serverless-express` (`src/handler.js`).
El equipo quiere manejar todo desde contenedores: lo que se prueba en Docker debe ser lo que corre en AWS.

## Decisión

- El backend se despliega en Lambda como **imagen de contenedor**, publicada en un repositorio privado de **Amazon ECR**.
- La imagen es la etapa `production` del Dockerfile (`node:26-alpine`), con **AWS Lambda Web Adapter 1.1.0**
  copiado en `/opt/extensions/lambda-adapter`.
- El adapter traduce cada evento de Lambda a una solicitud HTTP hacia Express en `localhost:8000`
  (`AWS_LWA_PORT=8000`) y espera a que `GET /api/v1/health` responda antes de recibir tráfico
  (`AWS_LWA_READINESS_CHECK_PATH`).
- Fuera de Lambda el adapter no se ejecuta: la misma imagen funciona con `docker run` / compose.
- API Gateway HTTP API se mantiene delante de Lambda (ADR-001 sin cambios).

## Verificación local (2026-12-20)

| Prueba | Resultado |
| --- | --- |
| Binario del adapter en Alpine | Estático, sin dependencias de musl/glibc |
| Lambda Runtime Interface Emulator, evento HTTP API v2 a `/api/v1/health` | 200, arranque en frío ~900 ms |
| Emulador, evento a ruta inexistente | 404 con formato de error estándar, ~6 ms en caliente |
| `docker run` normal | API responde, contenedor `healthy`, el adapter no aparece entre los procesos |

## Consecuencias

- ECR cobra almacenamiento (USD 0,10 por GB-mes; 500 MB/mes gratis 12 meses para cuentas elegibles; transferencia
  ECR → Lambda en la misma región gratuita). Mitigación: regla de ciclo de vida que conserve las últimas 3 imágenes
  y una sola región para ECR, Lambda y DynamoDB.
- El límite de solicitud síncrona de Lambda (~6 MB) sigue aplicando al comparador de Excel (M05).
- El rate limit en memoria de Express es por entorno de ejecución; el límite principal se configura como
  throttling en API Gateway.
- En AWS las credenciales de DynamoDB vienen del rol IAM de la función; la imagen no contiene secretos.
- `src/handler.js` y `@codegenie/serverless-express` dejan de ser necesarios para este camino.
