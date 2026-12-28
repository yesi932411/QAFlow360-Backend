#!/usr/bin/env bash
# QAFlow 360 · Despliega en el servidor on-premise las imágenes publicadas en Amazon ECR.
#
#   ./desplegar.sh --api sha-1a2b3c4 --web sha-5d6e7f8   ambas imágenes
#   ./desplegar.sh --api sha-1a2b3c4                      solo la API (el frontend sigue igual)
#   ./desplegar.sh                                        vuelve a levantar las etiquetas actuales
#   ./desplegar.sh --estado                               muestra lo desplegado y el historial
#   ./desplegar.sh --local --api X --web Y                sin ECR: imágenes ya cargadas con docker load
#                                                         (servidor sin internet; ver README)
#
# Pasos: inicia sesión en ECR → descarga las imágenes → levanta el stack (migraciones incluidas) →
# espera a que la API y el sitio respondan. Si algo falla, vuelve a las etiquetas anteriores.
# Lo usan tanto una persona en el servidor como el job "onprem" de GitHub Actions.
set -euo pipefail
cd "$(dirname "$0")"

falla() { echo "ERROR: $*" >&2; exit 1; }
paso() { echo; echo "==> $*"; }

api_tag="" web_tag="" local=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --api) api_tag="${2:-}"; shift 2 ;;
    --web) web_tag="${2:-}"; shift 2 ;;
    --local) local=1; shift ;;
    --estado)
      if [[ -f tags.ok ]]; then echo "Última versión sana:"; cat tags.ok; else echo "Nada desplegado todavía."; fi
      echo; tail -n 10 despliegues.log 2>/dev/null || true
      exit 0 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) falla "opción desconocida: $1 (usa --help)" ;;
  esac
done

# Sin el prefijo backend-/frontend- (lo pone el compose); ECR admite hasta 128 caracteres en total.
etiqueta_valida() { [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$ ]]; }
[[ -z "$api_tag" ]] || etiqueta_valida "$api_tag" || falla "etiqueta de API inválida: $api_tag"
[[ -z "$web_tag" ]] || etiqueta_valida "$web_tag" || falla "etiqueta de web inválida: $web_tag"

[[ -f .env ]] || falla "no existe .env: corre primero ./preparar.sh"
[[ "$(stat -c %a .env)" == "600" ]] || { chmod 600 .env; echo "(permisos de .env corregidos a 600)"; }

# Un despliegue a la vez (el job de cada repositorio puede llegar al mismo tiempo).
exec 9>.desplegar.lock
flock -w 900 9 || falla "otro despliegue lleva más de 15 minutos en curso"

# Lee solo las variables que necesita este script (sin ejecutar .env como código).
leer() { grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- || true; }
ECR_REGISTRY="$(leer ECR_REGISTRY)"; ECR_REPOSITORY="$(leer ECR_REPOSITORY)"; AWS_REGION="$(leer AWS_REGION)"
ECR_KEY="$(leer ECR_AWS_ACCESS_KEY_ID)"; ECR_SECRET="$(leer ECR_AWS_SECRET_ACCESS_KEY)"
S3_ACCESS_KEY="$(leer S3_ACCESS_KEY)"; S3_SECRET_KEY="$(leer S3_SECRET_KEY)"; S3_BUCKET="$(leer S3_BUCKET)"
HTTP_PORT="$(leer HTTP_PORT)"; HTTP_BIND="$(leer HTTP_BIND)"
S3_BUCKET="${S3_BUCKET:-qaflow-imagenes}"; HTTP_PORT="${HTTP_PORT:-80}"; AWS_REGION="${AWS_REGION:-us-east-2}"
ECR_REPOSITORY="${ECR_REPOSITORY:-qaflow}"
[[ -n "$ECR_REGISTRY" ]] || falla "completa ECR_REGISTRY en .env"
(( local )) || [[ -n "$ECR_KEY" && -n "$ECR_SECRET" ]] || falla "completa la llave de ECR en .env (o usa --local)"
[[ "$S3_ACCESS_KEY$S3_SECRET_KEY" =~ ^[A-Za-z0-9]+$ ]] || falla "S3_ACCESS_KEY y S3_SECRET_KEY deben ser alfanuméricas"
[[ "$S3_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{2,62}$ ]] || falla "S3_BUCKET inválido: $S3_BUCKET"

# Etiquetas: las pedidas, o las de la última versión que funcionó (tags.ok). tags.env es lo que se
# intenta levantar; tags.ok solo se actualiza cuando el despliegue queda sano, y es a donde se vuelve.
anterior=""
[[ -f tags.ok ]] && anterior="$(cat tags.ok)"
base="tags.ok"; [[ -f tags.ok ]] || base="tags.env"
actual_api="$(sed -n 's/^API_TAG=//p' "$base" 2>/dev/null || true)"
actual_web="$(sed -n 's/^WEB_TAG=//p' "$base" 2>/dev/null || true)"
api_tag="${api_tag:-$actual_api}"; web_tag="${web_tag:-$actual_web}"
[[ -n "$api_tag" && -n "$web_tag" ]] || falla "el primer despliegue necesita --api <tag> y --web <tag>"

# Usuario de SeaweedFS para la API: solo su bucket (leer, escribir, listar). Se regenera en cada
# despliegue desde .env, así cambiar la llave en .env basta.
umask 077
cat > s3.json <<EOF
{
  "identities": [
    {
      "name": "qaflow-api",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Read:${S3_BUCKET}", "Write:${S3_BUCKET}", "List:${S3_BUCKET}", "Tagging:${S3_BUCKET}"]
    }
  ]
}
EOF
# SeaweedFS no corre como root en su contenedor: el archivo debe ser legible (644). Lo protege la
# carpeta de despliegue, que solo abre su dueño (700).
chmod 644 s3.json
chmod 700 .

compose() { docker compose --env-file .env --env-file tags.env "$@"; }

escribir_tags() { printf 'API_TAG=%s\nWEB_TAG=%s\n' "$1" "$2" > tags.env; }

esperar_sano() {
  local host="${HTTP_BIND:-0.0.0.0}"; [[ "$host" == "0.0.0.0" ]] && host=127.0.0.1
  local url="http://${host}:${HTTP_PORT}"
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "$url/healthz" && curl -fsS -o /dev/null "$url/api/v1/health/ready"; then
      return 0
    fi
    sleep 3
  done
  return 1
}

levantar() {
  # Si la descarga o el arranque fallan se corta aquí: los contenedores viejos seguirían sanos y el
  # despliegue parecería exitoso.
  if (( local )); then
    for img in "$ECR_REPOSITORY:backend-$api_tag" "$ECR_REPOSITORY:frontend-$web_tag"; do
      docker image inspect "$ECR_REGISTRY/$img" >/dev/null 2>&1 || { echo "No está cargada: $ECR_REGISTRY/$img" >&2; return 1; }
    done
  else
    compose pull --quiet api web migrations || return 1
  fi
  compose up -d --remove-orphans || { compose logs --no-color --tail 40 migrations api; return 1; }
  # Las migraciones deben terminar en 0 (si fallan, la API no arranca).
  local salida
  for _ in $(seq 1 60); do
    salida="$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$(compose ps -aq migrations)" 2>/dev/null || true)"
    [[ "$salida" == exited* ]] && break
    sleep 3
  done
  [[ "$salida" == "exited 0" ]] || { compose logs --no-color --tail 40 migrations; return 1; }
  esperar_sano || { compose ps; compose logs --no-color --tail 40 api web; return 1; }
}

if (( ! local )); then
paso "Iniciando sesión en ECR ($ECR_REGISTRY)"
# aws-cli en un contenedor: no hay que instalarlo en el servidor. La llave solo puede leer ECR.
docker run --rm -e AWS_ACCESS_KEY_ID="$ECR_KEY" -e AWS_SECRET_ACCESS_KEY="$ECR_SECRET" -e AWS_REGION="$AWS_REGION" \
  public.ecr.aws/aws-cli/aws-cli:2.27.0 ecr get-login-password \
  | docker login --username AWS --password-stdin "$ECR_REGISTRY" >/dev/null
# El token de ECR dura 12 h; se cierra la sesión al terminar para no dejarlo guardado.
trap 'docker logout "$ECR_REGISTRY" >/dev/null 2>&1 || true' EXIT
fi

paso "Desplegando API ${api_tag} y web ${web_tag}"
escribir_tags "$api_tag" "$web_tag"
fecha="$(date -Iseconds)"
if levantar; then
  echo "$fecha OK api=$api_tag web=$web_tag" >> despliegues.log
  cp tags.env tags.ok
  # Imágenes sin usar de más de 7 días (para volver atrás se descargan de nuevo de ECR).
  (( local )) || docker image prune -af --filter "until=168h" >/dev/null
  paso "Listo: $(sed -n 's/^PUBLIC_URL=//p' .env)"
  exit 0
fi

echo "$fecha FALLÓ api=$api_tag web=$web_tag" >> despliegues.log
if [[ -n "$anterior" ]]; then
  paso "El despliegue falló: vuelvo a la última versión sana"
  echo "$anterior" > tags.env
  # Las migraciones son hacia adelante: si la nueva versión ya cambió el esquema, revisa antes de seguir.
  if levantar; then
    echo "$(date -Iseconds) REVERTIDO a $(tr '\n' ' ' < tags.env)" >> despliegues.log
    falla "se revirtió a la versión anterior; revisa los registros de arriba"
  fi
fi
falla "el despliegue falló y no hay una versión anterior sana; revisa: docker compose ps / logs"
