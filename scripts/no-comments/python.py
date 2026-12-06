import ast
import io
import json
import re
import sys
import tokenize

ONE = r"(?:type: ignore(?:\[[\w, -]+\])?|noqa(?:: ?[A-Z]+[0-9]+(?:, ?[A-Z]+[0-9]+)*)?|pragma: no cover)"
DIRECTIVE = re.compile(r"^#\s*(" + ONE + r"(?:\s+#\s*" + ONE + r")*)")
CODING = re.compile(r"^#.*coding[:=]\s*[-\w.]+")


def utf16(s):
    return len(s.encode("utf-16-le")) // 2


def offsets(src):
    lines = src.splitlines(keepends=True)
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + utf16(line))
    return lines, starts


def at_char(lines, starts, line, col):
    return starts[line - 1] + utf16(lines[line - 1][:col]) if line - 1 < len(lines) else starts[-1]


def at_byte(lines, starts, line, col):
    text = lines[line - 1].encode("utf-8")[:col].decode("utf-8", "replace") if line - 1 < len(lines) else ""
    return starts[line - 1] + utf16(text) if line - 1 < len(lines) else starts[-1]


def is_text(stmt):
    return isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str)


def find(src):
    lines, starts = offsets(src)
    out = []
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type != tokenize.COMMENT:
            continue
        if tok.start == (1, 0) and tok.string.startswith("#!"):
            continue
        if tok.start[0] <= 2 and CODING.match(tok.string):
            continue
        directive = DIRECTIVE.match(tok.string)
        if directive and directive.end() == len(tok.string.rstrip()):
            continue
        item = {
            "start": at_char(lines, starts, *tok.start),
            "end": at_char(lines, starts, *tok.end),
            "text": tok.string,
        }
        if directive:
            item["replace"] = "# " + directive.group(1)
        out.append(item)
    tree = ast.parse(src)
    for node in ast.walk(tree):
        for field in ("body", "orelse", "finalbody"):
            body = getattr(node, field, None)
            if not isinstance(body, list) or not body or not isinstance(body[0], ast.stmt):
                continue
            texts = [s for s in body if is_text(s)]
            if not texts:
                continue
            empty = len(texts) == len(body) and not isinstance(node, ast.Module)
            for i, stmt in enumerate(texts):
                item = {
                    "start": at_byte(lines, starts, stmt.lineno, stmt.col_offset),
                    "end": at_byte(lines, starts, stmt.end_lineno, stmt.end_col_offset),
                    "text": stmt.value.value.strip().splitlines()[0] if stmt.value.value.strip() else '""',
                }
                if empty and i == 0:
                    item["replace"] = "pass"
                out.append(item)
    return sorted(out, key=lambda f: f["start"])


def main():
    mode = sys.argv[1]
    paths = json.load(sys.stdin)
    result = {}
    for path in paths:
        with open(path, encoding="utf-8") as fh:
            src = fh.read()
        try:
            result[path] = find(src) if mode == "find" else (ast.parse(src) and [])
        except SyntaxError as err:
            result[path] = {"error": f"{err.msg} (line {err.lineno})"}
    json.dump(result, sys.stdout)


main()
