from pathlib import Path

import pytest

from nlp_modules.rst_parser import rs4_to_tt, validate_rst


FIXTURES = Path(__file__).resolve().parents[1] / "nlp_modules"
RST_TAGS = ("<node", "</node>", "<edu", "</edu>", "<signal", "</signal>", "<secedge", "</secedge>")


def _read(name):
    return (FIXTURES / name).read_text(encoding="utf-8")


def _rst_tags(text):
    return [line for line in text.splitlines() if line.startswith(RST_TAGS)]


def _without_rst_tags(text):
    return "\n".join(line for line in text.split("\n") if not line.startswith(RST_TAGS))


def test_rs4_to_tt_matches_example_and_preserves_input():
    source = _read("rst_sgml_no_rst.tt")
    merged = rs4_to_tt(_read("rst_sgml.rs4"), source)

    assert merged == _read("rst_sgml_merged.tt")
    assert _without_rst_tags(merged) == source
    assert _rst_tags(merged) == _rst_tags(_read("rst_sgml_merged.tt"))
    assert validate_rst(merged, source)
    assert not validate_rst(merged.replace("\nWhat\n", "\nChanged\n", 1), source)


def test_rs4_to_tt_rejects_token_mismatch():
    source = _read("rst_sgml_no_rst.tt").replace("\nWhat\n", "\nChanged\n", 1)

    with pytest.raises(ValueError, match="token mismatch"):
        rs4_to_tt(_read("rst_sgml.rs4"), source)
