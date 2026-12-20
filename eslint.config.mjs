// Catches names that are used without being defined or imported.
// Run with: npm run lint
const nodeGlobals = {
  require: 'readonly',
  module: 'writable',
  exports: 'writable',
  console: 'readonly',
  process: 'readonly',
  Buffer: 'readonly',
  Blob: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  setImmediate: 'readonly',
  __dirname: 'readonly',
  fetch: 'readonly',
  AbortSignal: 'readonly',
  URL: 'readonly',
}

export default [{
  files: ['library.js', 'lib/**/*.js'],
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'commonjs',
    globals: nodeGlobals,
  },
  rules: {
    'no-undef': 'error',
  },
}, {
  files: ['test/**/*.js'],
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'commonjs',
    globals: { ...nodeGlobals, global: 'writable' },
  },
  rules: {
    'no-undef': 'error',
  },
}, {
  // The forum's pages: the browser, jQuery and NodeBB's client globals.
  files: ['public/js/**/*.js'],
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'script',
    globals: {
      window: 'readonly',
      document: 'readonly',
      location: 'readonly',
      history: 'readonly',
      navigator: 'readonly',
      localStorage: 'readonly',
      console: 'readonly',
      setTimeout: 'readonly',
      clearTimeout: 'readonly',
      setInterval: 'readonly',
      clearInterval: 'readonly',
      requestAnimationFrame: 'readonly',
      URL: 'readonly',
      Image: 'readonly',
      DOMParser: 'readonly',
      FileReader: 'readonly',
      FormData: 'readonly',
      Promise: 'readonly',
      $: 'readonly',
      jQuery: 'readonly',
      app: 'readonly',
      ajaxify: 'readonly',
      config: 'readonly',
      socket: 'readonly',
      utils: 'readonly',
      bootbox: 'readonly',
      define: 'readonly',
      require: 'readonly',
      requirejs: 'readonly',
    },
  },
  rules: {
    'no-undef': 'error',
  },
}]
