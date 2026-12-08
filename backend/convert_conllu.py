"""Export Dendroid's SocialCalc spreadsheets as CoNLL-U."""

import re


_CELL = re.compile(r"^cell:([A-Z]+)(\d+):(.*)$")
_DEFAULTS = {
    "word_id": "word_id", "word": "tok", "lemma": "lemma", "upos": "upos",
    "xpos": "xpos", "feats": "feats", "head": "head", "deprel": "deprel",
    "edeps": "deps", "misc": "misc",
}


def social_to_conllu(social, config):
    mappings = {**_DEFAULTS, **(config.get("token_annotations") or {})}
    boundary = config.get("sentence_span", "sent_id")
    text_column = config.get("sentence_text") or ""
    sentence_annotations = config.get("sentence_annotations") or []
    default_annotator = config.get("default_annotator") or "parser"
    multiuser = config.get("multiuser", True)

    cells = {}
    for line in social.splitlines():
        match = _CELL.match(line)
        if not match:
            continue
        col, row, attrs = match.groups()
        row = int(row)
        parts = attrs.split(":")
        value = parts[1].replace("\\c", ":").replace("\\n", "\n") if parts[0] in ("t", "v") and len(parts) > 1 else ""
        span = 1
        for i in range(len(parts) - 1):
            if parts[i] == "rowspan":
                span = int(parts[i + 1])
                break
        if span < 1:
            raise ValueError(f"Invalid rowspan in cell {col}{row}")
        cells[(row, col)] = (value, row, span)

    for (row, col), cell in list(cells.items()):
        for continuation in range(row + 1, row + cell[2]):
            if (continuation, col) in cells:
                raise ValueError(f"Overlapping cells in column {col} at row {continuation}")
            cells[(continuation, col)] = cell

    headers = {value.lower(): col for (row, col), (value, _, _) in cells.items() if row == 1 and value}
    def column(name):
        return headers.get(name.lower()) if name else None

    bound_col = column(boundary)
    form_col = column(mappings["word"])
    if not bound_col:
        raise ValueError(f"Required sentence boundary column '{boundary}' not found")
    if not form_col:
        raise ValueError(f"Required word column '{mappings['word']}' not found")

    def cell(row, name):
        col = column(name)
        return cells.get((row, col)) if col else None

    def value(row, name, default="_"):
        entry = cell(row, name)
        return entry[0] if entry and entry[0] else default

    dep_columns = {}
    for field in ("head", "deprel", "edeps"):
        name = mappings[field]
        if not name:
            continue
        for header in headers:
            if header == name.lower():
                dep_columns.setdefault(default_annotator, {})[field] = header
            elif multiuser and header.startswith(name.lower() + ":"):
                dep_columns.setdefault(header[len(name) + 1:], {})[field] = header

    sentences = []
    current = None
    last_bound = None
    last_origin = None
    last_bound_cell = None
    last_token_end = 0
    rows = sorted({row for row, _ in cells if row > 1})
    for row in rows:
        bound_cell = cells.get((row, bound_col))
        bound_val = bound_cell[0] if bound_cell else None
        origin = bound_cell[1] if bound_cell else None
        new_sentence = (
            current is None
            or (bound_val is not None and bound_val != last_bound)
            or (origin != last_origin and (
                (bound_cell is not None and origin == row)
                or (last_bound_cell is not None and last_bound_cell[2] > 1)
            ))
        )
        if new_sentence:
            current = {"row": row, "tokens": [], "mwts": []}
            sentences.append(current)
            last_bound = bound_val
            last_origin = origin
            last_bound_cell = bound_cell
            last_token_end = 0

        mwt_cell = cell(row, config.get("mwt"))
        if mwt_cell and mwt_cell[1] == row and mwt_cell[0] not in ("", "_"):
            current["mwts"].append((row, row + mwt_cell[2] - 1, mwt_cell[0]))

        form_cell = cells.get((row, form_col))
        if row <= last_token_end or not form_cell:
            continue
        last_token_end = row + form_cell[2] - 1
        global_id = value(row, mappings["word_id"], f"__row_{row}")
        current["tokens"].append({
            "row": row, "end": last_token_end, "global_id": global_id,
            "form": value(row, mappings["word"]),
            **{field: value(row, mappings[field]) for field in ("lemma", "upos", "xpos", "feats", "misc")},
        })

    blocks = []
    for sent in sentences:
        tokens = sent["tokens"]
        if not tokens:
            continue
        ids = {"0": "0"}
        regular = [t for t in tokens if "." not in t["global_id"] and "-" not in t["global_id"]]
        for index, token in enumerate(regular, 1):
            if token["global_id"] in ids:
                raise ValueError(f"Duplicate token ID '{token['global_id']}'")
            ids[token["global_id"]] = str(index)
        for token in tokens:
            global_id = token["global_id"]
            if "." in global_id:
                base, sub = global_id.split(".", 1)
                if base not in ids or not sub.isdigit() or global_id in ids:
                    raise ValueError(f"Invalid empty token ID '{global_id}'")
                ids[global_id] = f"{ids[base]}.{sub}"
            elif "-" in global_id:
                raise ValueError(f"Unexpected token ID '{global_id}'; multiword tokens must use the configured span column")

        mwts = []
        for start, end, form in sent["mwts"]:
            covered = [t for t in regular if t["row"] <= end and t["end"] >= start]
            if len(covered) < 2 or covered[0]["row"] != start or covered[-1]["end"] != end:
                raise ValueError(f"Invalid multiword token span at row {start}")
            mwts.append((int(ids[covered[0]["global_id"]]), int(ids[covered[-1]["global_id"]]), form))

        annotator = value(sent["row"], "dendroid:annotator", "") if multiuser else ""
        if not annotator:
            annotator = next((name for name in sorted(dep_columns) if any(
                value(t["row"], col) != "_" for t in tokens for col in dep_columns[name].values()
            )), default_annotator)
        # Header lookups are case-insensitive, while annotator values retain their original case.
        selected = next((cols for name, cols in dep_columns.items() if name.lower() == annotator.lower()), {})

        def map_head(head):
            if head == "_":
                return head
            if head not in ids:
                raise ValueError(f"Head ID '{head}' is not in the sentence starting at row {sent['row']}")
            return ids[head]

        def map_deps(deps):
            if deps == "_":
                return deps
            edges = []
            for edge in deps.split("|"):
                head, sep, relation = edge.partition(":")
                if not sep or not relation:
                    raise ValueError(f"Invalid enhanced dependency '{edge}'")
                mapped = map_head(head)
                base, _, sub = mapped.partition(".")
                edges.append(((int(base), int(sub or "0")), f"{mapped}:{relation}"))
            return "|".join(edge for _, edge in sorted(edges, key=lambda item: item[0]))

        comments = []
        for name in sentence_annotations:
            if name == "text":
                continue
            annotation = value(sent["row"], name, "")
            if annotation:
                if "\n" in annotation or "\r" in annotation:
                    raise ValueError(f"Invalid newline in sentence annotation '{name}'")
                comments.append(f"# {name} = {annotation}")
        text = value(sent["row"], text_column, "")
        if not text:
            mwt_by_start = {start: (end, form) for start, end, form in mwts}
            pieces = []
            skip = 0
            for index, token in enumerate(regular, 1):
                if index <= skip:
                    continue
                skip, form = mwt_by_start.get(index, (index, token["form"]))
                last = regular[skip - 1]
                pieces.append(form + ("" if "SpaceAfter=No" in last["misc"].split("|") else " "))
            text = "".join(pieces).rstrip()
        if "\n" in text or "\r" in text:
            raise ValueError(f"Invalid newline in sentence text at row {sent['row']}")
        comments.append(f"# text = {text}")

        lines = []
        for token in tokens:
            local = ids[token["global_id"]]
            head = value(token["row"], selected.get("head"))
            deprel = value(token["row"], selected.get("deprel"))
            deps = value(token["row"], selected.get("edeps"))
            columns = [local, token["form"], token["lemma"], token["upos"], token["xpos"],
                       token["feats"], map_head(head), deprel, map_deps(deps), token["misc"]]
            if any("\t" in field or "\n" in field or "\r" in field for field in columns):
                raise ValueError(f"Invalid tab or newline in token at row {token['row']}")
            parts = local.split(".")
            sort_key = (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0)
            lines.append((sort_key, "\t".join(columns)))
        for start, end, form in mwts:
            if any(char in form for char in "\t\r\n"):
                raise ValueError(f"Invalid tab or newline in multiword token starting at row {sent['row']}")
            lines.append(((start, -1), "\t".join([f"{start}-{end}", form] + ["_"] * 8)))
        lines.sort(key=lambda item: item[0])
        blocks.append("\n".join(comments + [line for _, line in lines]))
    if not blocks:
        raise ValueError("Spreadsheet contains no tokens")
    return "\n\n".join(blocks) + "\n\n"
