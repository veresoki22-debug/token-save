import type { UacApi } from './index';

declare global {
  interface Window {
    uac: UacApi;
  }
}

export {};
