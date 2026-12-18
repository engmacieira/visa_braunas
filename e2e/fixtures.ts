import { test as base, expect } from "@playwright/test";

let ipCounter = 1;

/**
 * Gera um IP privado simulado exclusivo para o teste atual, garantindo isolamento
 * no rate limiter (SlowAPI / X-Forwarded-For) sem desabilitar a regra de negócio
 * de 5 req/min no backend.
 */
export function generateIsolatedClientIp(seed = 0): string {
  const unique = ((Date.now() % 60000) + ipCounter++ * 37 + seed) % 65025;
  const octet3 = Math.floor(unique / 255) % 254 + 1;
  const octet4 = (unique % 254) + 1;
  return `10.250.${octet3}.${octet4}`;
}

export const test = base.extend({
  context: async ({ context }, use, testInfo) => {
    const simulatedIp = generateIsolatedClientIp(testInfo.parallelIndex + testInfo.retry * 100);
    await context.setExtraHTTPHeaders({
      "X-Forwarded-For": simulatedIp,
    });
    await use(context);
  },
});

export { expect };
