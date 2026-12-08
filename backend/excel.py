import re
import xlsxwriter
from xlsxwriter.utility import xl_cell_to_rowcol


def parse_socialcalc_to_xlsx(socialcalc_str: str, output_filename: str, no_fonts: bool = False):
    """
    Parses a SocialCalc data string and exports it to an Excel (.xlsx) file with a single sheet
    """
    # Initialize XlsxWriter
    workbook = xlsxwriter.Workbook(output_filename)
    worksheet = workbook.add_worksheet()

    # Storage for parsed grid data
    fonts = {}
    cells = {}

    # Cache to prevent creating duplicate XlsxWriter format objects
    format_cache = {}

    def get_format(bold: bool, font_name: str, bg_color: str, no_fonts: bool = False):
        key = (bold, font_name, bg_color)
        if key not in format_cache:
            fmt_props = {}
            if bold:
                fmt_props['bold'] = True
            if font_name and not no_fonts:
                fmt_props['font_name'] = font_name
            if bg_color:
                fmt_props['bg_color'] = bg_color

            # Align merged/regular cells properly
            fmt_props['valign'] = 'top'

            format_cache[key] = workbook.add_format(fmt_props)
        return format_cache[key]

    # --- PASS 1: Parse the SocialCalc string ---
    for line in socialcalc_str.splitlines():
        line = line.strip()
        if not line:
            continue

        # Parse Font Definitions
        # Example formats: "font:1:* * Antinoou" or "font:2:normal bold * *"
        if line.startswith("font:"):
            parts = line.split(":", 2)
            if len(parts) == 3:
                f_idx = parts[1]
                f_val = parts[2]

                # We extract the font family by dropping standard keywords and wildcards.
                tokens = f_val.split()
                family_tokens = [
                    t for t in tokens
                    if t.lower() not in ('*', 'normal', 'bold', 'italic')
                       and not t.isdigit()  # ignore font size if present
                ]

                fonts[f_idx] = {
                    'bold': 'bold' in f_val.lower(),
                    'name': ' '.join(family_tokens) if family_tokens else None
                }

        # Parse Cell Definitions
        # Example format: "cell:A1:t:foo\cbar:f:2:bgcolor:#f3f4f6:rowspan:9"
        elif line.startswith("cell:"):
            parts = line.split(":")
            coord = parts[1]

            cell_data = {
                'text': '',
                'rowspan': 1,
                'colspan': 1,
                'font_id': None,
                'bgcolor': None
            }

            i = 2
            while i < len(parts):
                key = parts[i]
                if key in ('t', 'v'):  # text or value
                    if i + 1 < len(parts):
                        raw_text = parts[i + 1]
                        # SocialCalc escapes colons as \c and newlines as \n
                        raw_text = raw_text.replace(r'\c', ':').replace(r'\n', '\n').replace(r'\\', '\\')
                        cell_data['text'] = raw_text
                    i += 2
                elif key == 'f':  # font ID
                    if i + 1 < len(parts):
                        cell_data['font_id'] = parts[i + 1]
                    i += 2
                elif key == 'bgcolor':  # background color
                    if i + 1 < len(parts):
                        cell_data['bgcolor'] = parts[i + 1]
                    i += 2
                elif key == 'rowspan':  # vertical merge
                    if i + 1 < len(parts):
                        cell_data['rowspan'] = int(parts[i + 1])
                    i += 2
                elif key == 'colspan':  # horizontal merge
                    if i + 1 < len(parts):
                        cell_data['colspan'] = int(parts[i + 1])
                    i += 2
                else:
                    # Skip unhandled key-value pairs (like tvf)
                    i += 2

            cells[coord] = cell_data

    # --- PASS 2: Write to XlsxWriter ---
    for coord, data in cells.items():
        # XlsxWriter converts "A1" -> (0, 0) for us
        row, col = xl_cell_to_rowcol(coord)

        bold = False
        font_name = None

        if data['font_id'] and data['font_id'] in fonts:
            f_info = fonts[data['font_id']]
            bold = f_info['bold']
            font_name = f_info['name']

        cell_format = get_format(bold, font_name, data['bgcolor'], no_fonts=no_fonts)

        text = data['text']
        r_span = data['rowspan']
        c_span = data['colspan']

        # Determine if cell requires a merged range
        if r_span > 1 or c_span > 1:
            last_row = row + r_span - 1
            last_col = col + c_span - 1
            worksheet.merge_range(row, col, last_row, last_col, text, cell_format)
        else:
            # Everything is treated as text
            worksheet.write_string(row, col, text, cell_format)

    # Finalize and build the ZIP structure (save the file)
    workbook.close()
    print(f"Successfully wrote {output_filename}")


import openpyxl
from openpyxl.utils import get_column_letter


def parse_xlsx_to_socialcalc(input_filename: str) -> str:
    """
    Parses the first sheet of an Excel (.xlsx) file and exports it
    to a SocialCalc data string.
    """
    # Load workbook. data_only=True ensures we get the calculated text/value
    # from a formula rather than the formula string itself.
    wb = openpyxl.load_workbook(input_filename, data_only=True)

    # Constraint 1: Only ever want the first sheet
    ws = wb.worksheets[0]

    # State tracking
    cells_output = []
    font_map = {}  # Maps (bold, font_name) -> font_id
    font_counter = 1

    max_r = 0
    max_c = 0

    # Constraint 1 (Merges): Map merge ranges
    # We need to know the top-left cell to attach the rowspan/colspan,
    # and we need to skip emitting the other cells trapped inside the merge block.
    merge_anchors = {}
    cells_to_skip = set()

    for merge_range in ws.merged_cells.ranges:
        min_col, min_row, max_col, max_row = merge_range.bounds
        rowspan = max_row - min_row + 1
        colspan = max_col - min_col + 1

        anchor_coord = f"{get_column_letter(min_col)}{min_row}"
        merge_anchors[anchor_coord] = (rowspan, colspan)

        # Add all cells in the merge (except the anchor) to the skip list
        for r in range(min_row, max_row + 1):
            for c in range(min_col, max_col + 1):
                if not (r == min_row and c == min_col):
                    cells_to_skip.add(f"{get_column_letter(c)}{r}")

    # Helper function to extract exact HEX color
    def get_hex_color(fill):
        if not fill or not fill.start_color or not fill.start_color.rgb:
            return None

        rgb = str(fill.start_color.rgb)

        # Openpyxl returns colors in aRGB hex (e.g., 'FFRRGGBB') or '00000000'
        # We only care about explicit standard RGB/ARGB strings.
        # Note: We gracefully ignore 'theme' colors as they require deep XML parsing.
        if len(rgb) == 8 and rgb != '00000000':
            return f"#{rgb[2:].lower()}"  # Strip Alpha channel
        elif len(rgb) == 6:
            return f"#{rgb.lower()}"
        return None

    # Helper function to escape text for SocialCalc
    def escape_text(val):
        if val is None:
            return ""
        # Constraint 4: Assume everything is text
        text = str(val)
        # Standard SocialCalc escaping:
        # backslashes -> \\, colons -> \c, newlines -> \n
        text = text.replace('\\', '\\\\').replace(':', r'\c').replace('\n', r'\n')
        return text

    # Iterate through all populated cells in the sheet
    for row in ws.iter_rows():
        for cell in row:
            coord = cell.coordinate

            # Skip cells that are hidden inside a merge range
            if coord in cells_to_skip:
                continue

            val = cell.value

            # If a cell is totally empty and has no styling/merges, skip it
            is_anchor = coord in merge_anchors
            has_bg = get_hex_color(cell.fill) is not None

            if val is None and not is_anchor and not has_bg:
                continue

            max_r = max(max_r, cell.row)
            max_c = max(max_c, cell.column)

            # Build the cell properties array
            cell_props = []

            # 1. Text
            if val is not None:
                cell_props.append(f"t:{escape_text(val)}")

            # 2. Font (Constraint 2 & 5: Bold and Font Name)
            bold = cell.font.b if cell.font else False
            font_name = cell.font.name if cell.font and cell.font.name else "Arial"

            font_key = (bold, font_name)
            if font_key not in font_map:
                font_map[font_key] = font_counter
                font_counter += 1

            cell_props.append(f"f:{font_map[font_key]}")

            # 3. Background Color (Constraint 3)
            bg_color = get_hex_color(cell.fill)
            if bg_color:
                cell_props.append(f"bgcolor:{bg_color}")

            # 4. Merges
            if is_anchor:
                r_span, c_span = merge_anchors[coord]
                if c_span > 1:
                    cell_props.append(f"colspan:{c_span}")
                if r_span > 1:
                    cell_props.append(f"rowspan:{r_span}")

            # Assemble line
            cells_output.append(f"cell:{coord}:{':'.join(cell_props)}")

    # --- Construct the final SocialCalc String ---
    lines = [
        "socialcalc:version:1.0",
        "MIME-Version: 1.0",
        "Content-Type: multipart/mixed; boundary=SocialCalcSpreadsheetControlSave",
        "--SocialCalcSpreadsheetControlSave",
        "Content-type: text/plain; charset=UTF-8",
        "",
        "# SocialCalc Spreadsheet Control Save",
        "version:1.0",
        "part:sheet",
        "--SocialCalcSpreadsheetControlSave",
        "Content-type: text/plain; charset=UTF-8",
        "",
        "version:1.5"
    ]

    # Add cells
    lines.extend(cells_output)

    # Add sheet bounds
    lines.append(f"sheet:c:{max_c}:r:{max_r}")

    # Add fonts definitions
    for (bold, name), f_id in font_map.items():
        weight = "bold" if bold else "normal"
        lines.append(f"font:{f_id}:{weight} * * {name}")

    # Standard Footer
    lines.extend([
        "--SocialCalcSpreadsheetControlSave",
        "Content-type: text/plain; charset=UTF-8",
        "",
        "--SocialCalcSpreadsheetControlSave--"
    ])

    return "\n".join(lines)



if __name__ == "__main__":
    # The example string you provided
    SAMPLE_SOCIALCALC = r"""socialcalc:version:1.0
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=SocialCalcSpreadsheetControlSave
--SocialCalcSpreadsheetControlSave
Content-type: text/plain; charset=UTF-8

# SocialCalc Spreadsheet Control Save
version:1.0
part:sheet
part:edit
part:audit
--SocialCalcSpreadsheetControlSave
Content-type: text/plain; charset=UTF-8

version:1.5
cell:A1:t:tok:f:2:bgcolor:#f3f4f6
cell:B1:t:sp_who:f:2:bgcolor:#f3f4f6
cell:C1:t:baz\cbar:f:2:bgcolor:#f3f4f6
cell:D1:t:foo\cbar:f:2:bgcolor:#f3f4f6
cell:E1:t:number:f:2:bgcolor:#f3f4f6
cell:F1:t:number:f:2:bgcolor:#f3f4f6
cell:A2:t:a:f:1:tvf:1
cell:B2:t:#JasonKropF:f:1:tvf:1:rowspan:9
cell:D2:t:jj:f:1:tvf:1:rowspan:4
cell:A3:t:Mr.:f:1:tvf:1
cell:A4:t:Speaker:f:1:tvf:1:bgcolor:#fee2e2
cell:A5:t:,:f:1:tvf:1
cell:E5:t:three:f:1:tvf:1:rowspan:3
cell:F5:t:three:f:1:tvf:1:rowspan:2
cell:A6:t:I:f:2:bgcolor:#f3f4f6
cell:C6:t:rise:f:1:tvf:1:bgcolor:#ede9fe
cell:A7:t:rise:f:1:tvf:1
cell:A8:t:in:f:2:bgcolor:#f3f4f6
cell:C8:t:support:f:1:tvf:1
cell:A9:t:support:f:1:tvf:1
cell:A10:t:of:f:1:tvf:1
sheet:c:6:r:10:tvf:2
font:1:* * Antinoou
font:2:normal bold * *
valueformat:1:text-plain
--SocialCalcSpreadsheetControlSave
Content-type: text/plain; charset=UTF-8

version:1.0
rowpane:0:1:1
colpane:0:1:1
ecell:A1
--SocialCalcSpreadsheetControlSave
Content-type: text/plain; charset=UTF-8

--SocialCalcSpreadsheetControlSave--"""

    parse_socialcalc_to_xlsx(SAMPLE_SOCIALCALC, "exported_data.xlsx", no_fonts=True)


    # Round trip
    try:
        socialcalc_result = parse_xlsx_to_socialcalc("exported_data.xlsx")
        print(socialcalc_result)
    except FileNotFoundError:
        print("Please run the previous XlsxWriter script first to generate 'exported_data.xlsx'")
