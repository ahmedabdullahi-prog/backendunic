# Remote Docker Execution Bridge

This keeps the main backend on Render and runs untrusted code only on the PC that has Docker.

## Files

- `executionServer.js`: PC-only HTTP bridge with `GET /health` and authenticated `POST /execute`.
- `services/ExecutionClientService.js`: Render-side client used by the existing `/api/labs/code/run`.
- `services/CodeRunnerService.js`: shared sandbox execution logic and request validation.

## Build the sandbox image on the PC

```bash
cd backendunic
docker build -f Dockerfile.sandbox -t exam-sandbox:latest .
```

`Dockerfile.sandbox` includes Python, Node.js, GCC, G++, and `mono-mcs` for:

```bash
mcs Program.cs -out:Program.exe && mono Program.exe
```

## PC environment

Create local environment variables on the PC. Do not commit them.

```env
PORT=8080
HOST=127.0.0.1
EXECUTION_SERVER_SECRET=use-a-random-secret-at-least-32-characters
```

Start the bridge:

```bash
cd E-library-Reservation-Systems-main/Backend
npm install
npm run execution-server
```

The bridge listens on localhost by default and never exposes `/var/run/docker.sock`.

## Local Windows exam development

Install and start Docker Desktop with Linux containers enabled. From the
repository root, build the sandbox image:

```powershell
Set-Location .\backendunic
docker build -f Dockerfile.sandbox -t exam-sandbox:latest .
```

The backend automatically uses Docker Desktop's `//./pipe/docker_engine` named
pipe on Windows. Set `DOCKER_HOST=npipe:////./pipe/docker_engine` only if you
need to override that default. Keep `ENABLE_DOCKER_SANDBOX=true` to explicitly
select local sandbox execution; do not expose an unauthenticated Docker TCP
endpoint. Restart the backend after configuring the environment.

If execution reports that the daemon is unavailable, confirm `docker version`
shows both client and server versions. If it reports a missing image, run the
build command above. The backend and `/health` execution bridge report these
conditions separately; failed infrastructure setup never returns a successful
execution result.

## Render environment

Set these in Render:

```env
EXECUTION_SERVER_URL=https://your-execution-hostname.example.com
EXECUTION_SERVER_SECRET=the-same-random-secret-used-on-the-PC
ENABLE_DOCKER_SANDBOX=false
```

When `EXECUTION_SERVER_URL` is set, the Render backend does not initialize the local Docker sandbox for code runs.

## Cloudflare Tunnel

Cloudflare's current docs support publishing a local service by mapping a public hostname to a local service URL such as `http://localhost:8080`. Quick tunnels are documented for development only; use a named tunnel for production.

Example locally managed tunnel config:

```yaml
tunnel: <Tunnel-UUID>
credentials-file: /home/your-user/.cloudflared/<Tunnel-UUID>.json

ingress:
  - hostname: your-execution-hostname.example.com
    service: http://localhost:8080
  - service: http_status:404
```

Commands:

```bash
cloudflared tunnel create e-library-execution
cloudflared tunnel route dns e-library-execution your-execution-hostname.example.com
cloudflared tunnel ingress validate
cloudflared tunnel run e-library-execution
```

Only publish the execution bridge hostname. Do not publish Docker, SSH, or unrelated localhost ports.

## Test `/health`

```bash
curl http://127.0.0.1:8080/health
curl https://your-execution-hostname.example.com/health
```

Expected ready response:

```json
{
  "success": true,
  "service": "execution-bridge",
  "docker": "available",
  "sandboxImage": "available"
}
```

## Test `/execute`

No secret should fail:

```bash
curl -i -X POST http://127.0.0.1:8080/execute \
  -H "Content-Type: application/json" \
  -d '{"language":"python","code":"print(\"Hello from Python\")"}'
```

Correct secret should run:

```bash
curl -X POST http://127.0.0.1:8080/execute \
  -H "Authorization: Bearer $EXECUTION_SERVER_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"language":"python","code":"print(\"Hello from Python\")"}'
```

JavaScript:

```bash
curl -X POST http://127.0.0.1:8080/execute \
  -H "Authorization: Bearer $EXECUTION_SERVER_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"language":"javascript","code":"console.log(\"Hello from JavaScript\")"}'
```

Timeout:

```bash
curl -X POST http://127.0.0.1:8080/execute \
  -H "Authorization: Bearer $EXECUTION_SERVER_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"language":"python","code":"while True:\n    pass"}'
```

## Test existing `/code/run`

The frontend can keep calling:

```text
POST /api/labs/code/run
```

Authenticated API test:

```bash
curl -X POST https://your-render-backend.example.com/api/labs/code/run \
  -H "Authorization: Bearer <student-or-teacher-token>" \
  -H "Content-Type: application/json" \
  -d '{"language":"python","code":"print(\"Hello from Render through PC\")"}'
```

## Preserved sandbox limits

- Fixed image: `exam-sandbox:latest`
- No client-supplied Docker image, command, host paths, mounts, or Docker options
- `NetworkMode: "none"`
- `Memory: 256MB`
- `NanoCpus: 1 CPU`
- `PidsLimit: 64`
- `TIMEOUT_MS: 10000`
- `MAX_OUTPUT_CHARS: 20000`
- `MAX_CODE_CHARS: 50000`
- Temporary container removed after each run

## Reliability notes

The PC must remain powered on, Docker must be running, `npm run execution-server` must be running, and `cloudflared tunnel run ...` must be running. If the bridge or tunnel is unavailable, `/api/labs/code/run` returns a controlled service-unavailable response instead of crashing the Render backend.
