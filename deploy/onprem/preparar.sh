#!/usr/bin/env bash
# QAFlow 360 · Primera vez en el servidor: revisa Docker y crea .env con secretos aleatorios.
#
#   ./preparar.sh
#
# No sobrescribe un .env existente. Muestra UNA vez la contraseña del administrador: guárdala en tu
# gestor de contraseñas. Después completa en .env PUBLIC_URL, ECR_REGISTRY y la llave de ECR.
set -euo pipefail
cd "$(dirname "$0")"

falla() { echo "ERROR: $*" >&2; exit 1; }

command -v docker >/dev/null || falla "Docker no está instalado (README, paso 2)."
docker compose version >/dev/null 2>&1 || falla "Falta el plugin docker compose (README, paso 2)."
docker info >/dev/null 2>&1 || falla "Este usuario no puede usar Docker: agrégalo al grupo docker y vuelve a entrar."
command -v openssl >/dev/null || falla "Falta openssl (sudo apt install openssl)."
command -v curl >/dev/null || falla "Falta curl (sudo apt install curl)."
command -v flock >/dev/null || falla "Falta flock (sudo apt install util-linux)."

if [[ -f .env ]]; then
  echo "= .env ya existe: no se toca. (Para empezar de cero, bórralo a mano.)"
  exit 0
fi

# Hexadecimal: no rompe las URLs de conexión de Postgres ni el JSON de SeaweedFS.
hex() { openssl rand -hex "$1"; }
admin_pass="$(hex 12)"

umask 077
sed -e "s|^JWT_SECRET=.*|JWT_SECRET=$(hex 48)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(hex 24)|" \
    -e "s|^CORE_DB_PASSWORD=.*|CORE_DB_PASSWORD=$(hex 24)|" \
    -e "s|^S3_ACCESS_KEY=.*|S3_ACCESS_KEY=qaflow$(hex 8)|" \
    -e "s|^S3_SECRET_KEY=.*|S3_SECRET_KEY=$(hex 32)|" \
    -e "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=${admin_pass}|" \
    .env.example > .env
chmod 600 .env
# La carpeta guarda secretos (.env, s3.json, respaldos): solo su dueño entra.
chmod 700 .

cat <<EOF
+ .env creado con secretos nuevos (permisos 600).

  Contraseña del administrador (${PWD}/.env, ADMIN_PASSWORD): ${admin_pass}
  Guárdala ahora; cámbiala desde la aplicación después del primer ingreso.

Falta completar en .env: PUBLIC_URL, ECR_REGISTRY, AWS_REGION, ECR_AWS_ACCESS_KEY_ID y
ECR_AWS_SECRET_ACCESS_KEY (y ADMIN_EMAIL si quieres otro). Luego: ./desplegar.sh --api <tag> --web <tag>
EOF
