import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import * as glob from "@actions/glob";
import { rozbalVzory, rozbalZavorky } from "../src/vzory.js";

test("závorky se rozbalí na jednotlivé vzory", () => {
  assert.deepEqual(rozbalZavorky("src/**/*.{ts,tsx}"), ["src/**/*.ts", "src/**/*.tsx"]);
  assert.deepEqual(rozbalZavorky("{a,b}/*.{x,y}").sort(), ["a/*.x", "a/*.y", "b/*.x", "b/*.y"]);
  assert.deepEqual([...new Set(rozbalZavorky("a.{b,{c,d}}"))].sort(), ["a.b", "a.c", "a.d"]);
  assert.deepEqual(rozbalZavorky("**/package.json"), ["**/package.json"]);
});

test("vyloučení a komentáře přežijí", () => {
  assert.equal(rozbalVzory("# {a,b}\n!dist/*.{js,map}\n"), "# {a,b}\n!dist/*.js\n!dist/*.map");
});

test("výchozí vzory z action.yml najdou i zdrojový kód", async () => {
  const yml = readFileSync("action.yml", "utf8");
  const vychozi = /default: \|\n((?: {6}.*\n)+)/.exec(yml)![1];
  const slozka = realpathSync(mkdtempSync(join(tmpdir(), "akce-")));
  const soubory = ["package.json", "vite.config.ts", ".env.local", "src/a.ts", "src/x/b.jsx", "app/page.tsx"];
  for (const f of soubory) {
    mkdirSync(join(slozka, f, ".."), { recursive: true });
    writeFileSync(join(slozka, f), "x");
  }
  const puvodni = process.cwd();
  process.chdir(slozka);
  try {
    const nalezene = await (await glob.create(rozbalVzory(vychozi), { matchDirectories: false })).glob();
    assert.deepEqual(nalezene.map((f) => relative(slozka, f)).sort(), [...soubory].sort());
  } finally { process.chdir(puvodni); }
});
