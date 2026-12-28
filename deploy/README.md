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

Si el repositorio usa el formato **inmutable** del `sub` (los repos nuevos de GitHub lo traen por defecto), el
`sub` lleva los IDs numéricos: `repo:<dueño>@<id-dueño>/<repo>@<id-repo>:ref:refs/heads/main`. El prefijo exacto
lo da `GET /repos/<dueño>/<repo>/actions/oidc/customization/sub` (`sub_claim_prefix`); con el formato
equivocado, `configure-aws-credentials` falla al asumir el rol.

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
      "Resource": ["arn:aws:iam::<cuenta>:role/qaflow360-migraciones", "arn:aws:iam::<cuenta>:role/qaflow360-ecs-ejecucion"],
      "Condition": { "StringEquals": { "iam:PassedToService": "ecs-tasks.amazonaws.com" } } },
    { "Effect": "Allow", "Action": ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:DescribeImages"],
      "Resource": "arn:aws:ecr:us-east-2:<cuenta>:repository/qaflow" },
    { "Effect": "Allow", "Action": ["lambda:UpdateFunctionCode", "lambda:PublishVersion", "lambda:GetFunction", "lambda:GetFunctionConfiguration"],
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
| `AWS_SUBNETS` / `AWS_SECURITY_GROUPS` | Backend | `subnet-a,subnet-b` / `sg-x` | Red de la tarea (subredes con acceso a RDS) |
| `AWS_ASSIGN_PUBLIC_IP` | Backend | `ENABLED` | IP pública de la tarea: `ENABLED` en subredes públicas sin NAT (VPC por defecto), para que descargue la imagen de ECR. Por defecto `DISABLED` |
| `PROD_API_URL` | ambos | `https://api.ejemplo.com` | Prueba de humo, y URL de la API embebida en el build del frontend |
| `AMPLIFY_APP_ID` / `AMPLIFY_BRANCH` | Frontend | `d1abc...` / `main` | Producción del frontend (sin `AMPLIFY_APP_ID` se salta) |
| `PROD_WEB_URL` | Frontend | `https://app.ejemplo.com` | Enlace del environment `produccion` |

**Environments.** Créalos en **Settings → Environments** de cada repositorio:

- `staging`, sin reglas.
- `produccion`, con *Required reviewers* (quién aprueba) y *Deployment branches: Selected branches → `main`*.

## 6. Recursos de producción en AWS

Se crean aparte (consola o AWS CLI). Ninguno se crea desde el CD. Así quedó el despliegue actual (us-east-2,
VPC por defecto, todo con la etiqueta `Project=qaflow360`):

| Recurso | Detalle |
| --- | --- |
| RDS PostgreSQL 18 | Instancia privada `db.t4g.micro` compartida con otro proyecto: QAFlow usa su propia base `qaflow` y el usuario `qaflow_core` (sin acceso a las otras bases). Conexión con `?sslmode=verify-full`: la imagen trae las autoridades de RDS (`certs/`, `NODE_EXTRA_CA_CERTS`) |
| Sin RDS Proxy (MVP) | Para no agotar conexiones: concurrencia reservada de Lambda = 5 y `DB_POOL_MAX=2` (máximo ~10 conexiones). Con más tráfico, agregar RDS Proxy ([ADR-009](../docs/architecture/ADR-009-postgresql-con-rls.md)) |
| Security group `qaflow360-app` | De Lambda y de la tarea de migraciones. El security group de la RDS solo acepta el 5432 desde él |
| Lambda `qaflow360-api` | Tipo imagen, desde ECR (`qaflow:backend-sha-<commit>`), en la VPC, 1024 MB, 29 s. Rol `qaflow360-lambda` (logs, VPC y solo el bucket). Variables: `NODE_ENV=production`, `DATABASE_URL`, `DB_POOL_MAX=2`, `JWT_SECRET`, `S3_BUCKET`, `CORS_ORIGINS` (dominio de Amplify) |
| API Gateway HTTP API `qaflow360-api` | Delante de Lambda, URL HTTPS `https://<id>.execute-api.us-east-2.amazonaws.com`, con límite de 25 req/s (ráfaga 50). El CORS lo resuelve Express ([ADR-001](../docs/architecture/)) |
| S3 | Bucket privado `qaflow360-imagenes-<cuenta>`: bloqueo de acceso público, cifrado, solo HTTPS. Lambda llega por un *VPC endpoint* de tipo gateway (gratis, sin NAT) ([ADR-007](../docs/architecture/ADR-007-imagenes-en-s3.md)) |
| SSM Parameter Store | `/qaflow360/prod/*` (SecureString): `DATABASE_URL`, `DATABASE_ADMIN_URL` (usuario maestro de RDS), `ADMIN_PASSWORD`, `JWT_SECRET`. Los lee la tarea de migraciones |
| ECS Fargate: cluster `qaflow360`, tarea `qaflow360-migraciones` | Misma imagen; comando `["npm","run","db:migrate"]`. Rol de ejecución `qaflow360-ecs-ejecucion` (ECR, logs y esos parámetros) y rol de tarea `qaflow360-migraciones` (verificar el bucket). Registros en `/ecs/qaflow360-migraciones` |
| Amplify `qaflow360-web` | App de **despliegue manual**, sin conexión a Git: el CD sube el build (rama `main`). Regla de reescritura de SPA → `/index.html` (200) y cabeceras de seguridad (CSP con `connect-src` hacia la URL de la API, HSTS, DENY, nosniff) |

