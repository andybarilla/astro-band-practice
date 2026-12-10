import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import bandPractice from 'astro-band-practice';

export default defineConfig({
  output: 'server',
  build: { assets: 'practice/_assets' },
  adapter: node({ mode: 'standalone' }),
  integrations: [bandPractice()],
});
