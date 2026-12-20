# ADR-001 · Punto de entrada de la API: API Gateway HTTP API vs ALB vs Nginx

- Estado: propuesto (pendiente de confirmación por la integrante)
- Fecha: 2026-12-19

## Contexto

El backend es Express ejecutado en AWS Lambda; la meta es costo $0 dentro de la capa gratuita y entrega el 28/12/2026.

## Opciones

| Opción | Encaja con Lambda | Costo base | Esfuerzo |
| --- | --- | --- | --- |
| API Gateway HTTP API | Integración nativa | Pago por solicitud, sin costo fijo | Bajo |
| Application Load Balancer | Sí, como destino Lambda | Cargo por hora aunque no haya tráfico | Medio |
| Nginx en EC2/contenedor | No directamente; requiere servidor propio | Instancia encendida 24/7 | Alto (parches, TLS, disponibilidad) |

## Decisión propuesta

- **Producción (AWS):** API Gateway HTTP API delante de Lambda, como dice la propuesta. Aporta HTTPS, CORS, throttling y rutas sin servidores que mantener.
- **Desarrollo local:** Nginx como reverse proxy en Docker. Emula el gateway: `/` va al frontend y `/api` al backend, en un mismo origen.
- **ALB:** solo si el backend migra a contenedores siempre encendidos (ECS Fargate). No es el caso del MVP.

## Consecuencias

- La API queda en un dominio distinto al del frontend (Amplify): CORS restringido al origen publicado.
- Límite de payload de Lambda (~6 MB síncrono) acota la carga de Excel del módulo M05.
