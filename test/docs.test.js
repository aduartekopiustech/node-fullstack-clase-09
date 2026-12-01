import assert from "node:assert/strict";
import { describe, it } from "node:test";
import supertest from "supertest";
import { createApp } from "../src/app.js";

// No toca la base: solo verifica cómo se sirve Swagger UI.
const request = supertest(createApp());

describe("Swagger UI /docs", () => {
  it("GET /docs redirects to /docs/ so relative assets resolve under /docs", async () => {
    const res = await request.get("/docs").redirects(0);

    assert.equal(res.status, 301);
    assert.equal(res.headers.location, "/docs/");
  });

  it("GET /docs/ serves the Swagger UI HTML", async () => {
    const res = await request.get("/docs/");

    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /text\/html/);
    assert.match(res.text, /<div id="swagger-ui">/);
  });

  it("serves the assets the HTML references relatively", async () => {
    for (const asset of [
      "/docs/swagger-ui.css",
      "/docs/swagger-ui-bundle.js",
      "/docs/swagger-ui-standalone-preset.js",
    ]) {
      const res = await request.get(asset);
      assert.equal(res.status, 200, asset);
    }
  });

  it("serves the custom initializer pointing to /openapi.yaml", async () => {
    const res = await request.get("/docs/swagger-initializer.js");

    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /javascript/);
    assert.match(res.text, /url: "\/openapi\.yaml"/);
  });

  it("GET /openapi.yaml serves the spec", async () => {
    const res = await request.get("/openapi.yaml");

    assert.equal(res.status, 200);
    assert.match(res.text, /^openapi: /);
  });
});
