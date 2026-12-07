const PORT = 5180;

export async function startVite(root, { port = PORT, env = {}, cacheDir } = {}) {
  const { createServer } = await import('vite');
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  let server;
  try {
    server = await createServer({ root, logLevel: 'warn', clearScreen: false, ...(cacheDir ? { cacheDir } : {}), server: { port, strictPort: false } });
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  await server.listen();
  const url = server.resolvedUrls?.local?.[0];
  if (!url) {
    await server.close();
    throw new Error('vite started without a local URL');
  }
  return { url, server, close: () => server.close() };
}
