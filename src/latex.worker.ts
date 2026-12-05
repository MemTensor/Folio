import { parseLatex } from './latex';
self.onmessage = (event: MessageEvent<{ content: string }>) => {
  self.postMessage(parseLatex(event.data.content));
};
