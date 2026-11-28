import { defineConfig, loadEnv, transformWithOxc } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'REACT_APP_');
  return {
    plugins: [{
      name: 'react-jsx-in-js',
      enforce: 'pre',
      transform(code, id) {
        if (!/\/src\/.*\.js$/.test(id.replaceAll('\\', '/'))) return;
        return transformWithOxc(code, id, {
          lang: 'jsx',
          jsx: { runtime: 'automatic' },
          sourcemap: true,
        });
      },
    }],
    define: {
      'process.env.REACT_APP_API_URL': JSON.stringify(env.REACT_APP_API_URL || '/api'),
      'process.env.REACT_APP_EAS_KEY': JSON.stringify(env.REACT_APP_EAS_KEY || ''),
    },
    build: { outDir: 'build', emptyOutDir: true },
    server: {
      proxy: { '/api': 'http://127.0.0.1:4000' },
    },
  };
});
