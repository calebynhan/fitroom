const PORT = 5180;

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
