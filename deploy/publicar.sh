#!/usr/bin/env bash
# QAFlow 360 · Construye en tu PC las imágenes de producción (linux/amd64) de la API y del frontend y:
#
#   ./deploy/publicar.sh ecr    las sube a Amazon ECR (lo normal mientras el CD de GitHub no esté configurado)
#   ./deploy/publicar.sh tar    las guarda en un .tar.gz para llevarlas por scp a un servidor sin internet
#
# Etiquetas: sha-<commit> de cada repositorio (con -mod si hay cambios sin commit). Al final imprime el
# comando de despliegue para el servidor.
#
# Requisitos: Docker; los repos Backend y Frontend uno al lado del otro (o FRONTEND_DIR=/ruta).
# Para "ecr": ECR_REGISTRY=<cuenta>.dkr.ecr.<región>.amazonaws.com y un perfil de AWS en ~/.aws con
# permiso de subir al repositorio (ECR_REPOSITORY, por defecto "qaflow"; AWS_PROFILE, por defecto
# "default"). Las dos imágenes van al mismo repositorio, con etiquetas backend-sha-xxx y frontend-sha-xxx. Las llaves nunca
# se escriben en este repositorio.
set -euo pipefail

modo="${1:-}"
[[ "$modo" == "ecr" || "$modo" == "tar" ]] || { sed -n '2,13p' "$0"; exit 1; }

backend="$(cd "$(dirname "$0")/.." && pwd)"
frontend="${FRONTEND_DIR:-$backend/../Frontend}"
[[ -f "$frontend/package.json" ]] || { echo "ERROR: no encuentro el Frontend en $frontend (usa FRONTEND_DIR)" >&2; exit 1; }

etiqueta() {
  local t; t="sha-$(git -C "$1" rev-parse --short=7 HEAD)"
  [[ -z "$(git -C "$1" status --porcelain)" ]] || t="$t-mod"
  echo "$t"
}
api_tag="$(etiqueta "$backend")"; web_tag="$(etiqueta "$frontend")"
registro="${ECR_REGISTRY:-}"
if [[ "$modo" == "ecr" ]]; then
  [[ "$registro" =~ ^[0-9]{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com$ ]] || { echo "ERROR: define ECR_REGISTRY=<cuenta>.dkr.ecr.<región>.amazonaws.com" >&2; exit 1; }
else
  # En el servidor, ECR_REGISTRY de su .env debe coincidir con este nombre.
  registro="${registro:-qaflow360.local}"
fi
repo="${ECR_REPOSITORY:-qaflow}"
api="$registro/$repo:backend-$api_tag"
web="$registro/$repo:frontend-$web_tag"
[[ "$api_tag$web_tag" == *-mod* ]] && echo "AVISO: hay cambios sin commit; las etiquetas llevan -mod."

echo "==> API      $api"
docker build --platform linux/amd64 --provenance=false --sbom=false --target production -t "$api" "$backend"
echo "==> Frontend $web"
docker build --platform linux/amd64 --provenance=false --sbom=false --target production --build-arg VITE_API_URL=/api/v1 -t "$web" "$frontend"

if [[ "$modo" == "ecr" ]]; then
  region="$(cut -d. -f4 <<< "$registro")"
  echo "==> Iniciando sesión en ECR ($region, perfil ${AWS_PROFILE:-default})"
  # En Git Bash (Windows) Docker necesita la ruta en formato Windows.
  aws_dir="$HOME/.aws"; command -v cygpath >/dev/null && aws_dir="$(cygpath -w "$aws_dir")"
  MSYS_NO_PATHCONV=1 docker run --rm -v "$aws_dir:/root/.aws:ro" -e AWS_PROFILE="${AWS_PROFILE:-default}" \
    public.ecr.aws/aws-cli/aws-cli:2.27.0 ecr get-login-password --region "$region" \
    | docker login --username AWS --password-stdin "$registro"
  trap 'docker logout "$registro" >/dev/null 2>&1 || true' EXIT
  docker push "$api"
  docker push "$web"
  echo
  echo "Listo. En el servidor: ./desplegar.sh --api $api_tag --web $web_tag"
else
  archivo="qaflow360-$api_tag-$web_tag.tar.gz"
  echo "==> Guardando $archivo"
  docker save "$api" "$web" | gzip > "$archivo"
  echo
  echo "Listo ($(du -h "$archivo" | cut -f1)). Para llevarlo al servidor:"
  echo "  scp $archivo usuario@servidor:/opt/qaflow360/"
  echo "  ssh usuario@servidor 'cd /opt/qaflow360 && gunzip -c $archivo | docker load && ./desplegar.sh --local --api $api_tag --web $web_tag'"
  echo "(En el .env del servidor: ECR_REGISTRY=$registro y ECR_REPOSITORY=$repo)"
fi
