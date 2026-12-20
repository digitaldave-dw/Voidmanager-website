/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Void Manager web API base URL; the viewer and the Organization page need it. */
  readonly VITE_API_URL?: string;
  /** The web app's own address; a visitor of another address is sent there (lib/appAddress.ts). */
  readonly VITE_APP_URL?: string;
}
