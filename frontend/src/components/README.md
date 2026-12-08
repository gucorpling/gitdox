# Notes on individual UI components

## AdminView

### Splitting documents

Managers (admin level 2 or higher) can use **Admin Console > Split document** 
to split an XML or spreadsheet document into two documents in the same corpus. 
Metadata, assignment, status, and repository are copied. Choose distinct names and 
the first 1-based line or spreadsheet row of part 2. Spreadsheet row 1 is copied to 
both parts as the header, and annotations spanning the split are continued in both parts. 
Both parts must contain data.

XML is split as plain text, so the resulting fragments may need editing to be 
well-formed XML. Only the content for the selected document's current editor mode is 
copied; other editor content is not carried over. The original is retained unless 
**Delete the original after splitting** is checked. Reusing the original name 
requires this option and replaces the original. Names already used by another 
document in the same corpus cannot be used.

### RST validation notes

In AdminView, an RST validation with key `missing_hierarchy` and operator
`!exists` flags nodes with an incoming RST satellite that are attached to a
parent other than a span via a `span` relation. RstWeb highlights flagged nodes
with a light yellow background; hovering shows the violated rule or rules.

## Dendroid UD syntax editor

In Dendroid, use **Merge with next sentence** beside a sentence to combine it
with the following one. After confirmation, the merge affects every annotator
and cannot be undone. Sentence metadata keeps the first sentence's value,
except configured sentence text, which is combined. If the current user has
not annotated either sentence, their annotation for that sentence is copied
from its selected tree.

## Segmenter

### Interactions with RstWeb editor

When Segmenter edits the configured RST EDU layer, splitting an EDU leaves the
new right-hand unit unattached. Merging removes the right-hand EDU, detaches its
children, and prunes ancestor groups that lose their nucleus. Surviving node,
secondary-edge, and signal references are renumbered, including configured
layers hidden by flags. Signals on deleted or detached relations are removed;
signals on surviving secondary edges are retained. The same cleanup applies
when RST relations are unlinked. An invalid existing tree blocks the edit rather
than discarding annotations; empty column names still disable those layers.

