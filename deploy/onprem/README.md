# Servidor on-premise (staging)

QAFlow 360 corre en un servidor Ubuntu con Docker Compose. Las imágenes se descargan de Amazon ECR: son
las mismas que corren en producción en AWS. Este ambiente se publica por **HTTP en la red interna**, sin
TLS. No lo expongas a internet: las contraseñas y los tokens viajarían sin cifrar.

```
navegador ──HTTP──▶ web (Nginx :80) ──/api──▶ api (Node) ──▶ db (PostgreSQL 18)
                         │                        └────────▶ s3 (SeaweedFS, capturas)
                         └── sitio estático (build de Vite)
```

Solo `web` publica un puerto. La base y el almacenamiento quedan en la red interna de Docker.

| Archivo | Qué hace |
| --- | --- |
| [compose.yaml](compose.yaml) | El stack: `db`, `s3`, `s3-init`, `migrations`, `api` y `web` |
| [preparar.sh](preparar.sh) | Primera vez: revisa Docker y crea `.env` con secretos aleatorios |
| [desplegar.sh](desplegar.sh) | Despliega las etiquetas pedidas; si algo falla, vuelve a la última versión sana |
| [respaldar.sh](respaldar.sh) | Respalda y restaura la base y las capturas |
| [.env.example](.env.example) | Variables del stack (`.env` nunca se versiona) |

## 1. Requisitos

- Ubuntu 22.04 o 24.04 en `amd64`, con 2 vCPU, 4 GB de RAM y 20 GB libres como mínimo.
- Salida a internet hacia ECR (`*.dkr.ecr.<región>.amazonaws.com` y `*.s3.<región>.amazonaws.com`) y Docker Hub.
- Un usuario IAM **solo de lectura** sobre ECR para el servidor. Se crea siguiendo [deploy/README.md](../README.md#4-usuario-iam-del-servidor-solo-lectura).

## 2. Instalar Docker

Usa el repositorio oficial de Docker, no el paquete `docker.io` de Ubuntu:

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl openssl util-linux
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
```

Crea un usuario de despliegue y dale su carpeta. Estar en el grupo `docker` equivale a ser root en ese
servidor, así que no agregues a nadie más:

```bash
sudo adduser --disabled-password --gecos "" qaflow
sudo usermod -aG docker qaflow
sudo install -d -o qaflow -g qaflow -m 700 /opt/qaflow360
```

## 3. Copiar el kit y preparar `.env`

Desde tu PC, en el repo del Backend:

```bash
scp deploy/onprem/{compose.yaml,.env.example,preparar.sh,desplegar.sh,respaldar.sh} qaflow@<servidor>:/opt/qaflow360/
```

Si el runner de GitHub está activo (paso 7), el CD actualiza estos archivos en cada despliegue.

En el servidor, como `qaflow`:

```bash
cd /opt/qaflow360 && chmod +x *.sh
./preparar.sh          # crea .env (600) y muestra UNA vez la contraseña del administrador
nano .env              # completa PUBLIC_URL, HTTP_BIND, ECR_REGISTRY, ECR_REPOSITORY, AWS_REGION y la llave de ECR
```

| Variable | Ejemplo | Nota |
| --- | --- | --- |
| `PUBLIC_URL` | `http://192.168.1.50` | Es la URL que abren los usuarios; también es el origen permitido por CORS |
| `HTTP_BIND` | `192.168.1.50` | IP de la red interna (`ip -4 addr`). **Docker se salta `ufw`**: con `0.0.0.0` el sitio queda abierto en todas las interfaces |
| `ECR_REGISTRY` / `ECR_REPOSITORY` | `123456789012.dkr.ecr.us-east-2.amazonaws.com` / `qaflow` | Registro sin el nombre del repositorio, y el repositorio aparte |
| `ECR_AWS_ACCESS_KEY_ID` / `ECR_AWS_SECRET_ACCESS_KEY` | | Llave del usuario IAM de solo lectura |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | | El primer despliegue crea esta cuenta. Cambiarlas después en `.env` no cambia la cuenta: hazlo desde la aplicación |

`preparar.sh` genera `JWT_SECRET`, las contraseñas de PostgreSQL y la llave de SeaweedFS. No las
reutilices en otro ambiente.

## 4. Desplegar

Las etiquetas son `sha-<commit>` de cada repositorio de código, sin el prefijo: en ECR están como
`backend-sha-…` y `frontend-sha-…`, y el prefijo lo pone el compose. Las publica el CD de GitHub o
[deploy/publicar.sh](../publicar.sh) desde tu PC.

```bash
./desplegar.sh --api sha-1a2b3c4 --web sha-5d6e7f8   # primera vez: las dos
./desplegar.sh --api sha-9f8e7d6                     # luego: solo lo que cambió
./desplegar.sh --estado                              # versión sana actual e historial
```

En cada despliegue el script:

1. Inicia sesión en ECR. Usa la imagen de `aws-cli`, así que no hay que instalarlo, y cierra la sesión al terminar.
2. Descarga las imágenes.
3. Levanta el stack. `migrations` aplica las migraciones SQL, sincroniza los permisos del RBAC y crea el administrador.
4. Espera a que `/healthz` y `/api/v1/health/ready` respondan.

Si algo falla, vuelve solo a la última versión sana (`tags.ok`). Las migraciones solo van hacia
adelante: si la versión nueva ya cambió el esquema, revisa antes de volver atrás. Cada intento queda en
`despliegues.log`.

**Para volver atrás**, despliega una etiqueta anterior: `./desplegar.sh --api sha-<anterior>`.

### Desde el CD de GitHub

Cada push a `develop` publica la imagen en ECR. En **Actions → CI → Despliegue (CD) → Publicar imagen en
ECR**, el resumen trae los comandos listos para copiar:

1. Entra por SSH desde un equipo de la red interna, por ejemplo la Kali.
2. Actualiza el kit (`compose.yaml` y scripts) desde ese mismo commit con `curl`. El Backend es público
   y el servidor tiene internet saliente.
3. Corre `./desplegar.sh --api <etiqueta>`, o `--web <etiqueta>` en el caso del Frontend.

GitHub no necesita llegar al servidor ni guarda llaves SSH: el servidor descarga la imagen de ECR.
Configura `ONPREM_SSH` (por ejemplo `qaflow@192.168.1.50`) para que el comando salga con tu destino.

### Sin internet en el servidor

Desde tu PC, `./deploy/publicar.sh tar` construye las dos imágenes y las guarda en un `.tar.gz`. El
script imprime los comandos de `scp`, `docker load` y `./desplegar.sh --local ...`. Con `--local` no se
usa ECR. `ECR_REGISTRY` y `ECR_REPOSITORY` en `.env` deben coincidir con los que usó el script
(`qaflow360.local` y `qaflow` por defecto). Las imágenes de PostgreSQL y SeaweedFS también tienen que estar en el servidor: llévalas con
`docker save postgres:18-alpine chrislusf/seaweedfs:4.59`.

## 5. Firewall

```bash
sudo ufw allow from 192.168.1.0/24 to any port 22 proto tcp   # SSH solo desde la red interna
sudo ufw enable
```

El puerto 80 lo controla `HTTP_BIND`, no `ufw`; revisa el paso 3. Una regla de `ufw` no lo cierra.

## 6. Respaldos

```bash
./respaldar.sh                                         # respaldos/AAAAMMDD-HHMMSS/{qaflow.dump,imagenes.tar.gz}
./respaldar.sh --restaurar respaldos/20261227-023000   # pide escribir RESTAURAR; reemplaza lo actual
```

- El respaldo de la base es un `pg_dump`, así que no detiene la aplicación. Las capturas se copian con SeaweedFS detenido unos segundos.
- Se conservan los últimos `RESPALDOS_CONSERVAR` (14 por defecto).
- Prográmalo con `crontab -e`: `30 2 * * * /opt/qaflow360/respaldar.sh >> /opt/qaflow360/respaldos/cron.log 2>&1`.
- Copia `respaldos/` a otro equipo: un respaldo en el mismo disco no protege contra una falla del disco.
- Guarda también una copia de `.env` en un lugar seguro y separado de los respaldos. Contiene el `JWT_SECRET` y las contraseñas. Si se pierde, la base se restaura igual en un servidor nuevo con otro `.env`, pero todas las sesiones abiertas se cierran.

## 7. Despliegue automático desde GitHub (opcional, en lugar del SSH manual)

Con un runner *self-hosted* en el servidor, cada push a `develop` despliega solo: el CD publica la
imagen en ECR y el runner corre `desplegar.sh`. El servidor no abre puertos de entrada, porque el runner
es el que se conecta a GitHub.

> **Riesgo, léelo antes de activarlo.** El repositorio del Backend es público. GitHub desaconseja los
> runners self-hosted en repos públicos: un pull request desde un fork puede cambiar el workflow y correr
> código en tu servidor. Si lo activas:
>
> - en **Settings → Actions → General → Fork pull request workflows**, elige *Require approval for all external contributors*;
> - no apruebes workflows de forks sin leer el cambio;
> - deja `ONPREM_RUNNER` en `false` mientras no lo necesites. El despliegue manual del paso 4 hace exactamente lo mismo.

Para instalarlo, como `qaflow` en el servidor, crea un runner por repositorio (Backend y Frontend), cada
uno en su carpeta. GitHub da la URL y el token en **Settings → Actions → Runners → New self-hosted
runner → Linux x64**:

```bash
mkdir -p ~/runner-backend && cd ~/runner-backend
# descarga y descomprime el runner (los comandos exactos los da GitHub en esa página)
./config.sh --url https://github.com/<dueño>/QAFlow360-Backend --token <TOKEN> \
  --name qaflow-onprem-backend --labels qaflow-onprem --unattended
sudo ./svc.sh install qaflow && sudo ./svc.sh start
```

Repite el procedimiento en `~/runner-frontend` con el repo del Frontend. Después configura en los dos
repositorios las variables `ONPREM_RUNNER=true` y `ONPREM_URL` ([deploy/README.md](../README.md#5-variables-de-github-actions)).
Crea también el environment `staging` en cada repo.
