import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The build's git commit + time, baked in for the build stamp after the page
// title (lib/buildStamp.js). On Vercel, VERCEL_GIT_COMMIT_SHA is the deployed
// commit; locally ask git; 'unknown' rather than fail the build. Same as the
// Manitoba app.
function resolveCommit() {
  const fromEnv = process.env.VERCEL_GIT_COMMIT_SHA;
  if (fromEnv) return fromEnv.slice(0, 12);
  try {
    return execSync('git rev-parse --short=12 HEAD', {
      // This app's own repo, whatever folder the dev server was started from.
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString().trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

// /agents.json and /openapi.json: the machine-readable data index
// (src/lib/agentsIndex.js). Generated so the wpg-parcel-history pin it names
// is always the one src/soda.js reads; emitted at build, served in dev.
// Same plugin as the Manitoba app's.
function agentsIndexPlugin() {
  const files = async () => {
    const { readFile } = await import('node:fs/promises');
    const { readPins, buildAgentsIndex, buildOpenApi } = await import('./src/lib/agentsIndex.js');
    const pins = readPins(await readFile(resolve(__dirname, 'src/soda.js'), 'utf8'));
    const builtAt = new Date().toISOString();
    return {
      'agents.json': JSON.stringify(buildAgentsIndex(pins, builtAt), null, 2),
      'openapi.json': JSON.stringify(buildOpenApi(pins), null, 2),
    };
  };
  return {
    name: 'agents-index',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const name = (req.url || '').split('?')[0].replace(/^\//, '');
        if (name !== 'agents.json' && name !== 'openapi.json') return next();
        res.setHeader('Content-Type', 'application/json');
        res.end((await files())[name]);
      });
    },
    async generateBundle() {
      for (const [fileName, source] of Object.entries(await files())) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  };
}

export default defineConfig({
  // Tailwind v4's Vite integration scans source files for utility
  // classes and emits the generated stylesheet for the
  // `web/src/lib/tailwind.css` entry. Plain ES modules otherwise.
  plugins: [tailwindcss(), agentsIndexPlugin()],
  // Dev cache outside Dropbox when VITE_CACHE_DIR is set. Dropbox locks
  // node_modules/.vite while Vite renames deps_temp_* into place (EBUSY),
  // and the server then answers every dep with "504 Outdated Optimize Dep"
  // so the app never starts. Same escape hatch as the Manitoba app; the
  // default is unchanged.
  cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
  define: {
    __APP_COMMIT__: JSON.stringify(resolveCommit()),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    target: 'es2020',
    // MapLibre alone is ~700 kB minified; without splitting it the
    // single bundle trips Rollup's 500 kB warning. Lift the ceiling
    // and bucket the heavy third-party deps into named vendor
    // chunks so a change in app code doesn't bust their browser
    // cache.
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      // Two pages: the app, and the land-sales charts it opens in a
      // second tab. Without naming both here Vite would build index.html
      // alone and charts.html would 404 in production while working
      // fine in dev.
      input: {
        main: resolve(__dirname, 'index.html'),
        charts: resolve(__dirname, 'charts.html'),
        // Human view of /agents.json (the data index for agents).
        agents: resolve(__dirname, 'agents.html'),
        // One-parcel printable preliminary report (src/report/).
        report: resolve(__dirname, 'report.html'),
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('maplibre-gl')) return 'maplibre';
          if (id.includes('@turf/')) return 'turf';
          if (id.includes('pmtiles')) return 'pmtiles';
          return 'vendor';
        },
      },
    },
  },
  // Dev-server proxy for the Manitoba contaminated-sites registry CSV.
  // The upstream doesn't set CORS headers, so the browser can't fetch
  // it directly. In production the same path is rewritten by Vercel
  // (see vercel.json). Both environments resolve `/proxy/contam-sites.csv`
  // to the same upstream URL — this keeps the client-side fetch URL
  // identical in dev and prod.
  server: {
    // Honour PORT so the dev server can be told which port to take. The
    // Manitoba sibling app lives in an adjacent repo and defaults to the
    // same 5173; without this, running both at once means one of them
    // silently answers for the other.
    port: Number(process.env.PORT) || 5173,
    proxy: {
      // City of Winnipeg PP&D permit portal (JSP, no CORS) for the
      // parcel card's Permits dialog. Same path as the vercel.json
      // rewrite: /proxy/ppd/<Search>/<page> -> /Permits/<Search>/<page>,
      // and only the pages the dialog uses.
      '^/proxy/ppd/(PropertyPermitSearch|OccupancyPermitSearch)/(Proc|AddressSelect|Results|WinnipegAddress)\\.jsp(\\?|$)': {
        target: 'https://ppdportal.winnipeg.ca',
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/proxy\/ppd\//, '/Permits/'),
      },
      '/proxy/contam-sites.csv': {
        target: 'https://manitoba.ca',
        changeOrigin: true,
        secure: true,
        rewrite: () =>
          '/sd/waste_management/contaminated_sites/registry/cs-data.csv',
      },
    },
  },
});
