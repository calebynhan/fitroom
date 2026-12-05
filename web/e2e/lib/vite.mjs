// vite dev for web/, in this process (it stops with the process): used by verify.mjs and eval.mjs.
const PORT = 5180;

/** Starts vite dev on `root` (web/). Returns { url, server, close }; `server` also loads modules in Node (ssrLoadModule). */
export async function startVite(root) {
  const { createServer } = await import('vite');
  const server = await createServer({ root, logLevel: 'warn', clearScreen: false, server: { port: PORT, strictPort: false } });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0];
  if (!url) {
    await server.close();
    throw new Error('vite started without a local URL');
  }
  return { url, server, close: () => server.close() };
}
