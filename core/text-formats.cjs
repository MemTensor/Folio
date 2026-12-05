// Opening a data file is independent of the Agent's automatic document scope.
const TEXT_EXTENSIONS = Object.freeze([
  'md',
  'markdown',
  'mdown',
  'mkd',
  'txt',
  'mdx',
  'qmd',
  'rmd',
  'json',
  'jsonl',
  'ndjson',
  'csv',
  'tsv',
  'log',
  'tex',
  'ltx',
]);
const supportedText = (name) =>
  typeof name === 'string' &&
  /\.[^./\\]+$/.test(name) &&
  TEXT_EXTENSIONS.includes(name.split('.').pop().toLowerCase());
module.exports = { TEXT_EXTENSIONS, supportedText };
