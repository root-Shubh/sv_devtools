import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as ts from "typescript";
import { buildWorkbenchHtml } from "../workbench/html";
import { TRANSFORMS } from "../workbench/transforms";

// The Toolbox script is stitched together from several files. A `var` with the same name as a function in the
// same scope replaces the function once the line runs: clicking a search result then did nothing.
test("no variable in the Toolbox script replaces one of its functions", () => {
  const html = buildWorkbenchHtml({ nonce: "n", cspSource: "x", transforms: [...TRANSFORMS], initialInput: "" });
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  const clashes: string[] = [];
  const check = (scope: ts.Node) => {
    const functions = new Set<string>();
    const variables: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name) functions.add(node.name.text);
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name))
        variables.push(node.name.text);
      if (ts.isFunctionLike(node)) check(node);
      else ts.forEachChild(node, visit);
    };
    ts.forEachChild(scope, visit);
    clashes.push(...variables.filter((v) => functions.has(v)));
  };
  check(ts.createSourceFile("toolbox.js", script, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS));
  assert.deepEqual(clashes, []);
});
