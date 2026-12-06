import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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

  it("points the Railway service at that digest and redeploys it", () => {
    const { step } = findStep(
      "promote.yml",
      "promote",
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("environment edit"),
    );

    assert.match(step.run, /--service-config/);
    assert.match(step.run, /source\.image/);
    assert.match(step.run, /IMG|IMAGE|image/);

    const redeploy = stepsOf("promote.yml", "promote").find(
      (candidate) =>
        typeof candidate.run === "string" &&
        candidate.run.includes("railway redeploy"),
    );

    assert.ok(redeploy, "falta el paso de redeploy");
    assert.match(redeploy.run, /--from-source/);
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
