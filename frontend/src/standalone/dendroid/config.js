export const project = 'dendroid';
export const localUser = { token: 'local', username: 'local', project_name: project, adminlevel: 3, allowed_corpora: '.*', allowed_editors: { dendroid: true } };
const dependencyLabels = ['acl', 'advcl', 'advmod', 'amod', 'appos', 'aux', 'case', 'cc', 'ccomp', 'clf', 'compound', 'conj', 'cop', 'csubj', 'dep', 'det', 'discourse', 'dislocated', 'expl', 'fixed', 'flat', 'goeswith', 'iobj', 'list', 'mark', 'nmod', 'nsubj', 'nummod', 'obj', 'obl', 'orphan', 'parataxis', 'punct', 'reparandum', 'root', 'vocative', 'xcomp'];
export const config = {
  instance: { project, display_name: 'Dendroid', editors: { dendroid: 'Dendroid' } },
  capabilities: { local_mode: true, auth: false, users: false, validation: false, github: false, nlp: false, split_document: false, zip_import: false, exports: { conllu: true, sgml: false, xlsx: false, xml: false } },
  dendroid: {
    default_annotator: 'parser', multiuser: false, sentence_text: 'text', sentence_span: 'sent_id', sentence_annotations: ['sent_id', 'text'],
    mwt: 'mwt', ellipsis: true,
    token_annotations: { word_id: 'word_id', word: 'tok', lemma: 'lemma', upos: 'upos', xpos: 'xpos', feats: 'feats', head: 'head', deprel: 'deprel', edeps: 'deps', misc: 'misc' },
    tagsets: {
      upos: ['ADJ', 'ADP', 'ADV', 'AUX', 'CCONJ', 'DET', 'INTJ', 'NOUN', 'NUM', 'PART', 'PRON', 'PROPN', 'PUNCT', 'SCONJ', 'SYM', 'VERB', 'X'],
      deprels: dependencyLabels,
      edeprels: dependencyLabels,
    },
  },
};