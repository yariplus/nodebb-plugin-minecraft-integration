// Catches names that are used without being defined or imported.
// Run with: npm run lint
export default [{
  files: ['library.js', 'lib/**/*.js'],
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'commonjs',
    globals: {
      require: 'readonly',
      module: 'writable',
      exports: 'writable',
      console: 'readonly',
      process: 'readonly',
      Buffer: 'readonly',
      setTimeout: 'readonly',
      clearTimeout: 'readonly',
      setInterval: 'readonly',
      clearInterval: 'readonly',
      __dirname: 'readonly',
      fetch: 'readonly',
      AbortSignal: 'readonly',
      URL: 'readonly',
    },
  },
  rules: {
    'no-undef': 'error',
  },
}]
