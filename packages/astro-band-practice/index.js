export default function bandPractice() {
  return {
    name: 'astro-band-practice',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        for (const [pattern, file] of [
          ['/practice', 'practice.astro'],
          ['/practice/api', 'api.js'],
          ['/practice/audio/[id]', 'audio.js'],
        ]) {
          injectRoute({
            pattern,
            entrypoint: new URL('./src/' + file, import.meta.url),
            prerender: false,
          });
        }
      },
      'astro:server:start': async () => {
        const { catalog } = await import('./src/store.js');
        await catalog().refresh();
      },
    },
  };
}
