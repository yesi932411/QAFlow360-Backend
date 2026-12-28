# Despliegue y CD

| Rama | Ambiente | Dónde | Cómo |
| --- | --- | --- | --- |
| `develop` | staging | Servidor Ubuntu on-premise (red interna, HTTP) | Imágenes de ECR + Docker Compose ([onprem/](onprem/README.md)) |
| `main` | produccion | AWS: Lambda + RDS PostgreSQL + S3 (API) y Amplify (frontend) | Con aprobación manual en GitHub |

```
push ─▶ CI (lint, pruebas, imagen) ─▶ CD ─▶ publicar: imagen linux/amd64 → ECR (sha-<commit>)
                                         ├─▶ staging     (develop) resumen con los comandos → SSH desde la red interna → desplegar.sh
                                         │                         (opcional: el runner del servidor lo hace solo)
                                         └─▶ produccion  (main, con aprobación) → migraciones (ECS) → Lambda
                                                                                → Amplify (frontend)
```

- Los workflows están en `.github/workflows/cd.yml` de cada repositorio. `ci.yml` los llama solo si todo pasó.
- Autenticación con AWS por **OIDC**: no hay llaves de AWS en GitHub.
- Si falta una variable, el paso correspondiente se salta con un aviso. Mientras AWS no esté configurado, el CI sigue funcionando igual.
- Las etiquetas son inmutables (`sha-<commit>`), así que volver atrás es desplegar una etiqueta anterior: **Actions → CD → Run workflow** con `tag`.

Sin CD también se puede publicar desde tu PC: `./deploy/publicar.sh ecr` (o `tar`, para un servidor
sin internet).

## 1. Repositorio de ECR

Un solo repositorio, `qaflow` (us-east-2), guarda las dos imágenes. El prefijo de la etiqueta dice cuál
es: `backend-sha-<commit>` y `frontend-sha-<commit>`. Para `desplegar.sh` las etiquetas van sin el prefijo
(`--api sha-xxx --web sha-yyy`). Otro nombre de repositorio: la variable `ECR_REPOSITORY` en GitHub, en el
`.env` del servidor y para `publicar.sh`.

```bash
aws ecr create-repository --repository-name qaflow --region us-east-2 --image-tag-mutability IMMUTABLE \
  --image-scanning-configuration scanOnPush=true --encryption-configuration encryptionType=AES256
# Retención: las 30 más recientes de cada imagen (una regla por prefijo).
aws ecr put-lifecycle-policy --repository-name qaflow --region us-east-2 --lifecycle-policy-text \
  '{"rules":[{"rulePriority":1,"description":"backend: 30 más recientes","selection":{"tagStatus":"tagged","tagPrefixList":["backend-"],"countType":"imageCountMoreThan","countNumber":30},"action":{"type":"expire"}},{"rulePriority":2,"description":"frontend: 30 más recientes","selection":{"tagStatus":"tagged","tagPrefixList":["frontend-"],"countType":"imageCountMoreThan","countNumber":30},"action":{"type":"expire"}}]}'
```

Si el repositorio ya existe, revisa en la consola que *Tag immutability* esté en **Immutable** y aplica
solo la política de retención.

## 2. OIDC de GitHub en AWS

Una sola vez por cuenta:

```bash
aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com
```

## 3. Roles para GitHub Actions

Se usan dos roles, cada uno con lo mínimo:

**`qaflow360-gh-publicar`** (variable `AWS_ROLE_ARN`). Solo sube imágenes a ECR y solo desde `develop` o
`main` de los dos repositorios. Política de confianza:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::<cuenta>:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
      "StringLike": { "token.actions.githubusercontent.com:sub": [
        "repo:<dueño>/QAFlow360-Backend:ref:refs/heads/develop", "repo:<dueño>/QAFlow360-Backend:ref:refs/heads/main",
        "repo:<dueño>/QAFlow360:ref:refs/heads/develop", "repo:<dueño>/QAFlow360:ref:refs/heads/main" ] }
    }
  }]
}
```

Permisos:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    { "Effect": "Allow",
      "Action": ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
                 "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer",
                 "ecr:DescribeImages"],
      "Resource": "arn:aws:ecr:us-east-2:<cuenta>:repository/qaflow" }
  ]
}
```

**`qaflow360-gh-produccion`** (variable `AWS_DEPLOY_ROLE_ARN`). Despliega en producción y solo lo pueden
asumir los jobs del environment `produccion`, que piden aprobación. En la confianza, el `sub` es
`repo:<dueño>/QAFlow360-Backend:environment:produccion` y `repo:<dueño>/QAFlow360:environment:produccion`.
Permisos:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    { "Effect": "Allow", "Action": ["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["ecs:RunTask", "ecs:DescribeTasks"], "Resource": "*",
      "Condition": { "ArnEquals": { "ecs:cluster": "arn:aws:ecs:<región>:<cuenta>:cluster/qaflow360" } } },
    { "Effect": "Allow", "Action": "iam:PassRole",
      "Resource": ["arn:aws:iam::<cuenta>:role/qaflow360-migraciones-tarea", "arn:aws:iam::<cuenta>:role/qaflow360-migraciones-ejecucion"] },
    { "Effect": "Allow", "Action": ["lambda:UpdateFunctionCode", "lambda:GetFunction", "lambda:GetFunctionConfiguration"],
      "Resource": "arn:aws:lambda:<región>:<cuenta>:function:qaflow360-api" },
    { "Effect": "Allow", "Action": ["amplify:CreateDeployment", "amplify:StartDeployment", "amplify:GetJob"],
      "Resource": "arn:aws:amplify:<región>:<cuenta>:apps/<app-id>/branches/main/*" }
  ]
}
```

Para que Lambda pueda descargar la imagen, el repositorio `qaflow` necesita además una
política de repositorio que permita `ecr:BatchGetImage` y `ecr:GetDownloadUrlForLayer` al servicio
`lambda.amazonaws.com`.

## 4. Usuario IAM del servidor (solo lectura)

El servidor on-premise no puede usar OIDC, así que usa una llave de un usuario que **solo puede
descargar** del repositorio `qaflow`. La llave va en el `.env` del servidor y en ningún otro lado. Rótala cada
90 días.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    { "Effect": "Allow", "Action": ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"],
      "Resource": "arn:aws:ecr:us-east-2:<cuenta>:repository/qaflow" }
  ]
}
```

## 5. Variables de GitHub Actions

Se configuran en **Settings → Secrets and variables → Actions → Variables** de cada repositorio. No son
secretos: los ARN y las URL no dan acceso por sí solos.

| Variable | Repo | Ejemplo | Para |
| --- | --- | --- | --- |
| `AWS_ROLE_ARN` | ambos | `arn:aws:iam::<cuenta>:role/qaflow360-gh-publicar` | Publicar en ECR (sin esta variable no corre nada del CD) |
| `AWS_REGION` | ambos | `us-east-2` | |
| `ECR_REPOSITORY` | ambos | `qaflow` | Repositorio de las dos imágenes (este es el valor por defecto) |
| `ONPREM_SSH` | ambos | `qaflow@192.168.1.50` | Destino SSH que aparece en los comandos del resumen del CD (no da acceso: no es una llave) |
| `ONPREM_RUNNER` | ambos | `true` | Desplegar en el servidor con el runner ([onprem/README.md](onprem/README.md#7-despliegue-automático-desde-github-opcional)) |
| `ONPREM_URL` | ambos | `http://192.168.1.50` | Enlace del environment `staging` |
| `ONPREM_DIR` | ambos | `/opt/qaflow360` | Carpeta del kit en el servidor (este es el valor por defecto) |
| `AWS_DEPLOY_ROLE_ARN` | ambos | `arn:aws:iam::<cuenta>:role/qaflow360-gh-produccion` | Producción |
| `AWS_LAMBDA_FUNCTION` | Backend | `qaflow360-api` | Producción de la API (sin esta variable se salta) |
| `AWS_ECS_CLUSTER` | Backend | `qaflow360` | Migraciones |
| `AWS_MIGRATIONS_TASK` | Backend | `qaflow360-migraciones` | Familia de la tarea de migraciones |
| `AWS_SUBNETS` / `AWS_SECURITY_GROUPS` | Backend | `subnet-a,subnet-b` / `sg-x` | Red de la tarea (subredes privadas con acceso a RDS) |
| `PROD_API_URL` | ambos | `https://api.ejemplo.com` | Prueba de humo, y URL de la API embebida en el build del frontend |
| `AMPLIFY_APP_ID` / `AMPLIFY_BRANCH` | Frontend | `d1abc...` / `main` | Producción del frontend (sin `AMPLIFY_APP_ID` se salta) |
| `PROD_WEB_URL` | Frontend | `https://app.ejemplo.com` | Enlace del environment `produccion` |

**Environments.** Créalos en **Settings → Environments** de cada repositorio:

- `staging`, sin reglas.
- `produccion`, con *Required reviewers* (quién aprueba) y *Deployment branches: Selected branches → `main`*.

## 6. Recursos de producción en AWS

Se crean aparte, con consola o IaC. Ninguno se crea desde el CD.

| Recurso | Detalle |
| --- | --- |
| RDS PostgreSQL 18 | En subredes privadas, cifrado y con respaldos automáticos. Las credenciales van en Secrets Manager |
| RDS Proxy | Lambda abre muchas conexiones; el proxy las reutiliza ([ADR-009](../docs/architecture/ADR-009-postgresql-con-rls.md)) |
| Lambda `qaflow360-api` | Tipo imagen, desde ECR (`qaflow:backend-sha-<commit>`), dentro de la VPC. Variables: `NODE_ENV=production`, `DATABASE_URL` (usuario `qaflow_core` vía el proxy), `JWT_SECRET`, `S3_BUCKET`, `CORS_ORIGINS`. Toma los secretos de Secrets Manager |
| API Gateway HTTP API | Delante de Lambda ([ADR-001](../docs/architecture/)) |
| S3 | Bucket privado de imágenes, con el rol de Lambda limitado a ese bucket ([ADR-007](../docs/architecture/ADR-007-imagenes-en-s3.md)) |
| ECS Fargate: tarea `qaflow360-migraciones` | Misma imagen; comando `["npm","run","db:migrate"]`. Variables: `DATABASE_URL`, `DATABASE_ADMIN_URL` (usuario maestro de RDS), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `S3_BUCKET`, desde Secrets Manager. Registros en CloudWatch |
| Amplify | App de **despliegue manual**, sin conexión a Git: el CD sube el build. Agrega la regla de reescritura de SPA `</^[^.]+$\|\.(?!(css\|js\|svg\|png\|ico\|txt\|map\|json\|woff2?\|md\|csv\|xlsx)$)([^.]+$)/>` → `/index.html` (200) |
