# Notes on individual UI components

## AdminView

### Splitting documents

Managers (admin level 2 or higher) can use **Admin Console > Split document** to split an XML or spreadsheet document into two documents in the same corpus. Metadata, assignment, status, and repository are copied. Choose distinct names and the first 1-based line or spreadsheet row of part 2. Spreadsheet row 1 is copied to both parts as the header, and annotations spanning the split are continued in both parts. Both parts must contain data.

XML is split as plain text, so the resulting fragments may need editing to be well-formed XML. Only the content for the selected document's current editor mode is copied; other editor content is not carried over. The original is retained unless **Delete the original after splitting** is checked. Reusing the original name requires this option and replaces the original. Names already used by another document in the same corpus cannot be used.