import { defineConfig } from 'vitest/config';

// Several tests play a hundred or more whole fights each; give them room.
export default defineConfig({ test: { testTimeout: 60_000 } });
