import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_BODY_BYTES, MAX_FILES, vyberDoLimitu } from "../src/soubory.js";

test("malé repo projde celé, .env a konfigurace jdou první", () => {
  const r = vyberDoLimitu([{ path: "src/a.ts", content: "a" }, { path: "package.json", content: "{}" }, { path: ".env", content: "A=1" }]);
  assert.deepEqual(r.files.map((f) => f.path), [".env", "package.json", "src/a.ts"]);
  assert.equal(r.skipped, 0);
});

test("velký soubor se vynechá a spočítá, menší za ním projdou", () => {
  const r = vyberDoLimitu([{ path: "src/a.ts", content: "x".repeat(300 * 1024) }, { path: "src/b.ts", content: "b" }]);
  assert.deepEqual(r.files.map((f) => f.path), ["src/b.ts"]);
  assert.equal(r.skipped, 1);
});

test("escapovaný obsah nepřeroste tělo požadavku", () => {
  const r = vyberDoLimitu(Array.from({ length: 60 }, (_, i) => ({ path: `src/${i}.ts`, content: '"\n'.repeat(2000) })));
  assert.ok(r.skipped > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(r.files)) <= MAX_BODY_BYTES + 2);
});

test("počet souborů má strop", () => {
  const r = vyberDoLimitu(Array.from({ length: MAX_FILES + 5 }, (_, i) => ({ path: `src/${i}.ts`, content: "a" })));
  assert.equal(r.files.length, MAX_FILES);
  assert.equal(r.skipped, 5);
});
