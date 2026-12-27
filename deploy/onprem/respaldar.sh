#!/usr/bin/env bash
# QAFlow 360 · Respaldo del servidor on-premise: base de datos + capturas de evidencias y defectos.
#
#   ./respaldar.sh                          crea respaldos/AAAAMMDD-HHMMSS/{qaflow.dump,imagenes.tar.gz}
#   ./respaldar.sh --restaurar <carpeta>    restaura un respaldo (pide confirmación; borra lo actual)
#
# Programarlo todas las noches (crontab -e del usuario de despliegue):
#   30 2 * * * /opt/qaflow360/respaldar.sh >> /opt/qaflow360/respaldos/cron.log 2>&1
# Copia la carpeta respaldos/ a otro equipo o disco: un respaldo en el mismo servidor no protege
# contra una falla del disco.
set -euo pipefail
cd "$(dirname "$0")"

falla() { echo "ERROR: $*" >&2; exit 1; }
[[ -f .env && -f tags.env ]] || falla "no hay un despliegue en esta carpeta"
compose() { docker compose --env-file .env --env-file tags.env "$@"; }
proyecto="qaflow360"
conservar="$(grep -E '^RESPALDOS_CONSERVAR=' .env | cut -d= -f2- || true)"; conservar="${conservar:-14}"

if [[ "${1:-}" == "--restaurar" ]]; then
  dir="${2:-}"
  [[ -f "$dir/qaflow.dump" && -f "$dir/imagenes.tar.gz" ]] || falla "uso: $0 --restaurar respaldos/<fecha>"
  read -r -p "Esto REEMPLAZA la base y las capturas actuales por las de $dir. Escribe RESTAURAR: " ok
  [[ "$ok" == "RESTAURAR" ]] || falla "cancelado"
  compose stop web api
  # Base: se recrea entera desde el volcado (incluye esquema, datos y políticas RLS).
  compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'qaflow' AND pid <> pg_backend_pid();" \
    -c "DROP DATABASE IF EXISTS qaflow;" -c "CREATE DATABASE qaflow;"
  compose exec -T db pg_restore -U postgres -d qaflow --no-owner --exit-on-error < "$dir/qaflow.dump"
  # Capturas: se reemplaza el volumen de SeaweedFS con el servicio detenido.
  compose stop s3
  docker run --rm -v "${proyecto}_s3-data:/data" -v "$(realpath "$dir"):/respaldo:ro" alpine:3.22 \
    sh -c 'rm -rf /data/* && tar xzf /respaldo/imagenes.tar.gz -C /data'
  # migrations vuelve a dar los permisos al usuario de la API; después arrancan api y web.
  compose up -d
  echo "Restaurado desde $dir."
  exit 0
fi

destino="respaldos/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$destino"
chmod 700 respaldos

echo "==> Base de datos → $destino/qaflow.dump"
compose exec -T db pg_dump -U postgres -d qaflow -Fc > "$destino/qaflow.dump"

echo "==> Capturas → $destino/imagenes.tar.gz"
# SeaweedFS se detiene unos segundos para copiar un estado consistente; la API responde 503 a las
# imágenes mientras tanto (el resto de la aplicación sigue funcionando).
compose stop s3
docker run --rm -v "${proyecto}_s3-data:/data:ro" -v "$(realpath "$destino"):/respaldo" alpine:3.22 \
  tar czf /respaldo/imagenes.tar.gz -C /data .
compose start s3

chmod 600 "$destino"/*
echo "==> Listo: $(du -sh "$destino" | cut -f1)"

# Rotación: se conservan los últimos N respaldos.
# Las carpetas se llaman por fecha, así que el orden alfabético inverso es del más nuevo al más viejo.
mapfile -t todos < <(printf '%s\n' respaldos/2*/ | sort -r)
for viejo in "${todos[@]:conservar}"; do rm -rf -- "$viejo"; done
