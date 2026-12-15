/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_PUBLIC_APP_ORIGIN?: string;
  readonly VITE_AUTH_MODE?: 'local' | 'tenneo' | 'hybrid' | string;
  readonly VITE_TENNEO_API_BASE_URL?: string;
  readonly VITE_TENNEO_LOGIN_BASE_URL?: string;
  readonly VITE_TENNEO_AUTH_SERVER_URL?: string;
  readonly VITE_TENNEO_TENANT_CODE?: string;
  readonly VITE_TENNEO_CALLBACK_URL?: string;
  readonly VITE_TENNEO_APP_ID?: string;
  readonly VITE_TENNEO_CLIENT_ID?: string;
  readonly VITE_TENNEO_API_AUTH_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
