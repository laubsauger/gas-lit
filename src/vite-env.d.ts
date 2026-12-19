/// <reference types="vite/client" />

interface NavigatorGpuLike {
  requestAdapter(): Promise<unknown | null>;
}

interface Navigator {
  readonly gpu?: NavigatorGpuLike;
}
