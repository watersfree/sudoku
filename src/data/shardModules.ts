// Keep the glob as a direct Vite expression so it is expanded at build time.
export const shardModules = import.meta.glob('./shards/*.ts');
