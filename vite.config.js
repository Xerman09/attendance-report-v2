import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// The pages talk only to the app's own server (server/, started with `npm start`), which holds the Directus key and
// checks the signed-in user on every call. In development, `npm run dev` passes /api and /auth on to that server
// unchanged (ATTENDANCE_SERVER_URL, default http://127.0.0.1:5173). For a real site, build (`npm run build`) and run
// `npm start`; `vite preview` has no data access of its own any more.
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const allowedHosts = env.VITE_ALLOWED_HOSTS ? env.VITE_ALLOWED_HOSTS.split(',') : [];
    const appServer = env.ATTENDANCE_SERVER_URL || 'http://127.0.0.1:5173';
    const toAppServer = { target: appServer, changeOrigin: false };

    return {
        plugins: [vue()],
        server: {
            host: '0.0.0.0',
            port: 7777,
            allowedHosts: allowedHosts,
            proxy: {
                '/api': toAppServer,
                '/auth': toAppServer,
            }
        },
        preview: {
            host: '0.0.0.0',
            port: env.VITE_PREVIEW_PORT ? parseInt(env.VITE_PREVIEW_PORT) : 5173,
            allowedHosts: allowedHosts,
        }
    }
})
