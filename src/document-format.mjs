/** @param {string} path */
export function documentFormat(path) {
  const extension = path.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase();
  if (extension === 'tex' || extension === 'ltx') return 'latex';
  if (extension === 'json') return 'json';
  if (extension === 'jsonl' || extension === 'ndjson') return 'jsonl';
  if (extension === 'csv' || extension === 'tsv') return extension;
  if (extension === 'txt' || extension === 'log') return 'text';
  return 'markdown';
}
