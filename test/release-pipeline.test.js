import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import YAML from "yaml";

// Blinda las invariantes del pipeline de Release Promotion (T2, S1/S2/S3) sin
// red ni Docker: parsea los workflows y verifica la forma del grafo. Las
// pruebas de comportamiento de los pasos viven fuera de este archivo; acá se
// congela lo que no debe cambiar por accidente.
const WORKFLOWS_DIR = new URL("../.github/workflows/", import.meta.url);

const workflowFiles = readdirSync(WORKFLOWS_DIR)
  .filter((file) => /\.ya?ml$/.test(file))
  .sort();

const workflows = Object.fromEntries(
  workflowFiles.map((file) => [
    file,
    YAML.parse(readFileSync(new URL(file, WORKFLOWS_DIR), "utf8")),
  ]),
);

const jobsOf = (file) => Object.entries(workflows[file].jobs ?? {});

const stepsOf = (file, jobId) => workflows[file].jobs[jobId].steps ?? [];

const stepsWithRun = (file) =>
  jobsOf(file).flatMap(([, job]) =>
    (job.steps ?? []).filter((step) => typeof step.run === "string"),
  );

const runScriptsOf = (file) => stepsWithRun(file).map((step) => step.run);

const stepsUsing = (file, actionPrefix) =>
  jobsOf(file).flatMap(([jobId, job]) =>
    (job.steps ?? [])
      .filter(
        (step) =>
          typeof step.uses === "string" && step.uses.startsWith(actionPrefix),
      )
      .map((step) => ({ jobId, step })),
  );

const isBuildPush = (step) =>
  typeof step.uses === "string" &&
  step.uses.startsWith("docker/build-push-action");

/**
 * Extrae la regex de la primera condición `[[ … =~ <regex> ]]` del script.
 * Sirve para probar el patrón realmente usado por el workflow en vez de
 * repetirlo en el test.
 */
function regexAfterMatchOperator(script) {
  const line = script.split("\n").find((candidate) => candidate.includes("=~"));

  assert.ok(line, `no se encontró una condición "=~" en el script:\n${script}`);

  return new RegExp(
    line
      .slice(line.indexOf("=~") + 2)
      .replace(/\s*\]\].*$/, "")
      .trim(),
  );
}

const findStep = (file, jobId, predicate) => {
  const steps = stepsOf(file, jobId);
  const index = steps.findIndex(predicate);

  assert.notEqual(index, -1, `${file}/${jobId}: paso no encontrado`);

  return { index, step: steps[index], steps };
};

const namedStep = (file, jobId, name) => {
  const step = stepsOf(file, jobId).find((candidate) => candidate.name === name);

  assert.ok(step, `${file}/${jobId}: falta el paso "${name}"`);
  assert.equal(
    typeof step.run,
    "string",
    `${file}/${jobId}: el paso "${name}" no tiene run`,
  );

  return step;
};

// --- Harness de los pasos de promote.yml -----------------------------------
// Cada paso se ejecuta de verdad con bash + jq y un `railway` simulado: así se
// prueba el comportamiento observable (código de salida, JSON enviado,
// read-back, polling de estado) sin Railway, sin red y sin Docker. El estado
// temporal vive en el directorio de temporarios del sistema.
const IMAGE_REF = `ghcr.io/acme/hospital-api@sha256:${"a".repeat(64)}`;
const OTHER_IMAGE_REF = `ghcr.io/acme/hospital-api@sha256:${"b".repeat(64)}`;

const readbackWith = (image, { includeService = true } = {}) => ({
  data: {
    environment: {
      serviceInstances: {
        edges: [
          {
            node: {
              serviceId: "svc-otro",
              serviceName: "web",
              source: { image: OTHER_IMAGE_REF },
              latestDeployment: { id: "dep-viejo", status: "SUCCESS" },
            },
          },
          ...(includeService
            ? [
                {
                  node: {
                    serviceId: "svc-api",
                    serviceName: "api",
                    source: { image },
                    latestDeployment: null,
                  },
                },
              ]
            : []),
        ],
      },
    },
  },
});

// `railway` simulado: reconoce la consulta GraphQL por el nombre de la
// mutación/query y responde con archivos de STUB_DIR (payload y exit code).
const RAILWAY_STUB = `#!/usr/bin/env bash
set -uo pipefail
printf '%s\\n' "$*" >> "\${STUB_DIR}/calls.log"

command_name="\${1:-}"
shift || true

case "\${command_name}" in
  api)
    query="\${1:-}"
    shift || true
    variables=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --variables)
          variables="\${2:-}"
          shift 2
          ;;
        *) shift ;;
      esac
    done
    printf '%s\\0' "\${variables}" >> "\${STUB_DIR}/variables.log"

    case "\${query}" in
      *serviceInstanceUpdate*) response="update" ;;
      *serviceInstanceDeployV2*) response="deploy" ;;
      *serviceInstances*) response="readback" ;;
      *deployment*) response="status" ;;
      *)
        echo "stub railway: consulta no soportada" >&2
        exit 90
        ;;
    esac

    if [ "\${response}" = "status" ]; then
      # Una línea de statuses por consulta; la última se repite.
      calls=0
      if [ -f "\${STUB_DIR}/status.calls" ]; then
        calls="$(cat "\${STUB_DIR}/status.calls")"
      fi
      calls=$((calls + 1))
      printf '%s' "\${calls}" > "\${STUB_DIR}/status.calls"
      state="$(sed -n "\${calls}p" "\${STUB_DIR}/statuses" 2>/dev/null || true)"
      if [ -z "\${state}" ]; then
        state="$(tail -n 1 "\${STUB_DIR}/statuses")"
      fi
      jq -n --arg state "\${state}" '{data: {deployment: {status: $state}}}'
    else
      cat "\${STUB_DIR}/\${response}.json"
    fi

    if [ -f "\${STUB_DIR}/\${response}.exit" ]; then
      exit "$(cat "\${STUB_DIR}/\${response}.exit")"
    fi
    ;;
  *)
    echo "stub railway: subcomando no soportado: \${command_name}" >&2
    exit 91
    ;;
esac
`;

// `curl` simulado: registra los argumentos y devuelve /api/health del stub.
const CURL_STUB = `#!/usr/bin/env bash
set -uo pipefail
printf '%s\\n' "$*" >> "\${STUB_DIR}/curl.log"
cat "\${STUB_DIR}/health.json"
`;

const DEFAULT_ENV = {
  RAILWAY_PROJECT_ID: "proj-1",
  RAILWAY_ENVIRONMENT_ID: "env-1",
  RAILWAY_SERVICE_ID: "svc-api",
  IMAGE_REF,
};

const stubFiles = (overrides) => ({
  "update.json": JSON.stringify({ data: { serviceInstanceUpdate: true } }),
  "readback.json": JSON.stringify(readbackWith(IMAGE_REF)),
  "deploy.json": JSON.stringify({ data: { serviceInstanceDeployV2: "dep-1" } }),
  statuses: "SUCCESS\n",
  "health.json": JSON.stringify({ status: "ok", version: "1.0.0" }),
  ...overrides,
});

/**
 * Ejecuta el `run` de un paso de promote.yml con PATH apuntando a los stubs.
 * Devuelve la salida combinada, el GITHUB_OUTPUT/STEP_SUMMARY y los logs de
 * los stubs (llamadas, variables enviadas, URLs pedidas a curl).
 */
function runPromoteStep(t, name, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "promote-step-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const binDir = join(dir, "bin");
  mkdirSync(binDir);
  writeFileSync(join(binDir, "railway"), RAILWAY_STUB, { mode: 0o755 });
  if (options.withCurl) {
    writeFileSync(join(binDir, "curl"), CURL_STUB, { mode: 0o755 });
  }

  for (const [fileName, content] of Object.entries(
    stubFiles(options.stub),
  )) {
    writeFileSync(join(dir, fileName), content);
  }
  for (const [fileName, code] of Object.entries(options.exit ?? {})) {
    writeFileSync(join(dir, fileName), String(code));
  }

  const scriptPath = join(dir, "step.sh");
  writeFileSync(scriptPath, namedStep("promote.yml", "promote", name).run);
  writeFileSync(join(dir, "github_output"), "");
  writeFileSync(join(dir, "github_summary"), "");

  const result = spawnSync("bash", [scriptPath], {
    encoding: "utf8",
    // Un paso que se cuelga (por ejemplo un polling sin tope) no puede colgar
    // la suite: se corta y el caso falla con la salida parcial.
    timeout: options.timeoutMs ?? 30_000,
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      STUB_DIR: dir,
      GITHUB_OUTPUT: join(dir, "github_output"),
      GITHUB_STEP_SUMMARY: join(dir, "github_summary"),
      TAG: "v1.0.0",
      VERSION: "1.0.0",
      PRODUCTION_URL: "https://api.example.com",
      DEPLOYMENT_ID: "dep-1",
      ...DEFAULT_ENV,
      ...(options.env ?? {}),
    },
  });

  const read = (fileName) => {
    const path = join(dir, fileName);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };

  return {
    dir,
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    githubOutput: read("github_output"),
    githubSummary: read("github_summary"),
    calls: read("calls.log"),
    variables: read("variables.log"),
    curl: read("curl.log"),
  };
}

const lastJsonArgument = (log) => {
  // Cada invocación deja su JSON separado por NUL (jq -n lo imprime en varias
  // líneas).
  const value = log
    .split("\0")
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .at(-1);

  assert.ok(value, "el stub no registró ninguna llamada con JSON");

  return JSON.parse(value);
};

describe("Release pipeline: single build, deploy never builds", () => {
  it("has exactly one build-push step that pushes, and it lives in release.yml", () => {
    const pushing = workflowFiles.flatMap((file) =>
      jobsOf(file).flatMap(([jobId, job]) =>
        (job.steps ?? [])
          .filter((step) => isBuildPush(step) && step.with?.push === true)
          .map((step) => ({ file, jobId, step })),
      ),
    );

    assert.equal(
      pushing.length,
      1,
      `se esperaba un único build con push, hay ${pushing.length}`,
    );
    assert.equal(pushing[0].file, "release.yml");
  });

  it("keeps every non-pushing build in ci.yml", () => {
    const nonPushing = workflowFiles.flatMap((file) =>
      jobsOf(file).flatMap(([jobId, job]) =>
        (job.steps ?? [])
          .filter((step) => isBuildPush(step) && step.with?.push !== true)
          .map((step) => ({ file, jobId })),
      ),
    );

    assert.ok(nonPushing.length > 0, "ci.yml debe compilar la imagen sin push");
    for (const build of nonPushing) {
      assert.equal(build.file, "ci.yml", `${build.file} compila la imagen`);
    }
  });

  it("promote.yml never builds (no build-push, docker build or railway up)", () => {
    const builds = jobsOf("promote.yml")
      .flatMap(([, job]) => job.steps ?? [])
      .filter((step) => isBuildPush(step));

    assert.equal(builds.length, 0);

    for (const script of runScriptsOf("promote.yml")) {
      assert.doesNotMatch(script, /\bdocker\s+build\b/);
      assert.doesNotMatch(script, /\bdocker\s+buildx\s+build\b/);
      // `railway up` subiría el código para que Railway construya: eso rompe
      // "el artefacto es el digest publicado".
      assert.doesNotMatch(script, /\brailway\s+up\b/);
    }
  });
});

describe("Trunk-based development (S2)", () => {
  it("runs ci on pull_request to main, push to main and workflow_call", () => {
    assert.deepEqual(Object.keys(workflows["ci.yml"].on).sort(), [
      "pull_request",
      "push",
      "workflow_call",
    ]);
    assert.deepEqual(workflows["ci.yml"].on.pull_request.branches, ["main"]);
    assert.deepEqual(workflows["ci.yml"].on.push.branches, ["main"]);
  });

  it("declares no environment branch names in any trigger", () => {
    for (const file of workflowFiles) {
      for (const [event, trigger] of Object.entries(workflows[file].on ?? {})) {
        if (trigger === null || typeof trigger !== "object") continue;

        for (const key of ["branches", "branches-ignore"]) {
          if (!(key in trigger)) continue;
          assert.equal(key, "branches", `${file} filtra ${event} con ${key}`);
          assert.deepEqual(trigger[key], ["main"], `${file} filtra ${event}`);
        }
      }
    }
  });

  it("produces the artifact only from a SemVer tag (release.yml)", () => {
    assert.deepEqual(workflows["release.yml"].on.push.tags, ["v*.*.*"]);

    for (const file of workflowFiles.filter((name) => name !== "release.yml")) {
      assert.equal(
        workflows[file].on?.push?.tags,
        undefined,
        `${file} no debe dispararse por tags`,
      );
    }
  });
});

describe("Promotion to production (S1/S3/S5)", () => {
  it("listens to published releases and to a manual tag dispatch", () => {
    assert.deepEqual(workflows["promote.yml"].on.release.types, ["released"]);
    assert.ok(workflows["promote.yml"].on.workflow_dispatch.inputs.tag);
  });

  it("runs inside the production environment", () => {
    assert.equal(
      workflows["promote.yml"].jobs.promote.environment.name,
      "production",
    );
  });

  it("resolves the digest from the registry without rebuilding", () => {
    const scripts = runScriptsOf("promote.yml").join("\n");

    assert.match(scripts, /imagetools\s+inspect/);
    // La referencia desplegable es imagen@digest, no un tag móvil.
    assert.match(scripts, /@\$\{?digest/);
  });

  it("validates the digest shape with ^sha256:[0-9a-f]{64}$", () => {
    const { step } = findStep(
      "promote.yml",
      "promote",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("sha256:[0-9a-f]{64}"),
    );
    const digestPattern = regexAfterMatchOperator(step.run);

    assert.match("sha256:" + "a".repeat(64), digestPattern);
    assert.doesNotMatch("sha256:" + "a".repeat(63), digestPattern);
    assert.doesNotMatch("sha256:" + "A".repeat(64), digestPattern);
    assert.doesNotMatch("sha512:" + "a".repeat(64), digestPattern);
  });

  it("points the Railway service at that digest with serviceInstanceUpdate", () => {
    const step = namedStep(
      "promote.yml",
      "promote",
      "Apuntar el servicio a la imagen por digest",
    );

    // La primera corrida real (v1.0.0) demostró que `railway environment edit
    // --service-config … source.image` responde exit 0 sin aplicar nada.
    assert.match(step.run, /railway api/);
    assert.match(step.run, /serviceInstanceUpdate/);
    assert.match(step.run, /source: \{ image: \$img \}/);
    // Los valores entran al JSON con --arg: nunca interpolados en el texto.
    assert.match(step.run, /jq -n/);
    assert.match(step.run, /--arg s/);
    assert.match(step.run, /--arg e/);
    assert.match(step.run, /--arg img/);
    assert.match(step.run, /IMAGE_REF/);
    assert.match(step.run, /::error::/);
    assert.match(step.run, /exit 1/);
  });

  it("reads the applied source back and compares it with the digest", () => {
    const step = namedStep(
      "promote.yml",
      "promote",
      "Verificar la fuente aplicada (read-back)",
    );

    assert.match(step.run, /railway api/);
    assert.match(step.run, /serviceInstances/);
    assert.match(step.run, /source \{ image \}/);
    assert.match(step.run, /RAILWAY_SERVICE_ID/);
    assert.match(step.run, /IMAGE_REF/);
    // Comparación exacta contra la referencia por digest.
    assert.match(step.run, /\[ "\$\{applied\}" != "\$\{IMAGE_REF\}" \]/);
    assert.match(step.run, /exit 1/);
  });

  it("deploys with serviceInstanceDeployV2 and polls the deployment status", () => {
    const deploy = namedStep(
      "promote.yml",
      "promote",
      "Desplegar el servicio desde su fuente",
    );

    // `railway redeploy --from-source` respondió {"success":true} sin crear
    // ningún deployment: el id tiene que venir de la mutación.
    assert.match(deploy.run, /railway api/);
    assert.match(deploy.run, /serviceInstanceDeployV2/);
    assert.match(deploy.run, /deployment_id=\$\{deployment_id\}/);
    assert.match(deploy.run, /exit 1/);

    const poll = namedStep(
      "promote.yml",
      "promote",
      "Esperar a que el deployment termine",
    );

    assert.equal(
      poll.env?.DEPLOYMENT_ID,
      "${{ steps.deploy.outputs.deployment_id }}",
    );
    assert.match(poll.run, /deployment\(id: \$id\) \{ status \}/);
    // Éxito y estados terminales de fallo, más un tope de espera.
    assert.match(poll.run, /SUCCESS\)/);
    for (const status of ["FAILED", "CRASHED", "REMOVED", "SKIPPED"]) {
      assert.match(poll.run, new RegExp(status));
    }
    assert.match(poll.run, /DEPLOY_TIMEOUT_SECONDS/);
    assert.match(poll.run, /::error::/);
    assert.match(poll.run, /exit 1/);
  });

  it("never uses the CLI commands that silently did nothing", () => {
    for (const script of runScriptsOf("promote.yml")) {
      assert.doesNotMatch(script, /railway environment edit/);
      assert.doesNotMatch(script, /railway redeploy/);
      assert.doesNotMatch(script, /\brailway up\b/);
    }
  });

  it("prints the deployment id in the job summary", () => {
    const summary = namedStep("promote.yml", "promote", "Job summary");

    assert.equal(
      summary.env?.DEPLOYMENT_ID,
      "${{ steps.deploy.outputs.deployment_id }}",
    );
    assert.match(summary.run, /DEPLOYMENT_ID/);
  });

  it("never prints the Railway token", () => {
    for (const script of runScriptsOf("promote.yml")) {
      assert.doesNotMatch(script, /echo[^\n]*\$\{?RAILWAY_TOKEN\b/);
      assert.doesNotMatch(script, /set\s+-[a-z]*x/);
    }
  });
});

describe("Promote: aplicar la fuente por GraphQL", () => {
  const STEP = "Apuntar el servicio a la imagen por digest";

  it("applies source.image and sends the ids as --arg JSON", (t) => {
    const result = runPromoteStep(t, STEP);

    assert.equal(result.status, 0, result.output);
    assert.match(result.calls, /serviceInstanceUpdate/);
    assert.deepEqual(lastJsonArgument(result.variables), {
      s: "svc-api",
      e: "env-1",
      img: IMAGE_REF,
    });
    assert.match(result.output, /Fuente del servicio apuntada/);
  });

  it("builds the variables JSON with jq --arg, so values are never interpolated", (t) => {
    const weird = 'ghcr.io/acme/hospital-api@sha256:"con comillas" $HOME \\n';
    const result = runPromoteStep(t, STEP, { env: { IMAGE_REF: weird } });

    assert.equal(result.status, 0, result.output);
    assert.equal(lastJsonArgument(result.variables).img, weird);
  });

  it("fails when the mutation returns GraphQL errors", (t) => {
    const result = runPromoteStep(t, STEP, {
      stub: {
        "update.json": JSON.stringify({ errors: [{ message: "not authorized" }] }),
      },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.match(result.output, /not authorized/);
  });

  it("fails when the mutation does not confirm the change", (t) => {
    const result = runPromoteStep(t, STEP, {
      stub: {
        "update.json": JSON.stringify({
          committed: false,
          message: "No changes to apply",
          staged: false,
        }),
      },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.match(result.output, /serviceInstanceUpdate/);
  });

  it("fails when the CLI exits non-zero or the response is not JSON", (t) => {
    const failed = runPromoteStep(t, STEP, {
      stub: { "update.json": "Network error\\n" },
      exit: { "update.exit": 1 },
    });

    assert.notEqual(failed.status, 0);
    assert.match(failed.output, /::error::/);

    const garbage = runPromoteStep(t, STEP, {
      stub: { "update.json": "not json\\n" },
    });

    assert.notEqual(garbage.status, 0);
    assert.match(garbage.output, /::error::/);
  });
});

describe("Promote: read-back de la fuente aplicada", () => {
  const STEP = "Verificar la fuente aplicada (read-back)";

  it("passes when the service instance has source.image equal to the digest", (t) => {
    const result = runPromoteStep(t, STEP);

    assert.equal(result.status, 0, result.output);
    assert.match(result.calls, /serviceInstances/);
    assert.match(result.output, /Read-back OK/);
    assert.deepEqual(lastJsonArgument(result.variables), { id: "env-1" });
  });

  it("fails when the applied image is not the digest ref", (t) => {
    const result = runPromoteStep(t, STEP, {
      stub: { "readback.json": JSON.stringify(readbackWith(OTHER_IMAGE_REF)) },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.ok(result.output.includes(IMAGE_REF), result.output);
    assert.ok(result.output.includes(OTHER_IMAGE_REF), result.output);
  });

  it("fails when the environment no longer lists the service", (t) => {
    const result = runPromoteStep(t, STEP, {
      stub: {
        "readback.json": JSON.stringify(
          readbackWith(IMAGE_REF, { includeService: false }),
        ),
      },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
  });

  it("fails when the read-back returns GraphQL errors", (t) => {
    const result = runPromoteStep(t, STEP, {
      stub: { "readback.json": JSON.stringify({ errors: [{ message: "boom" }] }) },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
  });
});

describe("Promote: deploy y polling del estado", () => {
  const DEPLOY = "Desplegar el servicio desde su fuente";
  const POLL = "Esperar a que el deployment termine";

  it("captures the deployment id from serviceInstanceDeployV2", (t) => {
    const result = runPromoteStep(t, DEPLOY);

    assert.equal(result.status, 0, result.output);
    assert.match(result.calls, /serviceInstanceDeployV2/);
    assert.deepEqual(lastJsonArgument(result.variables), { s: "svc-api", e: "env-1" });
    assert.match(result.githubOutput, /deployment_id=dep-1/);
  });

  it("fails when the deployment id is empty or missing", (t) => {
    for (const payload of [
      { data: { serviceInstanceDeployV2: null } },
      { data: { serviceInstanceDeployV2: "" } },
      { data: {} },
    ]) {
      const result = runPromoteStep(t, DEPLOY, {
        stub: { "deploy.json": JSON.stringify(payload) },
      });

      assert.notEqual(result.status, 0, JSON.stringify(payload));
      assert.match(result.output, /::error::/);
      assert.doesNotMatch(result.githubOutput, /deployment_id=/);
    }
  });

  it("fails when the deploy mutation returns GraphQL errors", (t) => {
    const result = runPromoteStep(t, DEPLOY, {
      stub: { "deploy.json": JSON.stringify({ errors: [{ message: "nope" }] }) },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.match(result.output, /nope/);
  });

  it("continues when the deployment reaches SUCCESS", (t) => {
    const result = runPromoteStep(t, POLL, {
      stub: { statuses: "BUILDING\nSUCCESS\n" },
    });

    assert.equal(result.status, 0, result.output);
    assert.match(result.calls, /deployment\(id/);
    assert.match(result.output, /SUCCESS/);
  });

  it("fails with the status when the deployment FAILED, CRASHED or was removed", (t) => {
    for (const status of ["FAILED", "CRASHED", "REMOVED", "SKIPPED"]) {
      const result = runPromoteStep(t, POLL, {
        stub: { statuses: `BUILDING\n${status}\n` },
      });

      assert.notEqual(result.status, 0, status);
      assert.match(result.output, /::error::/);
      assert.ok(result.output.includes(status), result.output);
    }
  });

  it("fails when the deployment does not finish before the timeout", (t) => {
    const result = runPromoteStep(t, POLL, {
      stub: { statuses: "BUILDING\\n" },
      env: { DEPLOY_TIMEOUT_SECONDS: "1", DEPLOY_POLL_INTERVAL: "1" },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.match(result.output, /no terminó/);
  });
});

describe("Smoke test: normalización de PRODUCTION_URL", () => {
  const STEP = "Smoke test (GET /api/health)";

  it("prepends https:// when the variable has no scheme and follows redirects", (t) => {
    const result = runPromoteStep(t, STEP, {
      withCurl: true,
      env: { PRODUCTION_URL: "hospital-api-production-xxxx.up.railway.app" },
    });

    assert.equal(result.status, 0, result.output);
    // -fsSL: -L sigue el 301 del proxy (la corrida real se quedaba con un 301
    // sin cuerpo porque curl pegaba a http://).
    assert.match(result.curl, /-fsSL/);
    assert.match(
      result.curl,
      /https:\/\/hospital-api-production-xxxx\.up\.railway\.app\/api\/health/,
    );
  });

  it("strips a trailing slash and keeps an explicit scheme", (t) => {
    const result = runPromoteStep(t, STEP, {
      withCurl: true,
      env: { PRODUCTION_URL: "https://api.example.com/" },
    });

    assert.equal(result.status, 0, result.output);
    assert.match(result.curl, /https:\/\/api\.example\.com\/api\/health/);
    assert.doesNotMatch(result.curl, /\/\/api\/health/);
  });

  it("keeps failing when the served version is not the promoted one", (t) => {
    const result = runPromoteStep(t, STEP, {
      withCurl: true,
      env: {
        PRODUCTION_URL: "api.example.com",
        SMOKE_TIMEOUT_SECONDS: "1",
        SMOKE_POLL_INTERVAL: "1",
      },
      stub: { "health.json": JSON.stringify({ status: "ok", version: "0.9.0" }) },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.output, /::error::/);
    assert.match(result.output, /version=1\.0\.0/);
  });
});

describe("Release validation", () => {
  it("rejects tags that are not strict SemVer", () => {
    const { step } = findStep(
      "release.yml",
      "validate",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("=~") &&
        candidate.run.includes("v(0|"),
    );
    const semver = regexAfterMatchOperator(step.run);

    for (const tag of ["v1.2.3", "v0.0.1", "v10.20.30", "v1.2.3-rc.1"]) {
      assert.match(tag, semver);
    }

    for (const tag of ["v1.2", "v1", "1.2.3", "version1.2.3", "v1.2.3.4"]) {
      assert.doesNotMatch(tag, semver);
    }
  });

  it("rejects leading zeros in the core version", () => {
    const { step } = findStep(
      "release.yml",
      "validate",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("=~") &&
        candidate.run.includes("v(0|"),
    );
    const semver = regexAfterMatchOperator(step.run);

    for (const tag of ["v01.2.3", "v1.02.3", "v1.2.03"]) {
      assert.doesNotMatch(tag, semver);
    }
  });

  it("accepts only SemVer prerelease identifiers", () => {
    const { step } = findStep(
      "release.yml",
      "validate",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("=~") &&
        candidate.run.includes("v(0|"),
    );
    const semver = regexAfterMatchOperator(step.run);

    // Identificadores separados por punto, no vacíos, sin ceros a la izquierda
    // en los numéricos (semver.org §9).
    for (const tag of ["v1.2.3-rc.1", "v1.2.3-beta", "v1.2.3-0", "v1.2.3-alpha-1"]) {
      assert.match(tag, semver);
    }

    for (const tag of [
      "v1.2.3-01",
      "v1.2.3-rc..1",
      "v1.2.3-",
      "v1.2.3-rc.1+build.5",
      "v1.2.3-rc.01",
      "v1.2.3+build.5",
    ]) {
      assert.doesNotMatch(tag, semver);
    }
  });

  it("requires the tagged commit to be an ancestor of origin/main", () => {
    const { step } = findStep(
      "release.yml",
      "validate",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("merge-base"),
    );

    assert.match(step.run, /git\s+merge-base\s+--is-ancestor/);
    assert.match(step.run, /origin\/main/);
    assert.match(step.run, /::error::/);
    assert.match(step.run, /exit 1/);
  });
});

describe("Immutable artifacts (S1): a version is built once", () => {
  const buildJob = () =>
    findStep("release.yml", "build", (step) => isBuildPush(step));

  it("checks whether the version tag already exists before building", () => {
    const { index: buildIndex, steps } = buildJob();
    const guardIndexes = steps
      .map((step, index) => ({ step, index }))
      .filter(
        ({ step }) =>
          typeof step.run === "string" &&
          /imagetools\s+inspect/.test(step.run),
      );

    assert.ok(
      guardIndexes.length > 0,
      "falta el paso que verifica si la versión ya está publicada",
    );

    for (const { index } of guardIndexes) {
      assert.ok(
        index < buildIndex,
        "la verificación de tag existente debe correr antes del build",
      );
    }
  });

  it("fails the run with a ::error:: message when the version already exists", () => {
    const { steps } = buildJob();
    const guard = steps.find(
      (step) =>
        typeof step.run === "string" &&
        /imagetools\s+inspect/.test(step.run),
    );

    assert.ok(guard, "falta el paso de verificación de tag existente");
    assert.match(guard.run, /::error::/);
    assert.match(guard.run, /exit 1/);
    assert.match(guard.run, /inmutab/i);
    // Un fallo de red/permisos no puede confundirse con "no existe".
    assert.match(guard.run, /not found|manifest unknown|404/i);
  });

  it("reuses the published digest when the image came from the same commit", () => {
    const { steps } = buildJob();
    const guard = steps.find(
      (step) =>
        typeof step.run === "string" &&
        /imagetools\s+inspect/.test(step.run),
    );

    assert.ok(guard, "falta el paso de verificación de tag existente");
    assert.equal(guard.id, "guard", "el `if` del build depende de este id");
    // La revisión viaja como label OCI: mismo commit = mismo artefacto.
    assert.match(guard.run, /org\.opencontainers\.image\.revision/);
    assert.match(guard.run, /GITHUB_SHA/);
    assert.match(guard.run, /\{\{json \.Image\}\}/);
    assert.match(guard.run, /reuse=true/);
    assert.match(guard.run, /digest=/);
  });

  it("makes the build step conditional on the guard's reuse output", () => {
    const { step } = buildJob();

    assert.match(String(step.if ?? ""), /steps\.guard\.outputs\.reuse\s*!=\s*'true'/);
  });

  it("takes the published digest from the build or from the reused guard", () => {
    // Un re-run que salteó el build no tiene digest de build: si algún
    // consumidor (release, summary) lo lee solo de `steps.build`, el release
    // queda sin digest y el branch idempotente nunca se alcanza.
    const strings = (value) =>
      typeof value === "string"
        ? [value]
        : Object.values(Object(value)).flatMap(strings);
    const references = stepsOf("release.yml", "build")
      .flatMap(strings)
      .filter((candidate) => candidate.includes("steps.build.outputs.digest"));

    assert.ok(references.length > 0, "el digest debe consumirse aguas abajo");
    for (const reference of references) {
      assert.match(
        reference,
        /steps\.build\.outputs\.digest\s*\|\|\s*steps\.guard\.outputs\.digest/,
        `${reference} no resuelve el digest reutilizado`,
      );
    }
  });

  it("authenticates against GHCR before checking, so a private package is not read as missing", () => {
    const { index: guardIndex, steps } = findStep(
      "release.yml",
      "build",
      (step) =>
        typeof step.run === "string" &&
        /imagetools\s+inspect/.test(step.run),
    );
    const loginIndex = steps.findIndex(
      (step) =>
        typeof step.uses === "string" &&
        step.uses.startsWith("docker/login-action"),
    );

    assert.notEqual(loginIndex, -1, "falta el login en GHCR");
    assert.ok(loginIndex < guardIndex, "el login debe preceder al chequeo");
  });
});

describe("Least-privilege permissions", () => {
  it("declares read-only permissions at workflow level", () => {
    for (const file of workflowFiles) {
      assert.deepEqual(
        workflows[file].permissions,
        { contents: "read" },
        `${file} debe declarar permisos mínimos`,
      );
    }
  });

  it("lets only the release build job write", () => {
    const writes = workflowFiles.flatMap((file) =>
      jobsOf(file).flatMap(([jobId, job]) =>
        Object.entries(job.permissions ?? {})
          .filter(([, value]) => value === "write")
          .map(([scope]) => `${file}/${jobId}:${scope}`),
      ),
    );

    assert.deepEqual(writes.sort(), [
      "release.yml/build:contents",
      "release.yml/build:packages",
    ]);
  });

  it("gives every job explicit permissions", () => {
    for (const file of workflowFiles) {
      for (const [jobId, job] of jobsOf(file)) {
        assert.ok(
          job.permissions,
          `${file}/${jobId} no declara permissions propios`,
        );
      }
    }
  });

  it("never grants write-all", () => {
    for (const file of workflowFiles) {
      assert.doesNotMatch(
        readFileSync(new URL(file, WORKFLOWS_DIR), "utf8"),
        /(write|read)-all/,
        `${file} no debe usar permisos globales`,
      );
    }
  });
});
