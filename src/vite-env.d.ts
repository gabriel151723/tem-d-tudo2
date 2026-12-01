/// <reference types="vite/client" />

interface AppletFirebaseClientConfig {
  readonly projectId: string;
  readonly apiKey: string;
  readonly appId: string;
  readonly authDomain?: string;
  readonly storageBucket?: string;
  readonly messagingSenderId?: string;
  readonly firestoreDatabaseId?: string;
}

interface ImportMetaEnv {
  readonly APP_URL?: string;
  readonly APPLET_FIREBASE_CONFIG?: AppletFirebaseClientConfig | null;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
