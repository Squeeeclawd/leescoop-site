import cleanArticleCopy from './scripts/clean-article-copy.mjs';
import media from './scripts/site-media.mjs';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://leescoop.com',
  output: 'static',
  markdown: { remarkPlugins: [cleanArticleCopy] },
  integrations: [media()],
  vite: {
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname
      }
    }
  }
});
