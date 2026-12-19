/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the external YOLOv8 FastAPI service (optional). */
  readonly VITE_ML_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
