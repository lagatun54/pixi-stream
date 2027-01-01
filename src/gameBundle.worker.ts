import { readBundleContents, type BundleWorkerReply } from './gameBundleReader.ts';

self.onmessage = async ({ data: { body, mode, fullDecoder } }) => {
  let reply: BundleWorkerReply;
  try {
    reply = { contents: await readBundleContents(body, mode, fullDecoder) };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
