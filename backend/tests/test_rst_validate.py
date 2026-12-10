import time
from pathlib import Path
from xml.etree import ElementTree

import pytest

from validate import run_all_validations

EXAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "src" / "components" / "rstweb" / "examples"
CONFIG = {"rstweb": {"relations": {"rst": ["elaboration", "evidence"], "multinuc": ["joint", "sequence"]}}}
RULES = [{"domain": "rst", "key": k, "operator": "!exists", "value": ""}
         for k in ("empty_hierarchy", "multiple_flat", "single_multinuc")]


def sheet(edus, nodes=()):
    """edus: list of edu cell strings, one token each; nodes: list of node cell strings (single column, one row each)"""
    lines = ["cell:A1:t:tok", "cell:B1:t:edu", "cell:C1:t:node"]
    for i, cell in enumerate(edus):
        lines += [f"cell:A{i + 2}:t:w{i}", f"cell:B{i + 2}:t:{cell.replace(':', chr(92) + 'c')}"]
    for i, cell in enumerate(nodes):
        lines.append(f"cell:C{i + 2}:t:{cell.replace(':', chr(92) + 'c')}")
    return "\n".join(lines + [f"sheet:c:3:r:{len(edus) + 1}"])


def run(edus, nodes=()):
    res = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, RULES, config=CONFIG)
    return {r["rule"].split()[0]: r for r in res}


def test_clean_tree():
    res = run(["1:span:3", "2:elaboration:1", "3"], ["3:span"])
    assert all(not r["violations"] for r in res.values())


def test_empty_span_edu():
    res = run(["1:span:3", "2"], ["3:span"])
    assert res["empty_hierarchy"]["nodes"] == [1]
    assert res["empty_hierarchy"]["violations"] == ["B2"]


def test_lone_edu_with_stale_span_relation():
    # parent 9 does not exist: the EDU is a detached root and its relation is ignored
    res = run(["1:span:9"])
    assert not res["empty_hierarchy"]["violations"]


def test_empty_span_chain():
    res = run(["1:span:2", "2:elaboration:4", "3"], ["4:span:span:5", "5:span"])
    assert 4 in res["empty_hierarchy"]["nodes"] or 5 in res["empty_hierarchy"]["nodes"]


@pytest.mark.parametrize(
    ("edus", "nodes", "expected"),
    [
        (["1:joint:4", "2:joint:4", "3:evidence:5"], ["4:multinuc:span:5", "5:span"], []),
        (["1:joint:4", "2:joint:4", "3:evidence:4"], ["4:multinuc:span:5", "5:span"], []),
        (["1:joint:5", "2:joint:5", "3:evidence:5", "4:evidence:6"],
         ["5:multinuc:span:6", "6:span"], []),
        (["1:joint:4", "2:joint:4", "3"], ["4:multinuc:span:5", "5:span"], [4]),
        (["1:joint:4", "2:joint:4", "3:joint:5"], ["4:multinuc:span:5", "5:span"], [4]),
        (["1:joint:4", "2:joint:4", "3"], ["4:multinuc:elaboration:5", "5:span"], []),
    ],
)
def test_empty_hierarchy_multinuc_span_parent(edus, nodes, expected):
    assert run(edus, nodes)["empty_hierarchy"]["nodes"] == expected


def _rs4_input(name):
    root = ElementTree.parse(EXAMPLES / name).getroot()
    edus = [
        ":".join([el.get("id")] + ([el.get("relname"), el.get("parent")] if el.get("parent") else []))
        for el in root.findall("./body/segment")
    ]
    nodes = [
        ":".join([el.get("id"), el.get("type")] +
                 ([el.get("relname"), el.get("parent")] if el.get("parent") else []))
        for el in root.findall("./body/group")
    ]
    config = {"rstweb": {"relations": {"multinuc": [
        el.get("name") for el in root.findall("./header/relations/rel[@type='multinuc']")
    ]}}}
    return edus, nodes, config


def test_empty_hierarchy_multinuc_from_rs4():
    edus, nodes, config = _rs4_input("multinuc_empty_hierarchy.rs4")
    result = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, RULES, config=config)[0]
    assert result["nodes"] == [6]
    assert result["violations"] == ["C3"]


@pytest.mark.parametrize("change", ["sibling", "non_span_parent", "non_span_relation", "multinuc_satellite"])
def test_empty_hierarchy_multinuc_from_rs4_requires_redundant_parent(change):
    edus, nodes, config = _rs4_input("multinuc_empty_hierarchy.rs4")
    if change == "sibling":
        nodes.append("9:span:elaboration-additional:7")
    elif change == "non_span_parent":
        nodes[nodes.index("7:span")] = "7:multinuc"
    elif change == "non_span_relation":
        nodes[nodes.index("8:span:span:7")] = "8:span:elaboration-additional:7"
    else:
        nodes.append("9:span:elaboration-additional:6")
    result = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, RULES, config=config)[0]
    assert 6 not in result["nodes"]


def test_empty_hierarchy_multinuc_satellite_from_rs4():
    edus, nodes, config = _rs4_input("spurious_hierarchy_warning.rs4")
    result = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, RULES, config=config)
    assert not result[0]["violations"]


def test_empty_hierarchy_multinuc_with_own_satellites_from_big_rs4():
    edus, nodes, config = _rs4_input("spurious_hierarchy_warning_big.rs4")
    result = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, RULES, config=config)
    flagged = next(r for r in result if r["rule"].startswith("empty_hierarchy "))["nodes"]
    assert not {280, 287, 318, 332} & set(flagged)


def test_multiple_flat():
    res = run(["1:span:4", "2:elaboration:1", "3:evidence:1"], ["4:span"])
    assert res["multiple_flat"]["nodes"] == [1]


def test_single_multinuc():
    res = run(["1:joint:4", "2:elaboration:1", "3"], ["4:multinuc"])
    assert res["single_multinuc"]["nodes"] == [4]


def test_duplicate_cell_coordinate_uses_last_definition():
    raw = sheet(["1:joint:4", "2"], ["3:span", "4:multinuc"]).replace("cell:C3:", "cell:C2:")
    results = run_all_validations(raw, "spreadsheet", {}, RULES, config=CONFIG)
    result = next(r for r in results if r["rule"].startswith("single_multinuc "))
    assert result["nodes"] == [3]
    assert result["violations"] == ["C2"]


def test_duplicate_header_coordinate_uses_last_definition():
    raw = sheet(["1:joint:4", "2"], ["4:multinuc"]).replace(
        "cell:C1:t:node", "cell:C1:t:node\ncell:C1:t:other"
    )
    results = run_all_validations(raw, "spreadsheet", {}, RULES, config=CONFIG)
    result = next(r for r in results if r["rule"].startswith("single_multinuc "))
    assert not result["violations"]


@pytest.mark.parametrize(
    ("edus", "nodes", "expected_nodes", "expected_coords"),
    [
        (["1:elaboration:3", "2:evidence:1"], ["3:span"], [1], ["B2"]),
        (["1:evidence:4", "2"], ["3:span", "4:span:elaboration:3"], [4], ["C3"]),
        (["1:evidence:4", "2:joint:4", "3"], ["4:multinuc:joint:5", "5:multinuc"], [4], ["C2"]),
        (["1:span:3", "2:evidence:1"], ["3:span"], [], []),
        (["1:span:3", "2:evidence:1", "3"], [], [1], ["B2"]),
        (["1:span:3", "2:evidence:1"], ["3:multinuc"], [1], ["B2"]),
        (["1:elaboration:3", "2:joint:1"], ["3:span"], [], []),
        (["1:elaboration:3", "2:span:1"], ["3:span"], [], []),
        (["1:elaboration:9", "2:evidence:1"], [], [], []),
        (["1", "2:evidence:1"], [], [], []),
        (["5:elaboration:9", "6:evidence:5", "7:evidence:5"], ["9:span"], [1], ["B2"]),
    ],
)
def test_missing_hierarchy(edus, nodes, expected_nodes, expected_coords):
    rules = [{"domain": "rst", "key": "missing_hierarchy", "operator": "!exists", "value": ""}]
    result = run_all_validations(sheet(edus, nodes), "spreadsheet", {}, rules, config=CONFIG)[0]
    assert result["nodes"] == expected_nodes
    assert result["violations"] == expected_coords


def test_multinuc_example_runs():
    text = (EXAMPLES / "multinuc.socialcalc").read_text(encoding="utf-8")
    res = run_all_validations(text, "spreadsheet", {}, RULES, config={"rstweb": {}})
    assert len(res) == 3


def test_skipped_without_spreadsheet():
    assert run_all_validations("<a/>", "xml", {}, RULES, config=CONFIG) == []


def test_stale_ids_are_renumbered_like_the_widget():
    # EDU cells say ids 5 and 6 (stale); positions make them 1 and 2, the group becomes 3
    res = run(["5:span:7", "6:elaboration:5", "8"], ["7:span"])
    assert not res["empty_hierarchy"]["violations"]
    assert res["multiple_flat"]["nodes"] == []


def test_speed():
    n = 5000
    edus = ["1:joint:%d" % (n + 1)] + ["%d:joint:%d" % (i, n + 1) for i in range(2, n + 1)]
    start = time.perf_counter()
    run(edus, ["%d:multinuc" % (n + 1)])
    elapsed = time.perf_counter() - start
    print(f"{n} EDUs: {elapsed * 1000:.0f} ms")
    assert elapsed < 2
