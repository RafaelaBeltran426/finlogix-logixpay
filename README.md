# FinLogix Austral SpA – LogixPay (ABPro TI3062, Unidad 4)

Plataforma LogixPortal (Frontend) + LogixPay-API (Backend) desplegada en AWS con
CloudFormation y un pipeline DevSecOps en GitHub Actions.

## Estructura
| Ruta | Contenido |
|---|---|
| `frontend/` | Portal web estático en Nginx no-root (puerto 8080) |
| `backend/` | API REST Node.js 22 sin dependencias, no-root (puerto 3000) |
| `infra/template.yaml` | VPC Multi-AZ, ALB, ASG, Secrets Manager, S3, CloudTrail |
| `.github/workflows/devsecops.yml` | Gitleaks → cfn-lint/Checkov → Trivy → ECR → CloudFormation |

## Secrets requeridos en GitHub (Settings → Secrets and variables → Actions)
Credenciales temporales de AWS Academy (se renuevan en cada sesión del Learner Lab):
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_SESSION_TOKEN`

No existe ninguna credencial en el código: `JWT_SECRET` y `DEMO_USER_JSON` se generan en
AWS Secrets Manager y las instancias los inyectan como variables de entorno al arrancar.

## Prueba local del backend
```bash
docker build -t logixpay-api backend
DEMO_PASS=$(openssl rand -hex 8)
docker run --rm -p 3000:3000 --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e DEMO_USER_JSON="{\"username\":\"operador\",\"password\":\"$DEMO_PASS\"}" \
  logixpay-api
