#!/usr/bin/env python3
"""Build the self-contained v9 page; optionally replace the verified hon bank.

python build.py --hon-data /path/to/selected_1400.json
python build.py                       # reproducible build from data/hon_bank.json

Existing practical question blocks are copied byte-for-byte. Hon question IDs
are independent of array positions, and an existing ID cannot acquire a new
starting position. The original verification reports live outside this web pack.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEPTHS = (3, 5, 7, 9, 11, 13)
ID_RE = re.compile(r"^(?:hon-)?T(3|5|7|9|11|13)-(\d{2,})$")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def compact_tree(node):
    """Retain every verified shortest attacking move and every legal reply."""
    depth = node["depth"]
    require(isinstance(depth, int) and depth > 0 and depth % 2 == 1,
            f"Invalid attack-node depth: {depth}")
    branches = node["branches"]
    require(branches, "An attack node has no winning moves")
    moves = [branch["move"] for branch in branches]
    require(len(moves) == len(set(moves)), "Duplicate attacking move")
    require(set(node["winning_moves"]) == set(moves),
            "Winning moves differ from verified tree branches")
    result = []
    for branch in branches:
        require(branch["depth"] == depth, "A branch is not a shortest solution")
        replies = branch["replies"]
        require(len({r["move"] for r in replies}) == len(replies),
                "Duplicate defensive reply")
        if replies:
            children = [[r["move"], compact_tree(r["node"])] for r in replies]
            defense_depth = 1 + max(child[1][0] for child in children)
            require(defense_depth == depth - 1, "Inconsistent defense depth")
            child = [defense_depth, children]
        else:
            require(depth == 1, "A nonterminal branch has no defensive replies")
            child = [0, []]
        result.append([branch["move"], child])
    return [depth, result]


def json_text(value):
    # Escape script-ending characters even when author notes contain HTML.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def input_records(path):
    source = json.loads(path.read_text())
    if isinstance(source, dict):
        source = source.get("problems", source.get("records"))
    require(isinstance(source, list), "Expected a list of verified problems")
    rows = []
    for problem in source:
        match = ID_RE.fullmatch(problem.get("id", ""))
        require(match is not None, f"Invalid stable ID: {problem.get('id')}")
        depth = int(match[1])
        require(problem.get("accepted") is True, f"Unverified problem: {problem['id']}")
        require(not problem.get("errors"), f"Validation errors: {problem['id']}")
        require(problem.get("unknown_count", 0) == 0, f"Unresolved check: {problem['id']}")
        require(problem["depth"] == depth == problem["tree"]["depth"],
                f"Depth mismatch: {problem['id']}")
        require(problem["tree"]["sfen"] == problem["sfen"],
                f"Initial position mismatch: {problem['id']}")
        stable_id = problem["id"] if problem["id"].startswith("hon-") else "hon-" + problem["id"]
        meta = {"id": stable_id}
        for key in ("theme", "teaching_note", "commentary_notes", "tags", "features"):
            if key in problem:
                meta[key] = problem[key]
        meta.setdefault("commentary_notes", [])
        meta.setdefault("tags", [])
        require(isinstance(meta["commentary_notes"], list), "commentary_notes must be a list")
        require(isinstance(meta["tags"], list), "tags must be a list")
        rows.append({"id": stable_id, "d": depth, "sfen": problem["sfen"],
                     "tree": compact_tree(problem["tree"]), "meta": meta})
    rows.sort(key=lambda row: (row["d"], int(ID_RE.fullmatch(row["id"])[2])))
    require(len(rows) == len({row["id"] for row in rows}), "Duplicate stable IDs")
    return rows


def build(hon_data=None):
    data_dir = ROOT / "data"
    data_dir.mkdir(exist_ok=True)
    packed_path = data_dir / "hon_bank.json"
    rows = input_records(hon_data) if hon_data else json.loads(packed_path.read_text())
    ids = [r["id"] for r in rows]
    require(len(set(ids)) == len(ids), "Duplicate problem IDs")
    counts = Counter(r["d"] for r in rows)
    require(all(counts[d] for d in DEPTHS), "All six hon depths must have questions")
    registry_path = data_dir / "hon_registry.json"
    registry = json.loads(registry_path.read_text()) if registry_path.exists() else {}
    signatures = {r["id"]: hashlib.sha256(r["sfen"].encode()).hexdigest() for r in rows}
    for stable_id, signature in registry.items():
        require(stable_id in signatures, f"An existing problem was removed: {stable_id}")
        require(signatures[stable_id] == signature, f"An existing ID changed position: {stable_id}")

    manifest = {"format": "hon-tsume-bank-v1", "collection": "hon", "total": len(rows), "mates": {}}
    scripts = []
    for depth in DEPTHS:
        bank = [r for r in rows if r["d"] == depth]
        manifest["mates"][str(depth)] = {
            "count": len(bank), "chunks": (len(bank) + 49) // 50,
            "ids": [r["id"] for r in bank],
        }
        for offset in range(0, len(bank), 50):
            chunk = [[r["sfen"], r["tree"], r["meta"]] for r in bank[offset:offset + 50]]
            scripts.append(f'<script type="application/json" id="hon-bank-{depth}-{offset // 50}">{json_text(chunk)}</script>')
    scripts.insert(0, '<script type="application/json" id="hon-manifest">' + json_text(manifest) + '</script>')

    src = ROOT / "src"
    practical = (src / "practical_bank.html").read_text()
    practical_counts = Counter()
    for depth, payload in re.findall(r'id="bank-(\d+)-\d+">(.*?)</script>', practical, re.S):
        practical_counts[int(depth)] += len(json.loads(payload))
    require(dict(practical_counts) == {3: 3000, 5: 3000, 7: 3000, 9: 1000, 11: 1000},
            "The original practical bank changed")
    rules = re.sub(r"^export \{[^\n]*\};\s*$", "", (src / "rules.mjs").read_text(), flags=re.M)
    app = re.sub(r"^import \{[^\n]*\} from './(?:rules|test-session).mjs';\s*", "", (src / "app.mjs").read_text(), flags=re.M)
    test_session = re.sub(r"^export \{[^\n]*\};\s*$", "", (src / "test-session.mjs").read_text(), flags=re.M)
    require("'use strict';" in app, "Missing application wrapper")
    app = app.replace("'use strict';", "'use strict';\n" + rules + "\n" + test_session, 1)
    page = (src / "shell.html").read_text()
    for marker, text in {"BOOT": (src / "boot.js").read_text(), "PRACTICAL_BANK": practical,
                         "HON_BANK": "\n".join(scripts), "APP": app}.items():
        require(page.count("{{" + marker + "}}") == 1, f"Missing build marker: {marker}")
        page = page.replace("{{" + marker + "}}", text)
    require(not re.search(r"<script[^>]*\bsrc=", page), "The delivery page must be self-contained")
    (ROOT / "index.html").write_text(page)
    packed_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n")
    registry_path.write_text(json.dumps(signatures, ensure_ascii=False, indent=2) + "\n")
    (data_dir / "hon_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"output": str(ROOT / "index.html"), "bytes": len(page.encode()),
                      "practical": dict(practical_counts), "hon": dict(counts),
                      "hon_total": len(rows)}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hon-data", type=Path, help="Verified detailed-tree JSON source")
    build(parser.parse_args().hon_data)
