import { defineConfig } from 'vite';
import { renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Build id stamped into asset URLs that are not content-hashed by Vite (/data, /models).
 * Keeps static asset URLs distinct between builds, including offline Reach bundles.
 */
const BUILD_ID = process.env.BUILD_ID ?? Date.now().toString(36);
const reachPackage = process.env.REACH_PACKAGE === '1';
let reachOutputDir = resolve('dist');
let htmlOutputDir: string | null = null;

export default defineConfig({
  plugins: [{
    name: 'editable-html-entry',
    configResolved(config) {
      htmlOutputDir = config.command === 'build' ? resolve(config.root, config.build.outDir) : null;
    },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /^\/(?:index\.html)?(?:\?|$)/.test(req.url)) {
          req.url = req.url.replace(/^\/(?:index\.html)?/, '/index.dev.html');
        }
        next();
      });
    },
    closeBundle() {
      if (htmlOutputDir) renameSync(resolve(htmlOutputDir, 'index.dev.html'), resolve(htmlOutputDir, 'index.html'));
    },
  }, ...(reachPackage ? [{
    name: 'reach-package-brand-cleanup',
    configResolved(config) {
      reachOutputDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml(html) {
      return html
        .replace(/<title>.*?<\/title>/, '<title>The Reach Screensaver</title>')
        .replace(/^.*<meta name="description".*\r?\n/gm, '    <meta name="description" content="The Reach Screensaver: a 41-stop Solar System voyage." />\n')
        .replace(/^.*(?:rel="canonical"|property="og:|name="twitter:|rel="icon"|rel="apple-touch-icon").*\r?\n/gm, '')
        .replace(/^.*<img class="brand-mark".*\r?\n/gm, '')
        .replace('<span class="brand-name">YOUR EYES IN SPACE</span>', '<span class="brand-name">THE REACH SCREENSAVER</span>')
        .replace(/^.*<span class="brand-version".*\r?\n/gm, '')
        .replace(/^.*<a id="copyright".*\r?\n/gm, '');
    },
    closeBundle() {
      for (const name of ['logo.png', 'logo-white.png', 'favicon.png', 'apple-touch-icon.png', 'og-image.jpg']) {
        rmSync(resolve(reachOutputDir, name), { force: true });
      }
      for (const name of ['tours', 'tour-media']) {
        rmSync(resolve(reachOutputDir, name), { recursive: true, force: true });
      }
      for (const name of ['dawn.glb', 'galileo.glb']) {
        rmSync(resolve(reachOutputDir, 'models', name), { force: true });
      }
    },
  }] : [])],
  server: {
    port: 5173,
    open: false,
  },
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  build: {
    rolldownOptions: {
      input: resolve('index.dev.html'),
    },
    target: 'es2022',
    // release build: no source maps (smaller bundle, no source disclosure)
    sourcemap: false,
  },
  assetsInclude: ['**/*.glsl'],
});
