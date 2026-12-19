import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

test("the API import graph stays in the edge function and shared packages with only mapped dependencies", () => {
  const api = new URL("../supabase/functions/api/", import.meta.url);
  const shared = new URL("../packages/shared/", import.meta.url);
  const roots = [api, shared].map(url => realpathSync(url) + sep);
  const { imports } = JSON.parse(readFileSync(new URL("deno.json", api), "utf8"));
  const visited = new Set<string>();

  function visit(url: URL) {
    const file = realpathSync(url);
    assert.ok(roots.some(root => file.startsWith(root)), "Outside the edge bundle: " + file);
    if (visited.has(file)) return;
    visited.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    function follow(specifier: ts.Node | undefined) {
      assert.ok(specifier && ts.isStringLiteralLike(specifier), "Unresolvable import in " + file);
      const name = specifier.text;
      if (name.startsWith("./") || name.startsWith("../")) visit(new URL(name, pathToFileURL(file)));
      else assert.ok(Object.hasOwn(imports, name), file + " imports " + name + " without a deno.json mapping");
    }
    // Walk syntax rather than executing index.ts or using Node's package resolution.
    function scan(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier) follow(node.moduleSpecifier);
      } else if (ts.isExternalModuleReference(node)) follow(node.expression);
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) follow(node.argument.literal);
      else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) follow(node.arguments[0]);
      ts.forEachChild(node, scan);
    }
    scan(source);
  }

  visit(new URL("index.ts", api));
  assert.ok(visited.has(realpathSync(new URL("workout.ts", shared))));
});
