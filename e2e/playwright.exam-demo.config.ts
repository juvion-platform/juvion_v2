import base from './playwright.config';
import { defineConfig } from '@playwright/test';

// Explicit local-demo verification; not part of the CI fixture suite.
export default defineConfig({ ...base, testMatch: '**/exam-phase2-live.manual.ts', workers: 1, timeout: 90_000 });
