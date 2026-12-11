const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { execFileSync } = require("child_process");

const BACKEND_ROOT = path.resolve(__dirname, "..");
const SCAN_DIRS = [path.join(BACKEND_ROOT, "src"), path.join(BACKEND_ROOT, "scripts")];

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(fullPath);
    }
  }
  return results;
}

const files = SCAN_DIRS.flatMap(collectJsFiles);
const errors = [];
let totalQueryCalls = 0;

for (const file of files) {
  const relPath = path.relative(BACKEND_ROOT, file);

  // 1. Node syntax validation
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    errors.push(`[Syntax Error] ${relPath}: ${err.stderr?.toString() || err.message}`);
  }

  // Skip self when scanning source patterns
  if (path.resolve(file) === __filename) continue;

  const source = fs.readFileSync(file, "utf8");
  const lines = source.split(/\r?\n/);

  // 2. Detect missing comma / unexpected multiline array indexing after string or template literal
  const multilineIndexRe = /[`'"]\s*\r?\n\s*\[/g;
  let match;
  while ((match = multilineIndexRe.exec(source)) !== null) {
    const lineNum = source.slice(0, match.index).split(/\r?\n/).length;
    errors.push(
      `[Missing Comma / Unexpected Multiline Index] ${relPath}:${lineNum} — string/template literal immediately followed by '[' on next line.`
    );
  }

  // 3. Detect same-line template/string indexing inside .query(...)
  const sameLineQueryIndexRe = /\.query\s*\(\s*(`[^`]*`|'[^']*'|"[^"]*")\s*\[/g;
  while ((match = sameLineQueryIndexRe.exec(source)) !== null) {
    const lineNum = source.slice(0, match.index).split(/\r?\n/).length;
    errors.push(
      `[Missing Comma in .query()] ${relPath}:${lineNum} — query string directly indexed by '[' instead of separated by comma.`
    );
  }

  // 4. Inspect all .query(...) call sites for empty/null/undefined first arguments
  const queryCallRe = /\.query\s*\(/g;
  while ((match = queryCallRe.exec(source)) !== null) {
    totalQueryCalls++;
    const lineNum = source.slice(0, match.index).split(/\r?\n/).length;
    const afterParen = source.slice(match.index + match[0].length).trimStart();
    if (/^(null|undefined|\))/.test(afterParen)) {
      errors.push(
        `[Invalid .query() Argument] ${relPath}:${lineNum} — query argument appears null, undefined, or empty.`
      );
    }
  }

  // 5. Line-level check for accidental trailing backtick before bracket on next line
  for (let i = 0; i < lines.length - 1; i++) {
    if (/`\s*$/.test(lines[i]) && /^\s*\[/.test(lines[i + 1])) {
      // Avoid duplicate if already caught by regex above
      const alreadyReported = errors.some((e) => e.includes(`${relPath}:${i + 1}`));
      if (!alreadyReported) {
        errors.push(
          `[Missing Comma] ${relPath}:${i + 1} — closing backtick without comma before parameter array.`
        );
      }
    }
  }
}

// 6. Verify runtime guard in pool.js rejects simulated missing-comma evaluation (undefined)
process.env.PGPASSWORD = process.env.PGPASSWORD || "check_dummy_password";
const { pool, assertValidQueryArgs } = require("../src/db/pool");

// Simulate what JavaScript actually passed when comma was missing: `SQL`[a, b] === undefined
const simulatedMissingComma = `SELECT 1`["param1", "param2"];
assert.strictEqual(simulatedMissingComma, undefined);

assert.throws(
  () => assertValidQueryArgs(simulatedMissingComma),
  /invalid or undefined query/i,
  "assertValidQueryArgs must reject undefined from missing-comma template indexing"
);
assert.throws(
  () => assertValidQueryArgs(null),
  /invalid or undefined query/i,
  "assertValidQueryArgs must reject null"
);
assert.throws(
  () => assertValidQueryArgs("   "),
  /empty SQL query string/i,
  "assertValidQueryArgs must reject empty query strings"
);
assert.throws(
  () => assertValidQueryArgs("SELECT $1", "not-an-array"),
  /non-array query parameters/i,
  "assertValidQueryArgs must reject non-array parameters"
);
assert.doesNotThrow(() => assertValidQueryArgs("SELECT $1", ["ok"]));
assert.doesNotThrow(() => assertValidQueryArgs({ text: "SELECT 1", values: [] }));

// Cleanly close idle pool handle so script exits immediately
pool.end().catch(() => {});

if (errors.length > 0) {
  console.error("❌ Query audit failed with the following errors:");
  for (const err of errors) {
    console.error("  -", err);
  }
  process.exit(1);
}

console.log(
  `✅ Backend query audit passed: ${files.length} JS files checked, ${totalQueryCalls} .query() calls verified, and pool.query runtime guard assertions passed.`
);
