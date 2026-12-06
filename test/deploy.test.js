import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// No toca la base ni Docker: verifica el contrato de la imagen de producción
// (Dockerfile + .dockerignore) que construye el pipeline de release.
// Las pruebas de comportamiento (versión en /api/health, trust proxy) viven en
// test/health-users.test.js y test/hardening.test.js.
const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

/**
 * Devuelve una instrucción por string: une las líneas de continuación con
 * barra invertida y descarta comentarios, igual que las lee Docker.
 */
function dockerInstructions(text) {
  return text
    .replace(/\\\r?\n/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

const DOCKERFILE = read("Dockerfile");
const INSTRUCTIONS = dockerInstructions(DOCKERFILE);
const IGNORE_LINES = read(".dockerignore")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"));

const matching = (pattern) => INSTRUCTIONS.filter((line) => pattern.test(line));

// Agrupa las instrucciones por etapa: la cabecera FROM y su cuerpo.
const dockerStages = () => {
  const stages = [];

  for (const line of INSTRUCTIONS) {
    if (/^FROM\s/i.test(line)) {
      stages.push({ header: line, body: [] });
    } else if (stages.length > 0) {
      // Los ARG globales (antes del primer FROM) no pertenecen a ninguna etapa.
      stages.at(-1).body.push(line);
    }
  }

  return stages;
};

const copiesOf = (target) =>
  matching(/^COPY\s/i).filter((line) =>
    line.trimEnd().split(/\s+/).slice(0, -1).some((source) => source === target),
  );

describe("Dockerfile: production image (T1, S3, S6)", () => {
  it("is multi-stage and builds every stage on Node 22 LTS slim", () => {
    const stages = dockerStages();

    assert.equal(stages.length, 2);
    for (const { header } of stages) {
      assert.match(header, /^FROM\s+node:\S*-slim(\s+AS\s+\w+)?$/i, header);
    }

    // El default del build arg fija la versión LTS; -slim evita una imagen de
    // casi 1 GB y no trae compiladores al runtime.
    assert.deepEqual(matching(/^ARG\s+NODE_VERSION/i), ["ARG NODE_VERSION=22"]);
  });

  it("installs production dependencies only, with npm ci", () => {
    assert.deepEqual(matching(/^RUN\s+npm\s/i), ["RUN npm ci --omit=dev"]);

    // bcrypt es nativo: si el registry no trae binario precompilado se compila
    // en la etapa de dependencias, que después descarta las herramientas.
    const [deps, runtime] = dockerStages();
    const installIndex = deps.body.findIndex((line) =>
      /apt-get install -y --no-install-recommends python3 make g\+\+/.test(line),
    );

    assert.notEqual(installIndex, -1, "build tools are not installed in the deps stage");
    assert.ok(
      installIndex < deps.body.indexOf("RUN npm ci --omit=dev"),
      "build tools must be installed before npm ci",
    );
    assert.equal(
      runtime.body.some((line) => /apt-get|make|g\+\+/.test(line)),
      false,
      "the runtime stage must not install build tools",
    );
  });

  it("copies only the files the runtime needs and never the whole context", () => {
    assert.equal(copiesOf(".").length, 0, "COPY . . would ship tests and secrets");
    assert.equal(copiesOf("test").length, 0);
    assert.equal(copiesOf("odd").length, 0);

    const copied = matching(/^COPY\s/i).join("\n");
    for (const source of [
      "package.json",
      "package-lock.json",
      "src",
      "scripts",
      "docs/openapi.yaml",
    ]) {
      assert.ok(copiesOf(source).length > 0, `${source} is not copied`);
    }

    // Dependencias de producción vienen de la etapa anterior.
    assert.ok(
      matching(/^COPY\s+--from=/i).some((line) => line.includes("/app/node_modules")),
      "node_modules is not copied from the deps stage",
    );
    // Swagger UI se sirve desde node_modules (swagger-ui-dist es dependencia de
    // producción) y el contrato OpenAPI desde docs/openapi.yaml.
    assert.match(copied, /docs\/openapi\.yaml/);
  });

  it("runs as the non-root node user in production mode", () => {
    assert.deepEqual(matching(/^USER\s/i), ["USER node"]);

    const env = matching(/^ENV\s/i).join(" ");
    assert.match(env, /NODE_ENV=("?)production\1/);
    assert.match(env, /APP_VERSION=\/?\S*APP_VERSION/);
    assert.match(env, /PORT=3000/);

    // La app no escribe en el contenedor: USER node va después del último COPY
    // para que los archivos queden legibles por ese usuario.
    assert.ok(
      INSTRUCTIONS.lastIndexOf("USER node") > INSTRUCTIONS.findLastIndex((line) => /^COPY\s/i.test(line)),
      "USER node must come after the COPY instructions",
    );
  });

  it("exposes port 3000 and starts src/server.js directly", () => {
    assert.deepEqual(matching(/^EXPOSE\s/i), ["EXPOSE 3000"]);
    assert.deepEqual(matching(/^CMD\s/i), ['CMD ["node", "src/server.js"]']);
    // Sin shell: node recibe SIGTERM de Railway y el shutdown es limpio.
    assert.equal(matching(/^ENTRYPOINT\s/i).length, 0);
  });

  it("stamps APP_VERSION and GIT_SHA for /api/health and the OCI labels", () => {
    assert.deepEqual(matching(/^ARG\s+APP_VERSION/i), ['ARG APP_VERSION="dev"']);
    assert.deepEqual(matching(/^ARG\s+GIT_SHA/i), ['ARG GIT_SHA="unknown"']);

    assert.match(DOCKERFILE, /org\.opencontainers\.image\.version="?\$\{APP_VERSION\}"/);
    assert.match(DOCKERFILE, /org\.opencontainers\.image\.revision="?\$\{GIT_SHA\}"/);
    assert.match(DOCKERFILE, /org\.opencontainers\.image\.source="https:\/\/github\.com\//);
  });

  it("keeps the pre-deploy db:sync script and everything it imports", () => {
    // El pre-deploy de Railway corre `npm run db:sync` dentro de esta imagen:
    // scripts/sync.js importa src/models/index.js y src/config/native-enums.js.
    const sync = read("scripts/sync.js");
    for (const [, imported] of sync.matchAll(/from\s+"(\.\.?\/[^"]+)"/g)) {
      const resolved = new URL(imported, new URL("../scripts/sync.js", import.meta.url));

      assert.ok(resolved.pathname.includes("/src/"), `${imported} is outside src/`);
    }

    assert.deepEqual(JSON.parse(read("package.json")).scripts["db:sync"], "node scripts/sync.js");
    assert.ok(copiesOf("scripts").length > 0, "scripts/ is not copied");
    assert.ok(copiesOf("src").length > 0, "src/ is not copied");
    // sequelize/pg son dependencias de producción: --omit=dev las conserva.
    for (const dependency of ["sequelize", "pg", "pg-hstore"]) {
      assert.ok(
        read("package.json").includes(`"${dependency}"`),
        `${dependency} must stay a production dependency`,
      );
    }
  });
});

describe(".dockerignore: build context (T1, S3)", () => {
  it("keeps dependencies, local data and git history out of the context", () => {
    for (const pattern of ["node_modules", "postgres", ".git"]) {
      assert.ok(IGNORE_LINES.includes(pattern), `${pattern} is not ignored`);
    }
  });

  it("excludes tests and feature docs but keeps the runtime OpenAPI contract", () => {
    for (const pattern of ["test", "odd", "docs"]) {
      assert.ok(IGNORE_LINES.includes(pattern), `${pattern} is not ignored`);
    }

    // Sin esta excepción la imagen no tendría /openapi.yaml (Swagger UI).
    assert.ok(IGNORE_LINES.includes("!docs/openapi.yaml"), "docs/openapi.yaml is not re-included");
  });

  it("never sends environment files into the build context", () => {
    // .env* cubre .env, .env.test y cualquier variante local.
    assert.ok(IGNORE_LINES.includes(".env*"), ".env* is not ignored");
    assert.equal(
      IGNORE_LINES.some((line) => line.startsWith("!.env")),
      false,
      "environment files must never be re-included",
    );
  });
});
