# GitDOX front end

This directory contains the GitDOX js frontend application. Source code for the frontend is in src/.

For python backend code, see ../backend/. Schema files for the exporter live in ../schemas/

## Corpus export

Corpus Management can export a ZIP of CoNLL-U files when the project has a
`dendroid` configuration. The export uses its token and sentence column mappings
and each sentence's latest annotator, renumbers document-wide dependency IDs
within each sentence, and includes sentence text and configured annotations.
An invalid or missing spreadsheet stops the export with a document-specific error.

## Multi-editor demo

Run `npm run dev` and open `demo.html` under the Vite base URL. Use the editor
selector to switch between Syntax, Entities (Spannotator), Segmenter, RST,
Spreadsheet, and XML Editor. The spreadsheet-based editors share sample data
and changes; the XML editor maintains separate content.

Use **Config** to edit the demo's widget configuration, **Export / Copy** to
copy the active content, and **Reset** to discard changes and reload sample
data. Backend calls and NLP tools are mocked, so backend-dependent features do
not perform real processing. To start with a specific editor, add `?editor=`
followed by `dendroid`, `spannotator`, `segmenter`, `rst`, `spreadsheet`, or
`xml` to the URL.

## Standalone Spannotator demo

Run `npm run dev` and open `spannotator-demo.html` under the Vite base URL. The
demo starts with the WebAnno sample in `src/demo-data.js`; pasting new data via
the toolbar replaces the current document instead of merging spreadsheet data.
Imports are handled locally, without backend conversion or NLP services.