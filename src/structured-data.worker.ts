import { parseData } from './structured-data';
import { prettyJSON, type PrettyBlock } from './pretty-json';
self.onmessage = (
  event: MessageEvent<{
    content: string;
    format: string;
    operation?: 'pretty';
    blocks?: PrettyBlock[];
  }>,
) => {
  self.postMessage(
    event.data.operation === 'pretty'
      ? prettyJSON(event.data.blocks || [])
      : parseData(event.data.content, event.data.format),
  );
};
