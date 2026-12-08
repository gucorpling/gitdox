from random import seed, random
from argparse import ArgumentParser
from html import escape
from glob import glob
import re, sys, os
import xml.etree.ElementTree as ET

seed(42)

DEFAULT_RELATIONS = \
    {"rst":{"adversative-antithesis","attribution-positive","attribution-negative","context-background","causal-cause","context-circumstance",
            "adversative-concession","contingency-condition","elaboration-additional","elaboration-attribute","evaluation-comment",
            "explanation-evidence","explanation-justify","mode-manner","mode-means","explanation-motivation",
            "organization-phatic","organization-preparation","organization-heading","purpose-goal","purpose-attribute","topic-question",
            "restatement-partial","causal-result","topic-solutionhood","?"},
     "multinuc":{"joint-other","adversative-contrast","same-unit","joint-sequence","joint-disjunction","restatement-repetition","joint-list","??"}}


def rs4_to_tt(rs4, sgml):
    """
    Merge existing TT SGML with RST parse representation in SGML format based on token indices in SGML.

    rs4: RST parse in RS4 format
    sgml: Original SGML text, where each line contains a single token, a single opening tag to preserve or a single closing tag to preserve, or a single line of text to preserve. Each line is separated by a newline character.

    The sgml argument is treated as arbitrary TT: existing tags are opaque spans over tokens. All spans are re-nested
    by extent (longer spans open first and close last); ties are broken alphabetically by tag name, then attributes.

    Groups and segments become flattened node and edu spans; signals and secondary edges use their RstWeb token anchors.
    Raises ValueError if the RS4 tokens do not exactly match the TT tokens.

    Returns:
        Merged SGML text with the RST parse representation via newly inserted tags
    """
    lines = sgml.split("\n")

    def is_tag_line(line):
        stripped = line.strip()
        return stripped.startswith("<") and stripped.endswith(">")

    token_lines = [
        (line_number, line.strip())
        for line_number, line in enumerate(lines)
        if line.strip() and not is_tag_line(line)
    ]

    try:
        root = ET.fromstring(rs4)
    except ET.ParseError as exc:
        raise ValueError(f"Invalid RS4 XML: {exc}") from exc

    body = root.find("body")
    if body is None:
        raise ValueError("RS4 document is missing its body")

    segments = []
    groups = []
    signals = []
    secedges = []
    ids = set()
    token_offset = 0
    for element in body:
        if element.tag in {"segment", "group"}:
            node_id = element.get("id")
            if not node_id or node_id in ids:
                raise ValueError(f"RS4 contains a missing or duplicate {element.tag} id: {node_id!r}")
            ids.add(node_id)
            parent = element.get("parent")
            relation = element.get("relname")

            if element.tag == "segment":
                words = "".join(element.itertext()).split()
                if not words:
                    raise ValueError(f"RS4 segment {node_id} contains no tokens")
                segment = {
                    "id": node_id,
                    "parent": parent,
                    "relation": relation,
                    "start": token_offset,
                    "end": token_offset + len(words),
                    "words": words,
                }
                segments.append(segment)
                token_offset += len(words)
            else:
                groups.append({
                    "id": node_id,
                    "parent": parent,
                    "relation": relation,
                    "kind": element.get("type"),
                })
        elif element.tag == "secedges":
            secedges.extend(element.findall("secedge"))
        elif element.tag == "signals":
            signals.extend(element.findall("signal"))

    rs4_tokens = [word for segment in segments for word in segment["words"]]
    sgml_tokens = [token for _, token in token_lines]
    token_count = len(sgml_tokens)
    if rs4_tokens != sgml_tokens:
        mismatch = next(
            (i for i, pair in enumerate(zip(rs4_tokens, sgml_tokens)) if pair[0] != pair[1]),
            min(len(rs4_tokens), len(sgml_tokens)),
        )
        raise ValueError(
            f"RS4/TT token mismatch at token {mismatch + 1}: "
            f"RS4={rs4_tokens[mismatch:mismatch + 1]!r}, TT={sgml_tokens[mismatch:mismatch + 1]!r}"
        )

    nodes = {node["id"]: node for node in [*segments, *groups]}
    children = {}
    for node in nodes.values():
        parent = node["parent"]
        if parent is not None:
            if parent not in nodes:
                raise ValueError(f"RS4 node {node['id']} refers to missing parent {parent}")
            children.setdefault(parent, []).append(node["id"])

    def descendants(node_id, ancestors=()):
        if node_id in ancestors:
            raise ValueError(f"RS4 hierarchy contains a cycle at node {node_id}")
        found = []
        node = nodes[node_id]
        if "words" in node:
            found.append(node)
        else:
            for child_id in children.get(node_id, ()):
                found.extend(descendants(child_id, ancestors + (node_id,)))
        return found

    def depth(node_id):
        result = 0
        parent = nodes[node_id]["parent"]
        ancestors = {node_id}
        while parent is not None:
            if parent in ancestors:
                raise ValueError(f"RS4 hierarchy contains a cycle at node {parent}")
            ancestors.add(parent)
            result += 1
            parent = nodes[parent]["parent"]
        return result

    spans = []
    for group in groups:
        leaves = descendants(group["id"])
        if not leaves:
            raise ValueError(f"RS4 group {group['id']} contains no EDU tokens")
        value = f"{group['id']}:{group['kind'] or 'span'}"
        if group["parent"] is not None:
            value += f":{group['relation'] or ''}:{group['parent']}"
        spans.append({
            "kind": "node",
            "id": group["id"],
            "value": value,
            "start": min(leaf["start"] for leaf in leaves),
            "end": max(leaf["end"] for leaf in leaves),
            "depth": depth(group["id"]),
        })

    for segment in segments:
        value = segment["id"]
        if segment["parent"] is not None:
            value += f":{segment['relation'] or ''}:{segment['parent']}"
        spans.append({
            "kind": "edu",
            "id": segment["id"],
            "value": value,
            "start": segment["start"],
            "end": segment["end"],
            "depth": depth(segment["id"]),
        })

    object_ranges = {
        segment["id"]: (segment["start"], segment["end"])
        for segment in segments
    }
    object_ranges.update({
        span["id"]: (span["start"], span["end"])
        for span in spans
        if span["kind"] == "node"
    })
    for signal in signals:
        source = signal.get("source", "")
        token_ids = signal.get("tokens", "")
        selected = [int(token) for token in token_ids.split(",") if token]
        if any(token < 1 or token > token_count for token in selected):
            raise ValueError(f"RS4 signal refers to an out-of-range token: {token_ids}")
        if selected:
            start = min(selected) - 1
            end = start + 1
        else:
            source_id = source.split("-", 1)[0]
            if source_id not in object_ranges:
                raise ValueError(f"RS4 signal refers to unknown source {source!r}")
            start, end = object_ranges[source_id]
            if end <= start:
                continue
            end = start + 1
        fields = [source, signal.get("type", ""), signal.get("subtype", "")]
        fields.append(token_ids)
        spans.append({
            "kind": "signal",
            "id": source,
            "value": ":".join(fields),
            "start": start,
            "end": end,
            "depth": 0,
        })

    for edge in secedges:
        source = edge.get("source", "")
        target = edge.get("target", "")
        source_id = source.split("-", 1)[0]
        if source_id not in object_ranges:
            raise ValueError(f"RS4 secondary edge refers to unknown source {source!r}")
        start, end = object_ranges[source_id]
        if end <= start:
            continue
        relation = edge.get("relname", "")
        spans.append({
            "kind": "secedge",
            "id": f"{source}-{target}",
            "value": f"{source}-{target}:{relation}",
            "start": start,
            "end": start + 1,
            "depth": 0,
        })

    # Every span, existing or new, is reduced to a token extent plus its tag lines.
    # The existing TT tags are treated as opaque: only their names and extents matter.
    rst_kind_order = {"edu": 0, "node": 1, "secedge": 2, "signal": 3}
    all_spans = []
    for span in spans:
        kind = span["kind"]
        attr = escape(span["value"], quote=True)
        all_spans.append({
            "start": span["start"],
            "end": span["end"],
            "open": f'<{kind} {kind}="{attr}">',
            "close": f"</{kind}>",
            "key": (1, rst_kind_order.get(kind, 99), span["depth"], span["id"]),
        })

    # Blank lines have no token; keep them in place relative to the next token boundary.
    fillers = {}
    stack = []
    token_index = 0
    open_index = 0
    for line in lines:
        stripped = line.strip()
        if not stripped:
            fillers.setdefault(token_index, []).append(line)
        elif is_tag_line(line):
            match = re.match(r"<(/?)([^\s>/]+)", stripped)
            if not match or stripped.endswith("/>"):
                fillers.setdefault(token_index, []).append(line)
            elif match.group(1):
                if not stack or stack[-1][0] != match.group(2):
                    raise ValueError(f"Unbalanced TT closing tag: {stripped}")
                name, open_line, start, order = stack.pop()
                all_spans.append({
                    "start": start,
                    "end": token_index,
                    "open": open_line,
                    "close": line,
                    "key": (0, order, name, open_line.strip()),
                })
            else:
                stack.append((match.group(2), line, token_index, open_index))
                open_index += 1
        else:
            token_index += 1
    if stack:
        raise ValueError(f"Unclosed TT tag: {stack[-1][1].strip()}")

    # Longer spans open first and close last; ties are broken by tag name, then attributes.
    def open_key(span):
        return (span["start"], -span["end"], span["key"])

    ordered = sorted(all_spans, key=open_key)
    opening = {}
    closing = {}
    empty = {}
    for span in ordered:
        if span["start"] == span["end"]:
            empty.setdefault(span["start"], []).append(span)
        else:
            opening.setdefault(span["start"], []).append(span)
            closing.setdefault(span["end"], []).append(span)

    output = []
    token_lines_by_index = [lines[line_number] for line_number, _ in token_lines]
    for boundary in range(token_count + 1):
        for span in sorted(closing.get(boundary, ()), key=lambda s: (s["start"], s["key"]), reverse=True):
            output.append(span["close"])
        for span in empty.get(boundary, ()):
            output.extend([span["open"], span["close"]])
        for span in opening.get(boundary, ()):
            output.append(span["open"])
        output.extend(fillers.get(boundary, ()))
        if boundary < token_count:
            output.append(token_lines_by_index[boundary])

    return "\n".join(output)


def validate_rst(transformed, original):
    """Check that adding RST markup preserves the input TT token sequence."""
    def tokens(text):
        return [
            line.strip()
            for line in text.splitlines()
            if line.strip() and not (line.strip().startswith("<") and line.strip().endswith(">"))
        ]

    return tokens(transformed) == tokens(original)


def parse_rst(sgml, ablate=False, drop_proba=0.25, random_position=False, return_rs4=False, sent="s_type", parser=None):
    if parser is None:
        from dipo.rst.parsers.dmrst.modeling_dmrst import DMRSTParser
        parser = DMRSTParser.from_pretrained("larc-iu/dmrst-ettin-400m-gum-12.1.0")
    if sent is None:
        lines = sgml.strip().split("\n")
        lines = [l for l in lines if not (l.startswith("<") and l.endswith(">"))]  # Remove SGML tags
        text = " ".join(lines)
    else:
        sentences = re.split(rf'</{sent}>', sgml.strip())[:-1]  # Split by sentence boundaries
        #with open("C:/Uni/Coptic/git/gitdox/backend/nlp_modules/debug.sgml", "w", encoding="utf-8", newline="\n") as f:
        #    f.write(sgml)
        #    f.write(str(len(sentences)))

        temp = []
        for s in sentences:
            lines = s.strip().split("\n")
            lines = [l for l in lines if not (l.startswith("<") and l.endswith(">"))]  # Remove SGML tags
            text = " ".join(lines)
            temp.append(text)
        text = "\n\n".join(temp)  # Double new line ensures EDU boundaries between sentences
            
    #with open("C:/Uni/Coptic/git/gitdox/backend/nlp_modules/debug.txt", "w", encoding="utf-8", newline="\n") as f:
    #    f.write(text)
    tree = parser.predict_from_text(text).to_rs4_string()
    if ablate:
        tree = ablate_rst(tree, drop_proba=drop_proba, random_position=random_position)
    if return_rs4:
        return tree
    else:
        # Convert to merged TT SGML format for API return
        #with open("C:/Uni/Coptic/git/gitdox/backend/nlp_modules/debug.rs4", "w", encoding="utf-8", newline="\n") as f:
        #    f.write(tree)
        tt = rs4_to_tt(tree, sgml)
        return tt

def ablate_rst(rs4,drop_proba=0.25, random_position=False):
    from rst2dep import make_rsd, rsd2rs3

    def drop_label(label):
        if "same-unit" in label:
            return label
        if label.endswith("_m"):
            label = "??_m"  # Multinuc ablation
        elif label.endswith("_r"):
            label = "?_r"  # RST ablation
        return label

    deps = make_rsd(rs4, as_text=True)
    lines = deps.strip().split("\n")
    ablated_lines = []
    q1 = int(len(lines) * 0.25)
    q2 = int(len(lines) * 0.50)
    q3 = int(len(lines) * 0.75)
    multinuc_parents = set()
    ablated_multinuc_parents = set()
    for l, line in enumerate(lines):
        # Keep head and relation column, drop with drop_proba chance
        fields = line.split("\t")
        if random_position:
            if random() < drop_proba:
                fields[6] = "0"  # Set head to 0 (root)
                fields[7] = "ROOT"  # Set relation to ROOT
        else:  # Just ablate by quartiles
            if  l >= q1 and l < q2:  # drop_proba chance of ablating just the label
                if random() < drop_proba and fields[7] not in ["same-unit_m","ROOT"]:  # Don't ablate same-unit relations
                    if fields[7].endswith("_m"):
                        if fields[6] not in multinuc_parents:  # First occurrence of this multinuc parent
                            fields[7] = drop_label(fields[7])
                            ablated_multinuc_parents.add(fields[6])
                    else:
                        fields[7] = drop_label(fields[7])
            elif l >= q2 and l < q3:  # drop_proba chance of 1 - drop_proba
                if random() < (1 - drop_proba * 2) and fields[7] not in ["same-unit_m","ROOT"]:
                    if fields[7].endswith("_m"):
                        if fields[6] not in multinuc_parents:  # First occurrence of this multinuc parent
                            fields[7] = drop_label(fields[7])
                            ablated_multinuc_parents.add(fields[6])
                    else:
                        fields[7] = drop_label(fields[7])
            elif l >= q3:
                fields[6] = "0"  # Set head to 0 (root)
                fields[7] = "ROOT"  # Set relation to ROOT
            if int(fields[6]) > q3: # Also for parent in dead zone, set to root
                fields[6] = "0"  # Set head to 0 (root)
                fields[7] = "ROOT"  # Set relation to ROOT
        fields[-1] = fields[8] = "_"  # No secedges or signals
        if fields[7].endswith("_m"):
            if fields[6] in ablated_multinuc_parents:  # If parent was ablated, also ablate this multinuc child
                fields[7] = drop_label(fields[7])
            multinuc_parents.add(fields[6])
        line = "\t".join(fields)
        ablated_lines.append(line)
    ablated_deps = "\n".join(ablated_lines)
    tree = rsd2rs3(ablated_deps, default_rels=True, input_rels=DEFAULT_RELATIONS)
    return tree


if __name__ == "__main__":
    p = ArgumentParser()

    p.add_argument("file", help="Input text file or glob pattern (e.g., 'data/*.txt')")
    p.add_argument("-a","--ablate", action="store_true", help="Ablate the RST tree")
    p.add_argument("--drop_proba", type=float, default=0.25, help="Probability of dropping a relation (default: 0.25)")
    p.add_argument("--ablate_only", action="store_true", help="Ablate an existing RST parse")
    p.add_argument("-r","--random_position", action="store_true", help="Ablate random positions instead of end of document")
    p.add_argument("-p","--print_rs4", action="store_true", help="Print RS4 format instead of writing to file")
    p.add_argument("-s","--sent", default="s_type", help="Sentence tag to use for splitting (default: s_type)")

    args = p.parse_args()

    files = glob(args.file)
    if not files:
        raise FileNotFoundError("No files found matching the pattern.")

    parser = None
    for file in files:
        with open(file, "r", encoding="utf-8") as f:
            text = f.read()
        if args.ablate_only:
            tree = ablate_rst(text, drop_proba=args.drop_proba, random_position=args.random_position)
        else:
            if parser is None:
                from dipo.rst.parsers.dmrst.modeling_dmrst import DMRSTParser
                parser = DMRSTParser.from_pretrained("larc-iu/dmrst-ettin-400m-gum-12.1.0")
            tree = parse_rst(text, ablate=args.ablate, drop_proba=args.drop_proba, random_position=args.random_position, sent=args.sent, return_rs4=True, parser=parser)
        if args.print_rs4:
            print(tree)
        else:
            basename = os.path.basename(file).replace(".sgml","")
            suff = "_ablated" if args.ablate else ""
            with open(basename + f"_pred{suff}.rs4", "w", encoding="utf-8") as f:
                f.write(tree)