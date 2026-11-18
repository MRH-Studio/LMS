# Deployment Structure Repair Report

## Changes made
- Kept `Dockerfile` at the project root (`LMS-main/Dockerfile`).
- Kept GitHub Actions workflow at `.github/workflows/build.yml`.
- Restored the previous deployment model: `runs-on: self-hosted`.
- Added automatic deployment on pushes to `main`, retaining manual `workflow_dispatch`.
- Changed the build to use the root `./Dockerfile` rather than the removed `Dockerfile/Dockerfile` path.
- Adapted deployment to this current Express LMS application: port `4000`, `node src/server.js`, and the current environment variable names.
- Preserved existing course content under `/home/mrh123/data/Project-1` and mounted each configured course directory read-only at its exact `/course-content/<course-id>` path.
- Preserved payment uploads across redeployments with the named Docker volume `lms-uploads`.
- Added pre-deployment checks for required course directories and required `MONGODB_URI` / `JWT_SECRET` GitHub Actions secrets.
- Added a production `/health` check after deployment.

## Important compatibility correction
The supplied old workflow and nested Dockerfile belonged to a different application generation. They referenced a Next.js build, port `1708:3000`, `/api/admin`, and old admin/student secrets. The current uploaded project is an Express LMS using port `4000`, `/health`, `MONGODB_URI`, and `JWT_SECRET`. The old workflow was therefore used as the deployment-architecture reference, not copied verbatim.

## Required GitHub Actions secrets
Required:
- `MONGODB_URI`
- `JWT_SECRET` (at least 32 characters)

Optional, depending on enabled integrations:
- `APP_ORIGIN`
- `COOKIE_NAME`
- `MUX_SIGNING_KEY_ID`
- `MUX_SIGNING_PRIVATE_KEY`
- `MUX_SIGNED_TOKEN_TTL_SECONDS`
- `NVIDIA_API_KEY`
- `NVIDIA_API_ENDPOINT`
- `NVIDIA_API_ALLOWED_HOSTS`
- `NVIDIA_MODEL`
- `NVIDIA_REQUEST_TIMEOUT_MS`

## Validation limitations
- Docker image build and deployment were not run in this environment. They execute on the configured self-hosted runner.
- The self-hosted runner must have Docker Engine/CLI, Node.js 24, npm, curl, and permission to access Docker.
- The persistent host directory `/home/mrh123/data/Project-1` must contain the eight course directories checked by the workflow.
- The workflow deployment replaces the existing container only after tests and image build succeed. The `lms-uploads` named volume is retained.
- The current LMS source exposes an authenticated GET route for stored payment-proof images. This repair does not invent a POST upload UI or API that is not present in the supplied project; actual image submission still requires that feature to be implemented and connected to its frontend.

## Tests
Source archive inspection and configuration-path review: completed.
Live GitHub Actions run, Docker build, container start, and production health check: not run here; must be confirmed by the self-hosted runner after the repaired workflow is committed.
